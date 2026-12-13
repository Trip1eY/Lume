import type { PaletteColors, ThemeMode } from '../types';

export interface ExtractedAccent {
  primary: [number, number, number];
  secondary: [number, number, number];
  beat: [number, number, number];
  richPrimary: [number, number, number];
  richSecondary: [number, number, number];
  deepBg: [number, number, number];
  temperature: number;
}

const DEFAULT_ACCENT: ExtractedAccent = {
  primary: [176, 226, 238],
  secondary: [204, 224, 232],
  beat: [132, 214, 238],
  richPrimary: [64, 152, 186],
  richSecondary: [92, 114, 168],
  deepBg: [10, 15, 22],
  temperature: 0,
};

// Signed cool-to-warm bias of the cover's midtones. Ignore near-gray noise
// and downweight sparse samples (e.g. one colorful logo on a black cover).
export function coverTemperature(meanRedMinusBlue: number, coverage: number): number {
  const level = Math.min(1, Math.max(0, (Math.abs(meanRedMinusBlue) - 5) / 45));
  if (!level || !coverage) return 0;
  return Math.sign(meanRedMinusBlue) * level * (2 - level) * Math.min(1, coverage / 0.16);
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      default:
        h = (r - g) / d + 4;
        break;
    }
    h /= 6;
  }
  return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  h = ((h % 1) + 1) % 1;
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, h) * 255),
    Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
  ];
}

