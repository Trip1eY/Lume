import React, { useState } from 'react';
import { isMacDesktop } from '../utils/tauriBridge';
import {
  X,
  RotateCcw,
  Sparkles,
  Play,
  EyeOff,
  SlidersHorizontal,
  Waves,
  Type,
  Layers,
  Copy,
  Check,
  Shuffle,
  Cpu,
  ChevronDown,
} from 'lucide-react';
import {
  CameraMode,
  CoverDisplayMode,
  EchoMode,
  FontStyle,
  LyricRevealMode,
  LyricStageLayout,
  LyricTextEffect,
  LyricTransitionStyle,
  SpatialEffectType,
  SpatialPlaneMotion,
  ThemeMode,
  TweakSettings,
  WaveformStyle,
} from '../types';
import { PRESETS } from '../utils/presets';
import { climaxControls } from '../utils/dockControls';
import type { LyricAIControls } from '../audio/lyricAI';
import { LyricModelPanel } from './LyricModelPanel';
import { EffectGlyph } from './EffectGlyph';
import { resolveLyricFontFamily, resolveLyricFontWeight } from '../utils/typography';
import './TweakDrawer.css';

interface TweakDrawerProps {
  open: boolean;
  tab: TweakTab;
  setTab: (tab: TweakTab) => void;
  settings: TweakSettings;
  lyricAI: LyricAIControls;
  isDark: boolean;
  onChange: (patch: Partial<TweakSettings>) => void;
  onReset: () => void;
  onPreviewIsland: () => void;
  onHideIsland: () => void;
  onOpenUpdate: () => void;
  onClose: () => void;
}

export type TweakTab = 'cover' | 'lyrics' | 'visuals' | 'atmosphere' | 'local-ai';

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  format?: (v: number) => string;
  onChange: (v: number) => void;
}

const SliderRow: React.FC<SliderRowProps> = ({
  label,
  value,
  min,
  max,
  step,
  unit = '',
  format,
  onChange,
}) => {
  const display = `${format ? format(value) : value}${unit}`;
  return (
    <label className="tweak-slider-row">
      <span className="tweak-slider-head">
        <span>{label}</span>
        <span className="tweak-value">{display}</span>
      </span>
      <input
        type="range"
        aria-label={label}
        aria-valuetext={display}
        className="workshop-range"
        style={{ '--fill': `${100 * (value - min) / (max - min)}%` } as React.CSSProperties}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(e.currentTarget.valueAsNumber)}
      />
    </label>
  );
};

const categories = [
  { id: 'visuals', name: '空间特效', icon: Waves },
  { id: 'lyrics', name: '歌词', icon: Type },
  { id: 'atmosphere', name: '氛围', icon: Layers },
  { id: 'cover', name: '封面', icon: Sparkles },
  { id: 'local-ai', name: '本地 AI', icon: Cpu },
] as const;

const strengths = [
  { value: 'off', label: '关闭' },
  { value: 'subtle', label: '轻柔' },
  { value: 'cinematic', label: '电影感' },
] as const;

const planeReveal = [
  { value: 'karaoke', label: '逐字流光' },
  { value: 'line', label: '整句高亮' },
] as const;

function Choices<T extends string>({ label, items, selected, onSelect, shortcut, preview }: {
  label: string;
  items: readonly { value: T; label: string }[];
  selected: T;
  onSelect: (value: T) => void;
  shortcut?: string;
  preview?: (value: T) => React.ReactNode;
}) {
  return (
    <div className="workshop-choice" role="group" aria-label={label}>
      <h3>{label}{shortcut && <kbd title={`按 ${shortcut} 切换`}>{shortcut}</kbd>}</h3>
      <div className={`workshop-options options-${items.length}${preview ? ' has-preview' : ''}`}>
        {items.map(item => (
          <button key={item.value} aria-pressed={selected === item.value} onClick={() => onSelect(item.value)}>
            {preview?.(item.value)}
            {item.label}
          </button>
        ))}
      </div>
    </div>
  );
}

