import React, { useState } from 'react';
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

interface TweakDrawerProps {
  open: boolean;
  settings: TweakSettings;
  isDark: boolean;
  onChange: (patch: Partial<TweakSettings>) => void;
  onReset: () => void;
  onPreviewIsland: () => void;
  onHideIsland: () => void;
  onOpenUpdate: () => void;
  onClose: () => void;
}

type TabKey = 'cover' | 'lyrics' | 'visuals' | 'atmosphere';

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
}) => (
  <label className="tweak-slider-row">
    <div className="tweak-slider-head">
      <span className="tweak-label">{label}</span>
      <span className="tweak-value">
        {format ? format(value) : value}
        {unit}
      </span>
    </div>
    <input
      type="range"
      className="lume-range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(parseFloat(e.target.value))}
    />
  </label>
);

export const TweakDrawer: React.FC<TweakDrawerProps> = ({
  open,
  settings,
  isDark,
  onChange,
  onReset,
  onPreviewIsland,
  onHideIsland,
  onOpenUpdate,
  onClose,
}) => {
  const [tab, setTab] = useState<TabKey>('visuals');
  const [copied, setCopied] = useState(false);

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(settings, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  const coverModes: Array<{ value: CoverDisplayMode; label: string; hint: string }> = [
    { value: 'ending', label: '仅结尾展开', hint: '原版体验，尾声灵动岛三段变形' },
    { value: 'intro_ending', label: '开场+结尾', hint: '切歌弹出胶囊，尾声完整展开封面' },
    { value: 'always_card', label: '常驻卡片', hint: '始终保持专辑封面展开卡片' },
    { value: 'always_pill', label: '常驻胶囊', hint: '轻量“正在播放”胶囊常驻居中' },
    { value: 'hidden', label: '纯净隐藏', hint: '完全不弹出封面，只留歌词与声波' },
  ];

  const themes: Array<{ value: ThemeMode; label: string; swatch: string }> = [
    {
      value: 'album_glow_light',
      label: '封面浅雾',
      swatch: 'linear-gradient(135deg, #d7e8f5, #f5e6ef, #ffffff)',
    },
    {
      value: 'album_glow_dark',
      label: '封面暗夜',
      swatch: 'linear-gradient(135deg, #274863, #3c264a, #090c12)',
    },
    { value: 'mint_mist', label: '薄荷雾白', swatch: 'linear-gradient(135deg, #9edcf0, #f7f9fa)' },
    { value: 'album_mist', label: '封面取色', swatch: 'linear-gradient(135deg, #b8d8e8, #f2edf5)' },
    { value: 'warm_paper', label: '暖羊皮纸', swatch: 'linear-gradient(135deg, #ece2d6, #f8f6f2)' },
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

  return (
    <aside
      className={`glass-drawer glass-drawer-right ${open ? 'is-open' : ''} ${isDark ? 'is-dark' : ''}`}
      aria-label="动效与视觉微调面板"
    >
      <div className="drawer-header">
        <div className="drawer-title-group">
          <SlidersHorizontal size={15} strokeWidth={1.7} />
          <span>微调工坊</span>
        </div>
        <div className="drawer-header-actions">
          <button
            className="icon-btn-subtle"
            onClick={handleCopyJson}
            title="复制当前参数 JSON"
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
          </button>
          <button
            className="icon-btn-subtle"
            onClick={onReset}
            title="重置为默认参数"
          >
            <RotateCcw size={14} />
          </button>
          <button className="icon-btn-subtle" onClick={onClose} title="关闭面板">
            <X size={16} />
          </button>
        </div>
      </div>

      {/* Quick Presets */}
      <div className="preset-strip">
        {PRESETS.map((p) => {
          const isMatch =
            p.patch.theme === settings.theme &&
            (p.patch.spatialEffect ? p.patch.spatialEffect === (settings.showRibbons ? settings.spatialEffect : 'none') : true) &&
            (p.patch.lyricRevealMode ? p.patch.lyricRevealMode === settings.lyricRevealMode : true);
          return (
            <button
              key={p.id}
              className={`preset-pill ${isMatch ? 'is-active' : ''}`}
              onClick={() =>
                onChange(
                  settings.lyricStageLayout === 'spatial_plane'
                    ? { ...p.patch, cameraMode: 'static' }
                    : p.patch
                )
              }
              title={p.desc}
            >
              {p.name}
            </button>
          );
        })}
      </div>

      {/* Category Tabs */}
      <div className="tweak-tabs">
        <button
          className={`tweak-tab ${tab === 'visuals' ? 'is-active' : ''}`}
          onClick={() => setTab('visuals')}
        >
          <Waves size={13} />
          <span>空间特效</span>
        </button>
        <button
          className={`tweak-tab ${tab === 'lyrics' ? 'is-active' : ''}`}
          onClick={() => setTab('lyrics')}
        >
          <Type size={13} />
          <span>歌词</span>
        </button>
        <button
          className={`tweak-tab ${tab === 'atmosphere' ? 'is-active' : ''}`}
          onClick={() => setTab('atmosphere')}
        >
          <Layers size={13} />
          <span>氛围</span>
        </button>
        <button
          className={`tweak-tab ${tab === 'cover' ? 'is-active' : ''}`}
          onClick={() => setTab('cover')}
        >
          <Sparkles size={13} />
          <span>封面</span>
        </button>
      </div>

      <div className="drawer-body">
        {tab === 'cover' && (
          <div className="tweak-section">
            <div className="tweak-group-title">封面出现时机（选择性触发）</div>
            <div className="mode-card-list">
              {coverModes.map((m) => (
                <button
                  key={m.value}
                  className={`mode-card ${settings.coverMode === m.value ? 'is-active' : ''}`}
                  onClick={() => onChange({ coverMode: m.value })}
                >
                  <span className="mode-card-label">{m.label}</span>
                  <span className="mode-card-hint">{m.hint}</span>
                </button>
              ))}
            </div>

            <div className="tweak-action-row">
              <button className="action-btn-primary" onClick={onPreviewIsland}>
                <Play size={13} />
                <span>立即预览三段式变形</span>
              </button>
              <button className="action-btn-ghost" onClick={onHideIsland} title="收起卡片">
                <EyeOff size={13} />
                <span>收起</span>
              </button>
            </div>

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
            <div className="tweak-group-title">歌词显示模式（快捷键 V 切换）</div>
            <div className="segmented-row segmented-row-2">
              {stageLayouts.map((sl) => (
                <button
                  key={sl.value}
                  className={`seg-btn ${settings.lyricStageLayout === sl.value ? 'is-active' : ''}`}
                  onClick={() => handleSelectStageLayout(sl.value)}
                >
                  {sl.label}
                </button>
              ))}
            </div>
            {settings.lyricStageLayout === 'spatial_plane' && (
              <div className="tweak-inline-hint">
                已启用 3D 平面专属「律动横移」运镜（可在空间特效页切回固定居中）· 点击任意歌词可跳转，滚轮可预览
              </div>
            )}

            <div className="tweak-divider" />
            {settings.lyricStageLayout === 'spatial_plane' ? (
              <>
                <div className="tweak-group-title">当前句高亮方式</div>
                <div className="segmented-row segmented-row-2">
                  <button
                    className={`seg-btn ${settings.lyricRevealMode !== 'line' ? 'is-active' : ''}`}
                    onClick={() => onChange({ lyricRevealMode: 'karaoke' })}
                  >
                    逐字流光
                  </button>
                  <button
                    className={`seg-btn ${settings.lyricRevealMode === 'line' ? 'is-active' : ''}`}
                    onClick={() => onChange({ lyricRevealMode: 'line' })}
                  >
                    整句高亮
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="tweak-group-title">歌词弹出方式（逐字 / 整段）</div>
                <div className="segmented-row">
                  {revealModes.map((rm) => (
                    <button
                      key={rm.value}
                      className={`seg-btn ${settings.lyricRevealMode === rm.value ? 'is-active' : ''}`}
                      onClick={() => onChange({ lyricRevealMode: rm.value })}
                    >
                      {rm.label}
                    </button>
                  ))}
                </div>

                <div className="tweak-group-title">渐入渐出方式</div>
                <div className="segmented-row segmented-row-3grid">
                  {transitions.map((tr) => (
                    <button
                      key={tr.value}
                      className={`seg-btn ${settings.lyricTransition === tr.value ? 'is-active' : ''}`}
                      onClick={() => onChange({ lyricTransition: tr.value })}
                    >
                      {tr.label}
                    </button>
                  ))}
                </div>

                <div className="tweak-divider" />
                <div className="tweak-group-title">背景飘影回声（末尾括号 / 拉长音 / 叠词）</div>
                <div className="segmented-row segmented-row-4">
                  {echoModes.map((em) => (
                    <button
                      key={em.value}
                      className={`seg-btn ${settings.echoMode === em.value ? 'is-active' : ''}`}
                      onClick={() => onChange({ echoMode: em.value })}
                    >
                      {em.label}
                    </button>
                  ))}
                </div>

                {settings.echoMode !== 'off' && (
                  <>
                    <SliderRow
                      label="回声不透明度"
                      value={settings.echoOpacity}
                      min={0.08}
                      max={0.45}
                      step={0.02}
                      format={(v) => `${Math.round(v * 100)}%`}
                      onChange={(v) => onChange({ echoOpacity: v })}
                    />
                    <SliderRow
                      label="回声放大比例"
                      value={settings.echoScale}
                      min={1.15}
                      max={2.05}
                      step={0.05}
                      format={(v) => `${v.toFixed(2)}x`}
                      onChange={(v) => onChange({ echoScale: v })}
                    />
                  </>
                )}
              </>
            )}

            <div className="tweak-divider" />
            <div className="tweak-group-title">字体排版与立体阴影</div>

            <div className="segmented-row segmented-row-3grid">
              {fonts.map((f) => (
                <button
                  key={f.value}
                  className={`seg-btn ${settings.fontStyle === f.value ? 'is-active' : ''}`}
                  onClick={() => onChange({ fontStyle: f.value })}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="tweak-group-title">字体立体与阴影质感</div>
            <div className="segmented-row segmented-row-4">
              {textEffects.map((te) => (
                <button
                  key={te.value}
                  className={`seg-btn ${
                    (settings.lyricTextEffect || 'soft') === te.value ? 'is-active' : ''
                  }`}
                  onClick={() => onChange({ lyricTextEffect: te.value })}
                >
                  {te.label}
                </button>
              ))}
            </div>

            <SliderRow
              label="歌词字号"
              value={settings.fontSize}
              min={28}
              max={68}
              step={1}
              unit="px"
              onChange={(v) => onChange({ fontSize: v })}
            />
            {settings.lyricStageLayout !== 'spatial_plane' && (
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
                  label="单字/整段入场时长"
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
                  label="入场微上浮位移"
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
            <div className="tweak-group-title">歌词舞台模式（快捷键 V 切换）</div>
            <div className="segmented-row segmented-row-2">
              {stageLayouts.map((sl) => (
                <button
                  key={sl.value}
                  className={`seg-btn ${settings.lyricStageLayout === sl.value ? 'is-active' : ''}`}
                  onClick={() => handleSelectStageLayout(sl.value)}
                >
                  {sl.label}
                </button>
              ))}
            </div>

            <div className="tweak-divider" />
            <div className="tweak-group-title">3D 空间背景特效（快捷键 E 切换）</div>
            <div className="segmented-row segmented-row-3grid">
              {spatialEffects.map((ef) => (
                <button
                  key={ef.value}
                  className={`seg-btn ${
                    (settings.showRibbons ? settings.spatialEffect : 'none') === ef.value
                      ? 'is-active'
                      : ''
                  }`}
                  onClick={() =>
                    onChange({
                      spatialEffect: ef.value,
                      showRibbons: ef.value !== 'none',
                    })
                  }
                >
                  {ef.label}
                </button>
              ))}
            </div>

            <div className="tweak-divider" />
            {settings.lyricStageLayout === 'spatial_plane' ? (
              <>
                <div className="tweak-group-title">3D 平面专属运镜（已禁用单句穿梭运镜）</div>
                <div className="segmented-row segmented-row-2">
                  {spatialPlaneMotions.map((pm) => (
                    <button
                      key={pm.value}
                      className={`seg-btn ${
                        (settings.spatialPlaneMotion || 'rhythmic_glide') === pm.value
                          ? 'is-active'
                          : ''
                      }`}
                      onClick={() =>
                        onChange({ spatialPlaneMotion: pm.value, cameraMode: 'static' })
                      }
                    >
                      {pm.label}
                    </button>
                  ))}
                </div>
                <div className="tweak-inline-hint">
                  {(settings.spatialPlaneMotion || 'rhythmic_glide') === 'rhythmic_glide'
                    ? '整个 3D 平面保持微倾姿态，随音乐节拍与律动向左右轻柔横移'
                    : '平面静止居中，仅保留细微鼠标空间视差'}
                </div>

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
                <div className="tweak-group-title">真 3D 运镜与空间纵深</div>
                <div className="segmented-row segmented-row-4">
                  {cameraModes.map((cm) => (
                    <button
                      key={cm.value}
                      className={`seg-btn ${settings.cameraMode === cm.value ? 'is-active' : ''}`}
                      onClick={() => onChange({ cameraMode: cm.value })}
                    >
                      {cm.label}
                    </button>
                  ))}
                </div>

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
                      step={0.1}
                      format={(v) => `${v.toFixed(1)}x`}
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
                  step={0.05}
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
                  step={0.05}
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
                <div className="segmented-row">
                  {waveStyles.map((ws) => (
                    <button
                      key={ws.value}
                      className={`seg-btn ${settings.waveformStyle === ws.value ? 'is-active' : ''}`}
                      onClick={() => onChange({ waveformStyle: ws.value })}
                    >
                      {ws.label}
                    </button>
                  ))}
                </div>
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
                  label="波形跨度宽度"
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
            <div className="tweak-group-title">空间氛围（含专辑封面流光）</div>
            <div className="theme-grid">
              {themes.map((t) => (
                <button
                  key={t.value}
                  className={`theme-card ${settings.theme === t.value ? 'is-active' : ''}`}
                  onClick={() => onChange({ theme: t.value })}
                >
                  <span className="theme-swatch" style={{ background: t.swatch }} />
                  <span>{t.label}</span>
                </button>
              ))}
            </div>

            <SliderRow
              label="节奏光团脉冲强度"
              value={settings.beatBloomIntensity}
              min={0}
              max={1.8}
              step={0.05}
              format={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => onChange({ beatBloomIntensity: v })}
            />
            <SliderRow
              label="氛围浓度与专辑浸润"
              value={settings.breathIntensity}
              min={0}
              max={1.4}
              step={0.05}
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
              <div className="shortcut-title">快捷键</div>
              <div className="shortcut-grid">
                <span>Space</span><span>播放 / 暂停</span>
                <span>E</span><span>切换 3D 空间特效</span>
                <span>C</span><span>触发 / 收起封面灵动岛</span>
                <span>T</span><span>打开 / 关闭微调工坊</span>
                <span>L</span><span>打开 / 关闭音乐中心</span>
                <span>← / →</span><span>快退 / 快进 5 秒</span>
              </div>
            </div>

            <button className="action-btn-ghost full-width-btn" onClick={onOpenUpdate}>
              <Sparkles size={12.5} />
              <span>离线更新包与更新日志</span>
            </button>
          </div>
        )}
      </div>
    </aside>
  );
};