function rgbToHex(rgb: [number, number, number]): string {
  return `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
}

export async function extractAlbumAccent(imageUrl?: string): Promise<ExtractedAccent> {
  if (!imageUrl) return DEFAULT_ACCENT;
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const size = 32;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(DEFAULT_ACCENT);
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;

        let bestSat = -1;
        let bestRgb: [number, number, number] = [132, 206, 224];
        let secondSat = -1;
        let secondRgb: [number, number, number] = [150, 178, 210];
        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let count = 0;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];
          if (a < 180) continue;
          const [h, s, l] = rgbToHsl(r, g, b);
          if (l > 0.12 && l < 0.88) {
            sumR += r;
            sumG += g;
            sumB += b;
            count++;
            const score = s * (1 - Math.abs(l - 0.5));
            if (score > bestSat) {
              bestSat = score;
              bestRgb = [r, g, b];
            } else if (score > secondSat) {
              const [bh] = rgbToHsl(bestRgb[0], bestRgb[1], bestRgb[2]);
              const hueDist = Math.min(Math.abs(h - bh), 1 - Math.abs(h - bh));
              if (hueDist > 0.08) {
                secondSat = score;
                secondRgb = [r, g, b];
              }
            }
          }
        }

        const avgRgb: [number, number, number] =
          count > 0
            ? [sumR / count, sumG / count, sumB / count]
            : DEFAULT_ACCENT.secondary;

        const [h1, s1] = rgbToHsl(bestRgb[0], bestRgb[1], bestRgb[2]);
        const [h2, s2] =
          secondSat > 0.05
            ? rgbToHsl(secondRgb[0], secondRgb[1], secondRgb[2])
            : rgbToHsl(avgRgb[0], avgRgb[1], avgRgb[2]);

        const pastelPrimary = hslToRgb(h1, Math.min(0.54, Math.max(0.22, s1 * 0.72)), 0.8);
        const pastelSecondary = hslToRgb(h2, Math.min(0.42, Math.max(0.16, s2 * 0.56)), 0.85);
        const beatTone = hslToRgb(h1, Math.min(0.72, Math.max(0.36, s1 * 0.92)), 0.68);
        const richPrimary = hslToRgb(h1, Math.min(0.78, Math.max(0.38, s1 * 0.95)), 0.54);
        const richSecondary = hslToRgb(h2, Math.min(0.68, Math.max(0.3, s2 * 0.85)), 0.48);
        const deepBg = hslToRgb(h1, Math.min(0.34, Math.max(0.14, s1 * 0.45)), 0.065);

        resolve({
          primary: pastelPrimary,
          secondary: pastelSecondary,
          beat: beatTone,
          richPrimary,
          richSecondary,
          deepBg,
          temperature: coverTemperature(avgRgb[0] - avgRgb[2], count / (size * size)),
        });
      } catch {
        resolve(DEFAULT_ACCENT);
      }
    };
    img.onerror = () => resolve(DEFAULT_ACCENT);
    img.src = imageUrl;
  });
}

type Rgb = [number, number, number];
export function mixRgb(a: Rgb, b: Rgb, amount: number): Rgb {
  return [Math.round(a[0] + (b[0] - a[0]) * amount), Math.round(a[1] + (b[1] - a[1]) * amount), Math.round(a[2] + (b[2] - a[2]) * amount)];
}

export function resolvePalette(theme: ThemeMode, albumAccent?: ExtractedAccent, mood?: { warmth: number; intensity: number } | null): PaletteColors {
  const accent = albumAccent ?? DEFAULT_ACCENT;
  const palette = themePalette(theme, accent);
  palette.climaxTemperature = accent.temperature;
  const warmth = Math.max(-1, Math.min(1, mood?.warmth ?? 0));
  const intensity = Math.max(0, Math.min(1, mood?.intensity ?? 0.5));
  const thermal: Rgb = warmth < 0 ? [126, 186, 244] : [252, 156, 112];
  const albumTone = mixRgb(accent.richPrimary, accent.beat, 0.52);
  palette.climaxAccent = mixRgb(albumTone, thermal, Math.abs(warmth) * (0.18 + intensity * 0.28));
  return palette;
}

function themePalette(theme: ThemeMode, accent: ExtractedAccent): PaletteColors {
  switch (theme) {
    case 'album_glow_light':
      return {
        bgBase: '#f6f7f9',
        mistPrimary: accent.primary,
        mistSecondary: accent.secondary,
        beatAccent: accent.beat,
        vignette: [224, 229, 236],
        inkPrimary: '#13161b',
        inkMuted: '#5f6773',
        ribbonMain: [28, 34, 44],
        ribbonSub: [104, 114, 128],
        waveColor: '#1d222b',
        isDark: false,
        albumAmbient: 'light',
      };
    case 'album_glow_dark':
      return {
        bgBase: rgbToHex(accent.deepBg),
        mistPrimary: accent.richPrimary,
        mistSecondary: accent.richSecondary,
        beatAccent: accent.beat,
        vignette: [5, 7, 11],
        inkPrimary: '#f7f9fc',
        inkMuted: '#b8c3d4',
        ribbonMain: [236, 244, 255],
        ribbonSub: [164, 186, 214],
        waveColor: '#eef4fb',
        isDark: true,
        albumAmbient: 'dark',
      };
    case 'album_mist':
      return {
        bgBase: '#f7f8f9',
        mistPrimary: accent.primary,
        mistSecondary: accent.secondary,
        beatAccent: accent.beat,
        vignette: [222, 227, 231],
        inkPrimary: '#14161a',
        inkMuted: '#6d737d',
        ribbonMain: [32, 36, 42],
        ribbonSub: [115, 122, 132],
        waveColor: '#22262c',
        isDark: false,
      };
    case 'warm_paper':
      return {
        bgBase: '#f8f6f2',
        mistPrimary: [236, 224, 208],
        mistSecondary: [225, 222, 214],
        beatAccent: [224, 204, 182],
        vignette: [226, 220, 212],
        inkPrimary: '#1a1815',
        inkMuted: '#787168',
        ribbonMain: [44, 39, 34],
        ribbonSub: [130, 121, 111],
        waveColor: '#29241f',
        isDark: false,
      };
    case 'obsidian':
      return {
        bgBase: '#0a0c0f',
        mistPrimary: [44, 98, 118],
        mistSecondary: [56, 72, 98],
        beatAccent: [68, 178, 212],
        vignette: [5, 7, 9],
        inkPrimary: '#f2f5f8',
        inkMuted: '#929ca9',
        ribbonMain: [228, 240, 248],
        ribbonSub: [148, 178, 194],
        waveColor: '#e2ebf2',
        isDark: true,
      };
    case 'mint_mist':
    default:
      return {
        bgBase: '#f7f9fa',
        mistPrimary: [176, 226, 238],
        mistSecondary: [198, 232, 242],
        beatAccent: [142, 214, 236],
        vignette: [218, 224, 228],
        inkPrimary: '#15171a',
        inkMuted: '#727980',
        ribbonMain: [32, 36, 40],
        ribbonSub: [112, 120, 128],
        waveColor: '#202327',
        isDark: false,
      };
  }
}