const coverModes: Array<{ value: CoverDisplayMode; label: string; hint: string }> = [
  { value: 'ending', label: '仅结尾展开', hint: '歌曲即将结束时，封面分三段展开' },
  { value: 'intro_ending', label: '开场和结尾', hint: '切歌时显示胶囊，结尾展开封面' },
  { value: 'always_card', label: '常驻卡片', hint: '始终显示完整的专辑封面' },
  { value: 'always_pill', label: '常驻胶囊', hint: '居中显示紧凑的播放信息' },
  { value: 'hidden', label: '纯净隐藏', hint: '播放时不自动弹出封面' },
];

const themes: Array<{ value: ThemeMode; label: string; swatch: string }> = [
  {
    value: 'album_glow_light',
    label: '封面浅雾',
    swatch: 'radial-gradient(ellipse at 28% 0%, #fef6fc, transparent 68%), linear-gradient(125deg, #96c8ea, #f3d7e8)',
  },
  {
    value: 'album_glow_dark',
    label: '封面暗夜',
    swatch: 'radial-gradient(ellipse at 5% 5%, #4d90ac, transparent 76%), linear-gradient(130deg, #111933, #502f5d)',
  },
  { value: 'mint_mist', label: '薄荷雾白', swatch: 'linear-gradient(155deg, #9adddb, #f2fcfb)' },
  { value: 'album_mist', label: '封面取色', swatch: 'linear-gradient(140deg, #92b4d6, #ead0b0 62%, #deb6b0)' },
  { value: 'warm_paper', label: '暖羊皮纸', swatch: 'linear-gradient(145deg, #e8c9a5, #fff8ed)' },
  { value: 'obsidian', label: '曜石暗夜', swatch: 'linear-gradient(135deg, #1b3f4d, #0a0c0f)' },
];

const stageLayouts: Array<{ value: LyricStageLayout; label: string }> = [
  { value: 'cinema', label: '电影单句' },
  { value: 'spatial_plane', label: '3D 平面' },
];

const spatialPlaneMotions: Array<{ value: SpatialPlaneMotion; label: string }> = [
  { value: 'rhythmic_glide', label: '律动横移' },
  { value: 'static', label: '固定居中' },
];

const revealModes: Array<{ value: LyricRevealMode; label: string }> = [
  { value: 'char', label: '逐字卡点' },
  { value: 'karaoke', label: '逐字流光' },
  { value: 'line', label: '整段弹出' },
];

const transitions: Array<{ value: LyricTransitionStyle; label: string }> = [
  { value: 'spatial_zoom', label: '景深穿屏' },
  { value: 'mist_rise', label: '雾散轻升' },
  { value: 'ink_sweep', label: '水墨拂现' },
  { value: 'cinema_fade', label: '胶片溶影' },
  { value: 'float_scale', label: '弹跳律动' },
];

const fonts: Array<{ value: FontStyle; label: string }> = [
  { value: 'minimal_sans', label: '原版混排' },
  { value: 'ultra_light', label: '纤细现代' },
  { value: 'editorial_serif', label: '雅致宋体' },
  { value: 'bold_modern', label: '凝练黑体' },
  { value: 'classic_kai', label: '清雅楷体' },
  { value: 'rounded_soft', label: '温润圆体' },
];

const textEffects: Array<{ value: LyricTextEffect; label: string }> = [
  { value: 'soft', label: '柔影' },
  { value: 'float_shadow', label: '浮空阴影' },
  { value: 'extrude_3d', label: '立体浮雕' },
  { value: 'neon_glow', label: '流光辉映' },
];

const echoModes: Array<{ value: EchoMode; label: string }> = [
  { value: 'smart', label: '拉长/叠词' },
  { value: 'explicit', label: '仅伴唱' },
  { value: 'always', label: '每句尾字' },
  { value: 'off', label: '关闭' },
];

const cameraModes: Array<{ value: CameraMode; label: string }> = [
  { value: 'spatial_warp', label: '空间穿梭' },
  { value: 'line_guided', label: '线条引导' },
  { value: 'random_drift', label: '随机运镜' },
  { value: 'static', label: '固定居中' },
];

