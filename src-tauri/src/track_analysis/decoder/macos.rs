//! Use AudioToolbox only for decoding. Keep mixing, resampling, duration
//! accounting and feature extraction identical to the Windows worker.
use super::{Downsampler, Features, Path};
use std::{ffi::c_void, mem::size_of, os::unix::ffi::OsStrExt, ptr};

// AudioStreamBasicDescription and the one-buffer (interleaved) AudioBufferList
// from CoreAudioTypes.h. Both supported Darwin targets use the 64-bit C ABI.
#[repr(C)]
#[derive(Default)]
struct StreamFormat {
    rate: f64,
    format: u32,
    flags: u32,
    bytes_per_packet: u32,
    frames_per_packet: u32,
    bytes_per_frame: u32,
    channels: u32,
    bits_per_channel: u32,
    reserved: u32,
}

#[repr(C)]
struct AudioBuffer {
    channels: u32,
    bytes: u32,
    data: *mut c_void,
}

#[repr(C)]
struct BufferList {
    count: u32,
    buffer: AudioBuffer,
}

const _: () = assert!(size_of::<StreamFormat>() == 40 && size_of::<BufferList>() == 24);
const FILE_FORMAT: u32 = u32::from_be_bytes(*b"ffmt");
const CLIENT_FORMAT: u32 = u32::from_be_bytes(*b"cfmt");
const SIGNED_PACKED: u32 = (1 << 2) | (1 << 3);
const BLOCK: u32 = 4096;

#[link(name = "CoreFoundation", kind = "framework")]
unsafe extern "C" {
    fn CFURLCreateFromFileSystemRepresentation(
        allocator: *const c_void,
        bytes: *const u8,
        length: isize,
        is_directory: u8,
    ) -> *const c_void;
    fn CFRelease(object: *const c_void);
}

#[link(name = "AudioToolbox", kind = "framework")]
unsafe extern "C" {
    fn ExtAudioFileOpenURL(url: *const c_void, file: *mut *mut c_void) -> i32;
    fn ExtAudioFileDispose(file: *mut c_void) -> i32;
    fn ExtAudioFileGetProperty(
        file: *mut c_void,
        property: u32,
        size: *mut u32,
        data: *mut c_void,
    ) -> i32;
    fn ExtAudioFileSetProperty(
        file: *mut c_void,
        property: u32,
        size: u32,
        data: *const c_void,
    ) -> i32;
    fn ExtAudioFileRead(file: *mut c_void, frames: *mut u32, buffers: *mut BufferList) -> i32;
}

pub fn lower_priority() {
    unsafe extern "C" {
        fn pthread_set_qos_class_self_np(class: u32, relative_priority: i32) -> i32;
    }
    const QOS_CLASS_UTILITY: u32 = 0x11;
    // The dedicated worker owns this thread for its entire lifetime.
    unsafe { pthread_set_qos_class_self_np(QOS_CLASS_UTILITY, 0) };
}

struct AudioFile(*mut c_void);

impl Drop for AudioFile {
    fn drop(&mut self) {
        // The handle is created exactly once and never leaves this thread.
        unsafe { ExtAudioFileDispose(self.0) };
    }
}

impl AudioFile {
    fn open(path: &Path) -> Option<Self> {
        let bytes = path.as_os_str().as_bytes();
        let mut file = ptr::null_mut();
        // Use the POSIX path, without interpreting '#', '%' or Unicode as URL syntax.
        // AudioToolbox probes the actual stream, including generic audio-*.bin captures.
        unsafe {
            let url = CFURLCreateFromFileSystemRepresentation(
                ptr::null(),
                bytes.as_ptr(),
                bytes.len().try_into().ok()?,
                0,
            );
            if url.is_null() {
                return None;
            }
            let status = ExtAudioFileOpenURL(url, &mut file);
            CFRelease(url);
            if status != 0 || file.is_null() {
                return None;
            }
        }
        Some(Self(file))
    }

    fn configure(&self) -> Option<Downsampler> {
        let mut source = StreamFormat::default();
        const SIZE: u32 = size_of::<StreamFormat>() as u32;
        let mut size = SIZE;
        // Both properties take exactly one AudioStreamBasicDescription.
        let status = unsafe {
            ExtAudioFileGetProperty(self.0, FILE_FORMAT, &mut size, ptr::from_mut(&mut source).cast())
        };
        if status != 0 || size != SIZE || source.rate.fract() != 0.0 {
            return None;
        }
        let stride = source.channels.checked_mul(2)?;
        let converter = Downsampler::new(
            source.rate as usize,
            source.channels as usize,
            16,
            stride as usize,
        )?;
        let pcm = StreamFormat {
            rate: source.rate,
            format: u32::from_be_bytes(*b"lpcm"),
            flags: SIGNED_PACKED,
            bytes_per_packet: stride,
            frames_per_packet: 1,
            bytes_per_frame: stride,
            channels: source.channels,
            bits_per_channel: 16,
            reserved: 0,
        };
        let status = unsafe {
            ExtAudioFileSetProperty(self.0, CLIENT_FORMAT, SIZE, ptr::from_ref(&pcm).cast())
        };
        (status == 0).then_some(converter)
    }
}

pub fn decode(path: &Path, cancelled: impl Fn() -> bool) -> Option<Features> {
    if cancelled() {
        return None;
    }
    let file = AudioFile::open(path)?;
    let mut converter = file.configure()?;
    // Bound the working buffer to 256 KiB, independent of container metadata.
    let mut samples = vec![0_i16; BLOCK as usize * converter.channels];
    let capacity = size_of_val(samples.as_slice()) as u32;
    loop {
        if cancelled() {
            return None;
        }
        let mut frames = BLOCK;
        let mut buffers = BufferList {
            count: 1,
            buffer: AudioBuffer {
                channels: converter.channels as u32,
                bytes: capacity,
                data: samples.as_mut_ptr().cast(),
            },
        };
        // ExtAudioFileRead is synchronous and receives only the current block.
        let status = unsafe { ExtAudioFileRead(file.0, &mut frames, &mut buffers) };
        if status != 0 || frames > BLOCK || cancelled() {
            return None;
        }
        if frames == 0 {
            return converter.output.finish();
        }
        let len = frames as usize * converter.channels * 2;
        if buffers.count != 1
            || buffers.buffer.data != samples.as_mut_ptr().cast()
            || buffers.buffer.channels != converter.channels as u32
            || buffers.buffer.bytes > capacity
            || (buffers.buffer.bytes as usize) < len
            || converter.native_frames + frames as usize > 720 * converter.rate
        {
            return None;
        }
        // The frame count is bounded above. Read only that many initialized
        // interleaved little-endian samples, even on a short non-final read.
        let pcm = unsafe { std::slice::from_raw_parts(samples.as_ptr().cast::<u8>(), len) };
        if !converter.consume(pcm) {
            return None;
        }
    }
}
