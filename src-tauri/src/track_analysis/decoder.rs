use super::rules::Features;
use std::path::Path;

#[cfg(windows)]
pub(super) fn lower_priority() {
    use windows::Win32::System::Threading::*;
    unsafe {
        let thread = GetCurrentThread();
        let _ = SetThreadPriority(thread, THREAD_PRIORITY_BELOW_NORMAL);
        let (mut available, mut system) = (0, 0);
        if GetProcessAffinityMask(GetCurrentProcess(), &mut available, &mut system).is_ok() && available != 0 {
            let first = available & available.wrapping_neg();
            let other = available & !first;
            let second = other & other.wrapping_neg();
            let _ = SetThreadAffinityMask(thread, first | second);
        }
    }
}

#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
pub(super) use macos::{decode, lower_priority};

#[cfg(not(any(windows, target_os = "macos")))]
pub(super) fn lower_priority() {}

#[cfg(not(any(windows, target_os = "macos")))]
pub(super) fn decode(_: &Path, _: impl Fn() -> bool) -> Option<Features> {
    None
}

#[cfg(any(windows, target_os = "macos"))]
struct Downsampler {
    rate: usize,
    channels: usize,
    width: usize,
    remaining: usize,
    integral: f64,
    native_frames: usize,
    output: super::rules::Extractor,
}

#[cfg(any(windows, target_os = "macos"))]
impl Downsampler {
    fn new(rate: usize, channels: usize, bits: usize, stride: usize) -> Option<Self> {
        if !(8_000..=384_000).contains(&rate) || !(1..=32).contains(&channels)
            || ![8, 16, 24, 32].contains(&bits) || stride != channels * (bits / 8)
        {
            return None;
        }
        Some(Self {
            rate,
            channels,
            width: bits / 8,
            remaining: rate,
            integral: 0.0,
            native_frames: 0,
            output: super::rules::Extractor::new(),
        })
    }

    fn consume(&mut self, bytes: &[u8]) -> bool {
        let stride = self.channels * self.width;
        if bytes.len() % stride != 0 {
            return false;
        }
        for frame in bytes.chunks_exact(stride) {
            let mut sum = 0.0;
            for pcm in frame.chunks_exact(self.width) {
                sum += match self.width {
                    1 => (pcm[0] as f64 - 128.0) / 128.0,
                    2 => i16::from_le_bytes([pcm[0], pcm[1]]) as f64 / 32768.0,
                    3 => i32::from_le_bytes([0, pcm[0], pcm[1], pcm[2]]) as f64 / 2147483648.0,
                    _ => i32::from_le_bytes([pcm[0], pcm[1], pcm[2], pcm[3]]) as f64 / 2147483648.0,
                };
            }
            let mono = sum / self.channels as f64;
            // Integrate fractional input samples across each output interval.
            // Both accumulators carry over to the next decoder buffer.
            let mut units = super::rules::RATE;
            while units > 0 {
                let take = units.min(self.remaining);
                self.integral += mono * take as f64;
                self.remaining -= take;
                units -= take;
                if self.remaining == 0 {
                    if !self.output.push((self.integral / self.rate as f64) as f32) {
                        return false;
                    }
                    self.integral = 0.0;
                    self.remaining = self.rate;
                }
            }
            self.native_frames += 1;
        }
        true
    }
}

#[cfg(windows)]
pub(super) fn decode(path: &Path, cancelled: impl Fn() -> bool) -> Option<Features> {
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::Media::MediaFoundation::*;
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};

    struct Com;
    impl Drop for Com {
        fn drop(&mut self) { unsafe { CoUninitialize() } }
    }
    struct Mf;
    impl Drop for Mf {
        fn drop(&mut self) { unsafe { let _ = MFShutdown(); } }
    }

    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();

    // All COM interfaces and their locks stay on the worker that created them.
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok().ok()?;
        let _com = Com;
        MFStartup(MF_VERSION, MFSTARTUP_FULL).ok()?;
        let _mf = Mf;
        // Open the native filename once; URL parsing can reinterpret Unicode and % escapes.
        let bytes = MFCreateFile(MF_ACCESSMODE_READ, MF_OPENMODE_FAIL_IF_NOT_EXIST, MF_FILEFLAGS_NONE, PCWSTR(wide.as_ptr())).ok()?;
        let reader = MFCreateSourceReaderFromByteStream(&bytes, None).ok()?;
        let stream = MF_SOURCE_READER_FIRST_AUDIO_STREAM.0 as u32;
        reader.SetStreamSelection(MF_SOURCE_READER_ALL_STREAMS.0 as u32, false).ok()?;
        reader.SetStreamSelection(stream, true).ok()?;

        let pcm = MFCreateMediaType().ok()?;
        pcm.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio).ok()?;
        pcm.SetGUID(&MF_MT_SUBTYPE, &MFAudioFormat_PCM).ok()?;
        reader.SetCurrentMediaType(stream, None, &pcm).ok()?;
        let media = reader.GetCurrentMediaType(stream).ok()?;
        let mut converter = Downsampler::new(
            media.GetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND).ok()? as usize,
            media.GetUINT32(&MF_MT_AUDIO_NUM_CHANNELS).ok()? as usize,
            media.GetUINT32(&MF_MT_AUDIO_BITS_PER_SAMPLE).ok()? as usize,
            media.GetUINT32(&MF_MT_AUDIO_BLOCK_ALIGNMENT).ok()? as usize,
        )?;

        let mut first_timestamp = None;
        let invalid_flags = (MF_SOURCE_READERF_ERROR.0 | MF_SOURCE_READERF_CURRENTMEDIATYPECHANGED.0) as u32;
        loop {
            if cancelled() { return None; }
            let (mut flags, mut pts, mut sample) = (0, 0, None);
            reader.ReadSample(stream, 0, None, Some(&mut flags), Some(&mut pts), Some(&mut sample)).ok()?;
            if flags & invalid_flags != 0 { return None; }
            if let Some(sample) = sample {
                let origin = *first_timestamp.get_or_insert(pts);
                let timestamp = pts.checked_sub(origin)? as f64 / 10_000_000.0;
                let decoded = converter.native_frames as f64 / converter.rate as f64;
                if (timestamp - decoded).abs() > 0.3 { return None; }

                let buffer = sample.ConvertToContiguousBuffer().ok()?;
                let (mut ptr, mut len) = (std::ptr::null_mut(), 0);
                buffer.Lock(&mut ptr, None, Some(&mut len)).ok()?;
                // Only read within the current length, while the buffer is locked.
                let accepted = len == 0 || (!ptr.is_null() && converter.consume(
                    std::slice::from_raw_parts(ptr, len as usize)
                ));
                buffer.Unlock().ok()?;
                if !accepted { return None; }
            }
            if flags & MF_SOURCE_READERF_ENDOFSTREAM.0 as u32 != 0 { break; }
        }
        converter.output.finish()
    }
}
