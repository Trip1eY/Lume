# Lume

极简、轻量、电影级 3D 空间歌词桌面音乐播放器（Windows · Tauri v2 + React 19 + Rust，单文件不足 7 MB）。

## 核心特性

- **电影级 3D 逐字歌词舞台**：120fps 逐字卡点 / 逐字流光 / 整段弹出模式，5 套入场/退场过渡动画，以及按歌曲**拉长音 / 叠词**精准卡点触发的背景飘影回声。
- **真 3D 空间视觉与运镜**：内置 6 款实时空间特效（3D 立体点阵、水墨丝带、深空星域、空间声环、极光波纹、悬浮棱镜）、专辑封面实时提取流光氛围、**空间穿梭** Z 轴纵深运镜与 8 风格防重复随机运镜。
- **双平台原生直连（纯 Rust，零 Node 依赖）**：
  - **网易云音乐**：手机扫码登录，支持云歌单、我喜欢的音乐、8 模式私人漫游、每日推荐、雷达相似歌曲、YRC 逐字歌词与无损 FLAC / Hi-Res。
  - **酷狗音乐（主版）**：手机扫码登录，支持云歌单、我喜欢、猜你喜欢私人 FM、每日推荐、新歌速递、全曲库搜索与 KRC 毫秒级逐字歌词原生解码。
- **GitHub Releases 自动检查更新**：每次启动自动核对 [Releases](https://github.com/Trip1eY/Lume/releases/latest) 版本号，版本落后时自动下载 `.zip` 更新包校验并无感热替换重启，同时保留本地拖入 `.zip` 离线升级通道。
- **本地音乐支持**：支持拖入本地音频（MP3/FLAC/WAV/M4A 等）、`.lrc` 歌词与封面，支持列表循环 / 单曲循环 / 随机播放。

## 安装与更新

- **首次安装**：前往 [Releases](https://github.com/Trip1eY/Lume/releases/latest) 下载 `Lume_x.x.x_x64-setup.exe` 双击安装即可（无需管理员权限）。
- **自动更新**：`v0.4.0` 及以上版本启动时会自动检测 GitHub Releases 并自动下载更新。
- **离线更新**：也可从 Releases 下载 `Lume-vX.Y.Z-update.zip`，直接拖进正在运行的 Lume 窗口一键升级。

> 所有账号登录态仅保存在本机用户目录（`~/.lume-player/`），升级与重装不会丢失登录状态与微调参数。

## 本地开发与发版

```powershell
# 1. 开发模式
npm install
npm run tauri dev

# 2. 构建正式版 + 生成更新包 + 发布 GitHub Release
npm run build
cargo build --release --offline --features custom-protocol --manifest-path src-tauri/Cargo.toml
npx tauri bundle --bundles nsis
powershell -ExecutionPolicy Bypass -File scripts/pack-update-zip.ps1 -Version "0.4.0"
powershell -ExecutionPolicy Bypass -File scripts/publish-release.ps1 -Version "0.4.0"
```