const waveStyles: Array<{ value: WaveformStyle; label: string }> = [
  { value: 'needle', label: '原版针式' },
  { value: 'silk', label: '丝滑水波' },
  { value: 'bars', label: '微距声纹' },
];

const spatialEffects: Array<{ value: SpatialEffectType; label: string }> = [
  { value: 'dot_matrix', label: '立体点阵' },
  { value: 'silk_ink', label: '水墨丝带' },
  { value: 'starlight_field', label: '深空星域' },
  { value: 'acoustic_rings', label: '空间声环' },
  { value: 'aurora_wave', label: '极光波纹' },
  { value: 'optical_grating', label: '流光光栅' },
  { value: 'water_ripples', label: '水镜涟漪' },
  { value: 'light_corridor', label: '时空光廊' },
  { value: 'none', label: '纯净留白' },
];

export const TweakDrawer = React.memo(function TweakDrawer({
  tab,
  setTab,
  open,
  settings,
  lyricAI,
  isDark,
  onChange,
  onReset,
  onPreviewIsland,
  onHideIsland,
  onOpenUpdate,
  onClose,
}: TweakDrawerProps) {
  const climax = climaxControls(settings);
  const [copied, setCopied] = useState(false);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const presetsButton = React.useRef<HTMLButtonElement>(null);
  const plane = settings.lyricStageLayout === 'spatial_plane';
  const effect = settings.showRibbons ? settings.spatialEffect : 'none';

  React.useEffect(() => {
    if (!open) setPresetsOpen(false);
  }, [open]);

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(settings, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleSelectStageLayout = (layout: LyricStageLayout) => {
    if (layout === 'spatial_plane') {
      onChange({
        lyricStageLayout: 'spatial_plane',
        cameraMode: 'static',
        spatialPlaneMotion: 'rhythmic_glide',
      });
    } else {
      onChange({ lyricStageLayout: 'cinema' });
    }
  };

  const stageChoice = (
    <Choices label="歌词舞台" shortcut="V" items={stageLayouts}
      selected={settings.lyricStageLayout} onSelect={handleSelectStageLayout} />
  );

  return (
    <aside
      className={`workshop glass-drawer glass-drawer-right ${open ? 'is-open' : ''} ${isDark ? 'is-dark' : ''}`}
      aria-label="动效与视觉微调面板"
      onKeyDown={event => {
        if (event.code === 'Space') event.stopPropagation();
        if (event.key === 'Escape' && presetsOpen) {
          event.stopPropagation();
          setPresetsOpen(false);
          presetsButton.current?.focus();
        }
      }}
    >
      <div className="drawer-header">
        <div className="drawer-title-group">
          <SlidersHorizontal size={15} strokeWidth={1.7} />
          <span>微调工坊</span>
        </div>
        <div className="drawer-header-actions">
          <button className="workshop-presets-btn" ref={presetsButton}
            aria-expanded={presetsOpen} aria-controls="workshop-presets"
            onClick={() => setPresetsOpen(!presetsOpen)}>
            预设 <ChevronDown size={12} />
          </button>
          <button className="icon-btn-subtle" onClick={handleCopyJson} title="复制当前参数 JSON">
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </button>
          <button className="icon-btn-subtle" onClick={onReset} title="重置为默认参数">
            <RotateCcw size={14} />
          </button>
          <button className="icon-btn-subtle" onClick={onClose} title="关闭面板">
            <X size={16} />
          </button>
        </div>
      </div>

      <div id="workshop-presets" role="group" aria-label="快速预设" hidden={!presetsOpen}>
        {PRESETS.map(p => {
          const patch = plane ? { ...p.patch, cameraMode: 'static' as const } : p.patch;
          const selected = (Object.keys(patch) as (keyof TweakSettings)[]).every(key => settings[key] === patch[key]);
          return (
            <button key={p.id} aria-pressed={selected} title={p.desc}
              onClick={() => {
                onChange(patch);
                setPresetsOpen(false);
                presetsButton.current?.focus();
              }}>
              <span className="preset-color" style={{ background: themes.find(t => t.value === patch.theme)?.swatch }} />
              {p.name}
              {selected && <Check size={13} />}
            </button>
          );
        })}
      </div>

      <div className="workshop-nav" role="group" aria-label="微调分类">
        {categories.map(({ id, name, icon: Icon }) => (
          <button key={id} aria-pressed={tab === id}
            aria-label={id === 'local-ai' ? '本地 AI 增强' : name}
            onClick={() => { setPresetsOpen(false); setTab(id); }}>
            <Icon size={16} strokeWidth={1.7} />
            {name}
          </button>
        ))}
        <span className="workshop-indicator"
          style={{ transform: `translateX(${categories.findIndex(c => c.id === tab) * 100}%)` }} />
      </div>

      <div className="drawer-body" key={tab}>
        {tab === 'local-ai' && open && <LyricModelPanel model={lyricAI} isDark={isDark} />}
        {tab === 'cover' && (
          <div className="tweak-section">
            <h3>封面出现时机<kbd title="按 C 展开或收起">C</kbd></h3>
            <div className="mode-card-list">
              {coverModes.map((m) => (
                <button
                  key={m.value}
                  className="mode-card" aria-pressed={settings.coverMode === m.value}
                  onClick={() => onChange({ coverMode: m.value })}
                >
                  <span className="mode-card-label">{m.label}</span>
                  <span className="mode-check">{settings.coverMode === m.value && <Check size={11} strokeWidth={2.5} />}</span>
                  <span className="mode-card-hint">{m.hint}</span>
                </button>
              ))}
            </div>

            <div className="tweak-action-row">
              <button className="action-btn-primary" onClick={onPreviewIsland}>
                <Play size={13} />
                <span>预览封面动效</span>
              </button>
              <button className="action-btn-ghost" onClick={onHideIsland} title="收起卡片">
                <EyeOff size={13} />
                <span>收起</span>
              </button>
            </div>

            <div className="tweak-divider" />
            {(settings.coverMode === 'ending' || settings.coverMode === 'intro_ending') && (
              <SliderRow
                label="结尾提前触发时长"
                value={settings.endingLeadSeconds}
                min={3}
                max={20}
                step={1}
                unit="s"
                onChange={(v) => onChange({ endingLeadSeconds: v })}
              />
            )}

            <SliderRow
              label="灵动岛变形节奏"
              value={settings.morphSpeed}
              min={0.5}
              max={1.8}
              step={0.05}
              format={(v) => `${v.toFixed(2)}x`}
              onChange={(v) => onChange({ morphSpeed: v })}
            />

            <label className="tweak-toggle-row">
              <span className="tweak-label">歌名显示书名号《 》</span>
              <input
                type="checkbox"
                checked={settings.coverTitleBrackets}
                onChange={(e) => onChange({ coverTitleBrackets: e.target.checked })}
              />
            </label>
          </div>
        )}

        {tab === 'lyrics' && (
          <div className="tweak-section">
            {stageChoice}
            {plane ? (
              <>
                <p className="tweak-inline-hint">滚轮预览歌词，点击任意一句跳转。运镜可在「空间特效」中调整。</p>
                <Choices label="当前句高亮" items={planeReveal}
                  selected={settings.lyricRevealMode === 'line' ? 'line' : 'karaoke'}
                  onSelect={lyricRevealMode => onChange({ lyricRevealMode })} />
              </>
            ) : (
              <>
                <Choices label="歌词弹出方式" items={revealModes}
                  selected={settings.lyricRevealMode} onSelect={lyricRevealMode => onChange({ lyricRevealMode })} />
                <Choices label="切换动效" items={transitions}
                  selected={settings.lyricTransition} onSelect={lyricTransition => onChange({ lyricTransition })} />
                <div className="tweak-divider" />
                <Choices label="背景飘影回声" items={echoModes}
                  selected={settings.echoMode} onSelect={echoMode => onChange({ echoMode })} />
                {settings.echoMode !== 'off' && (
                  <>
                    <SliderRow
                      label="回声不透明度"
                      value={settings.echoOpacity}
                      min={0.08}
                      max={0.45}
                      step={0.01}
                      format={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => onChange({ echoOpacity: v })}
                    />
                    <SliderRow
                      label="回声放大比例"
                      value={settings.echoScale}
                      min={1.15}
                      max={2.05}
                      step={0.01}
                      format={(v) => `${v.toFixed(2)}x`}
                      onChange={(v) => onChange({ echoScale: v })}
                    />
                  </>
                )}
              </>
            )}

            <div className="tweak-divider" />
            <Choices label="歌词字体" items={fonts} selected={settings.fontStyle}
              onSelect={fontStyle => onChange({ fontStyle })}
              preview={style => (
                <span className="font-sample" aria-hidden="true"
                  style={{ fontFamily: resolveLyricFontFamily(style), fontWeight: resolveLyricFontWeight(style) }}>
                  光<span style={{ fontFamily: resolveLyricFontFamily(style, true) }}>Aa</span>
                </span>
              )} />
            <Choices label="文字阴影" items={textEffects}
              selected={settings.lyricTextEffect || 'soft'} onSelect={lyricTextEffect => onChange({ lyricTextEffect })} />

            <SliderRow
              label="歌词字号"
              value={settings.fontSize}
              min={28}
              max={68}
              step={1}
              unit="px"
              onChange={(v) => onChange({ fontSize: v })}
            />
            <div className="tweak-divider" />
            <h3>歌词时序</h3>
            {!plane && (
              <>
                <SliderRow
                  label="逐字延迟间隔（无逐字时间戳时）"
                  value={settings.charStaggerMs}
                  min={40}
                  max={220}
                  step={5}
                  unit="ms"
                  onChange={(v) => onChange({ charStaggerMs: v })}
                />
                <SliderRow
                  label="入场时长"
                  value={settings.charEnterDurationMs}
                  min={160}
                  max={900}
                  step={20}
                  unit="ms"
                  onChange={(v) => onChange({ charEnterDurationMs: v })}
                />
                <SliderRow
                  label="入场模糊强度"
                  value={settings.enterBlurPx}
                  min={0}
                  max={24}
                  step={1}
                  unit="px"
                  onChange={(v) => onChange({ enterBlurPx: v })}
                />
                <SliderRow
                  label="入场上浮距离"
                  value={settings.enterLiftPx}
                  min={0}
                  max={24}
                  step={1}
                  unit="px"
                  onChange={(v) => onChange({ enterLiftPx: v })}
                />
              </>
            )}
            <SliderRow
              label="歌词时间轴微调"
              value={settings.lyricOffsetMs}
              min={-2000}
              max={2000}
              step={50}
              format={(v) => `${v > 0 ? '+' : ''}${v}ms`}
              onChange={(v) => onChange({ lyricOffsetMs: v })}
            />
          </div>
        )}

        {tab === 'visuals' && (
          <div className="tweak-section">
            <Choices label="背景特效" shortcut="E" items={spatialEffects} selected={effect}
              onSelect={spatialEffect => onChange({ spatialEffect, showRibbons: spatialEffect !== 'none' })}
              preview={scene => <EffectGlyph effect={scene} />} />

            <div className="tweak-divider" />
            <Choices label="高潮演出" items={strengths} selected={settings.climaxMode}
              onSelect={climaxMode => onChange({ climaxMode })} />
            <label className="tweak-toggle-row">
              <span className="tweak-label">高潮镜头拉远与摆动</span>
              <input type="checkbox" checked={settings.climaxCameraMotion} disabled={!climax.enabled}
                onChange={e => onChange({ climaxCameraMotion: e.target.checked })} />
            </label>
            <label className="tweak-toggle-row">
              <span className="tweak-label">进度条显示高潮区间</span>
              <input type="checkbox" checked={climax.showMarkers} disabled={!climax.enabled}
                onChange={e => onChange({ showClimaxMarkers: e.target.checked })} />
            </label>
            <div className="tweak-divider" />
            {stageChoice}
            {plane ? (
              <>
                <Choices label="平面运镜" items={spatialPlaneMotions}
                  selected={settings.spatialPlaneMotion || 'rhythmic_glide'}
                  onSelect={spatialPlaneMotion => onChange({ spatialPlaneMotion, cameraMode: 'static' })} />
                <p className="tweak-inline-hint">
                  {(settings.spatialPlaneMotion || 'rhythmic_glide') === 'rhythmic_glide'
                    ? '歌词平面微微倾斜，跟随节拍左右横移。'
                    : '平面静止居中，保留轻微的鼠标视差。'}
                </p>

                <SliderRow
                  label="3D 空间纵深（倾斜与透视）"
                  value={settings.spatialDepth}
                  min={0}
                  max={1.8}
                  step={0.05}
                  format={(v) => `${Math.round(v * 100)}%`}
                  onChange={(v) => onChange({ spatialDepth: v })}
                />

                {(settings.spatialPlaneMotion || 'rhythmic_glide') === 'rhythmic_glide' && (
                  <SliderRow
                    label="左右律动横移幅度"
                    value={settings.cameraTravel}
                    min={0.3}
                    max={1.7}
                    step={0.05}
                    format={(v) => `${v.toFixed(2)}x`}
                    onChange={(v) => onChange({ cameraTravel: v })}
                  />
                )}
              </>
            ) : (
              <>
                <Choices label="镜头运动" items={cameraModes}
                  selected={settings.cameraMode} onSelect={cameraMode => onChange({ cameraMode })} />

                <SliderRow
                  label="3D 空间纵深（透视与视差）"
                  value={settings.spatialDepth}
                  min={0}
                  max={1.8}
                  step={0.05}
                  format={(v) => `${Math.round(v * 100)}%`}
                  onChange={(v) => onChange({ spatialDepth: v })}
                />

                {settings.cameraMode !== 'static' && (
                  <>
                    <SliderRow
                      label="运镜移动幅度"
                      value={settings.cameraTravel}
                      min={0.3}
                      max={1.7}
                      step={0.05}
                      format={(v) => `${v.toFixed(2)}x`}
                      onChange={(v) => onChange({ cameraTravel: v })}
                    />
                    <SliderRow
                      label="跟随曲线倾角"
                      value={settings.cameraTilt}
                      min={0}
                      max={1.8}
                      step={0.05}
                      format={(v) => `${v.toFixed(2)}x`}
                      onChange={(v) => onChange({ cameraTilt: v })}
                    />
                    <button
                      className="action-btn-ghost full-width-btn"
                      onClick={() =>
                        onChange({ cameraSeed: Math.floor(Math.random() * 9999) + 1 })
                      }
                    >
                      <Shuffle size={12.5} />
                      <span>重新随机 3D 运镜轨迹</span>
                    </button>
                  </>
                )}
              </>
            )}

            {settings.showRibbons && settings.spatialEffect !== 'none' && (
              <>
                <div className="tweak-divider" />
                <h3>特效调节</h3>
                {settings.spatialEffect === 'silk_ink' && (
                  <SliderRow
                    label="丝带长度（横穿跨度）"
                    value={settings.ribbonLength}
                    min={0.6}
                    max={2.2}
                    step={0.05}
                    format={(v) => `${v.toFixed(2)}x`}
                    onChange={(v) => onChange({ ribbonLength: v })}
                  />
                )}
                <SliderRow
                  label="特效不透明度"
                  value={settings.ribbonOpacity}
                  min={0.15}
                  max={1.0}
                  step={0.01}
                  format={(v) => `${Math.round(v * 100)}%`}
                  onChange={(v) => onChange({ ribbonOpacity: v })}
                />
                <SliderRow
                  label="特效流动速率"
                  value={settings.ribbonSpeed}
                  min={0.25}
                  max={2.2}
                  step={0.05}
                  format={(v) => `${v.toFixed(2)}x`}
                  onChange={(v) => onChange({ ribbonSpeed: v })}
                />
                <SliderRow
                  label="特效音频律动"
                  value={settings.ribbonAudioReact}
                  min={0}
                  max={1.4}
                  step={0.01}
                  format={(v) => `${Math.round(v * 100)}%`}
                  onChange={(v) => onChange({ ribbonAudioReact: v })}
                />
              </>
            )}

            <div className="tweak-divider" />

            <label className="tweak-toggle-row">
              <span className="tweak-label">显示底部实时声波</span>
              <input
                type="checkbox"
                checked={settings.showWaveform}
                onChange={(e) => onChange({ showWaveform: e.target.checked })}
              />
            </label>

            {settings.showWaveform && (
              <>
                <Choices label="声波样式" items={waveStyles}
                  selected={settings.waveformStyle} onSelect={waveformStyle => onChange({ waveformStyle })} />
                <SliderRow
                  label="声波灵敏度"
                  value={settings.waveformSensitivity}
                  min={0.4}
                  max={2.5}
                  step={0.05}
                  format={(v) => `${v.toFixed(2)}x`}
                  onChange={(v) => onChange({ waveformSensitivity: v })}
                />
                <SliderRow
                  label="声波宽度"
                  value={settings.waveformWidthPct}
                  min={24}
                  max={72}
                  step={2}
                  unit="%"
                  onChange={(v) => onChange({ waveformWidthPct: v })}
                />
              </>
            )}
          </div>
        )}

        {tab === 'atmosphere' && (
          <div className="tweak-section">
            <h3>背景主题</h3>
            <div className="theme-grid">
              {themes.map((t) => (
                <button
                  key={t.value}
                  className="theme-card" aria-pressed={settings.theme === t.value}
                  onClick={() => onChange({ theme: t.value })}
                >
                  <span className="theme-swatch" style={{ background: t.swatch }}>
                    {settings.theme === t.value && <Check size={14} strokeWidth={2.5} />}
                  </span>
                  <span>{t.label}</span>
                </button>
              ))}
            </div>

            <div className="tweak-divider" />
            <h3>氛围光</h3>
            <SliderRow
              label="节奏脉冲强度"
              value={settings.beatBloomIntensity}
              min={0}
              max={1.8}
              step={0.01}
              format={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => onChange({ beatBloomIntensity: v })}
            />
            <SliderRow
              label="封面色彩浓度"
              value={settings.breathIntensity}
              min={0}
              max={1.4}
              step={0.01}
              format={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => onChange({ breathIntensity: v })}
            />
            <SliderRow
              label="流光游动速率"
              value={settings.breathSpeed}
              min={0.2}
              max={2.2}
              step={0.05}
              format={(v) => `${v.toFixed(2)}x`}
              onChange={(v) => onChange({ breathSpeed: v })}
            />

            <div className="tweak-divider" />

            <label className="tweak-toggle-row">
              <span className="tweak-label">静置时自动隐藏控制栏</span>
              <input
                type="checkbox"
                checked={settings.autoHideControls}
                onChange={(e) => onChange({ autoHideControls: e.target.checked })}
              />
            </label>

            <div className="shortcut-card">
              <h3>快捷键</h3>
              <div className="shortcut-grid">
                <kbd>Space</kbd><span>播放 / 暂停</span>
                <kbd>E</kbd><span>切换空间特效</span>
                <kbd>V</kbd><span>切换歌词舞台</span>
                <kbd>C</kbd><span>触发 / 收起封面灵动岛</span>
                <kbd>T</kbd><span>打开 / 关闭微调工坊</span>
                <kbd>L</kbd><span>打开 / 关闭音乐中心</span>
                <kbd>← / →</kbd><span>快退 / 快进 5 秒</span>
              </div>
            </div>

            <button className="action-btn-ghost full-width-btn" onClick={onOpenUpdate}>
              <Sparkles size={12.5} />
              <span>{isMacDesktop ? '版本与更新日志' : '离线更新包与更新日志'}</span>
            </button>
          </div>
        )}
      </div>
    </aside>
  );
});
