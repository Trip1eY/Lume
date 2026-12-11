import { FontStyle, LyricTextEffect, PaletteColors } from '../types';

export function resolveLyricFontFamily(style: FontStyle, isLatin = false): string {
  switch (style) {
    case 'editorial_serif':
      return '"Georgia", "Times New Roman", "Noto Serif SC", "Songti SC", "STSong", serif';
    case 'ultra_light':
      return '"Inter", "PingFang SC", "HarmonyOS Sans SC", "Microsoft YaHei UI Light", "Microsoft YaHei", sans-serif';
    case 'bold_modern':
      return '"Inter", "PingFang SC", "HarmonyOS Sans SC", "Microsoft YaHei UI", "Segoe UI", sans-serif';
    case 'classic_kai':
      return '"LXGW WenKai", "STKaiti", "KaiTi", "Kaiti SC", "DFKai-SB", "Georgia", serif';
    case 'rounded_soft':
      return '"PingFang SC", "Yuanti SC", "Hiragino Maru Gothic ProN", "HarmonyOS Sans SC", "Microsoft YaHei UI", sans-serif';
    case 'minimal_sans':
    default:
      if (isLatin) {
        return '"Georgia", "Times New Roman", "Noto Serif SC", "Songti SC", "STSong", serif';
      }
      return '"Inter", "PingFang SC", "HarmonyOS Sans SC", "Microsoft YaHei UI", "Segoe UI", system-ui, sans-serif';
  }
}

export function resolveLyricFontWeight(style: FontStyle, isActivePlane = false): number {
  switch (style) {
    case 'ultra_light':
      return isActivePlane ? 400 : 300;
    case 'bold_modern':
      return isActivePlane ? 700 : 600;
    case 'rounded_soft':
      return isActivePlane ? 600 : 500;
    case 'editorial_serif':
    case 'classic_kai':
    case 'minimal_sans':
    default:
      return isActivePlane ? 500 : 400;
  }
}

/**
 * Clean, restrained shadows positioned neatly just beneath the text glyphs
 * (zero muddy blur clouds, zero harsh layered seams).
 */
export function resolveLyricTextShadow(
  effect: LyricTextEffect | undefined,
  palette: PaletteColors
): string {
  const [r, g, b] = palette.beatAccent;
  const dark = palette.isDark;

  switch (effect) {
    case 'float_shadow':
      return dark
        ? '0 4px 7px rgba(0, 0, 0, 0.48)'
        : '0 4px 7px rgba(15, 24, 34, 0.22)';

    case 'extrude_3d':
      return dark
        ? '0 1.5px 0 rgba(0, 0, 0, 0.48), 0 4px 6px rgba(0, 0, 0, 0.38)'
        : '0 1.5px 0 rgba(120, 136, 154, 0.36), 0 4px 6px rgba(18, 28, 40, 0.16)';

    case 'neon_glow':
      return dark
        ? `0 2px 10px rgba(${r}, ${g}, ${b}, 0.44), 0 2px 4px rgba(0, 0, 0, 0.3)`
        : `0 2px 9px rgba(${r}, ${g}, ${b}, 0.28), 0 2px 4px rgba(18, 28, 40, 0.12)`;

    case 'soft':
    default:
      return dark
        ? '0 2px 5px rgba(0, 0, 0, 0.32)'
        : '0 2px 5px rgba(18, 32, 42, 0.1)';
  }
}

/**
 * Matching clean downward drop-shadow for gradient background-clipped active tokens.
 */
export function resolveClippedTokenFilter(
  effect: LyricTextEffect | undefined,
  palette: PaletteColors
): string {
  const [r, g, b] = palette.beatAccent;
  const dark = palette.isDark;

  switch (effect) {
    case 'float_shadow':
      return dark
        ? 'drop-shadow(0 4px 6px rgba(0, 0, 0, 0.48))'
        : 'drop-shadow(0 3px 5px rgba(15, 24, 34, 0.22))';
    case 'extrude_3d':
      return dark
        ? 'drop-shadow(0 1.5px 0 rgba(0, 0, 0, 0.48)) drop-shadow(0 4px 5px rgba(0, 0, 0, 0.36))'
        : 'drop-shadow(0 1.5px 0 rgba(120, 136, 154, 0.36)) drop-shadow(0 3px 5px rgba(18, 28, 40, 0.16))';
    case 'neon_glow':
      return dark
        ? `drop-shadow(0 2px 9px rgba(${r}, ${g}, ${b}, 0.46))`
        : `drop-shadow(0 2px 8px rgba(${r}, ${g}, ${b}, 0.28))`;
    case 'soft':
    default:
      return dark
        ? 'drop-shadow(0 2px 4px rgba(0, 0, 0, 0.3))'
        : 'drop-shadow(0 1.5px 3px rgba(18, 32, 42, 0.1))';
  }
}
