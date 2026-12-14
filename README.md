# Lume

基于 Tauri v2、React 19 和 Rust 的 3D 空间歌词音乐播放器。Windows 版已发布，[macOS 版正在测试](docs/macos.md)。

## 核心特性

- **歌词舞台**支持电影单句和 3D 平面。英文按单词出场，优先使用平台逐字时间。没有逐字时间的歌曲可选用[本地 TIFA Q4 补全歌词卡点](docs/local-lyric-alignment.md)。
- **高潮演出**可通过底栏 H 开关控制。进度条标记歌曲高潮区间，九种空间特效与运镜随音乐变化。点击 ~ 可开启 4 秒平滑切歌。
- **三平台直连**，桌面端使用 Rust 实现。
  - **QQ 音乐**支持扫码登录、歌单、搜索和 QRC 逐字歌词。
  - **网易云音乐**：手机扫码登录，支持云歌单、我喜欢的音乐、8 模式私人漫游、每日推荐、雷达相似歌曲、YRC 逐字歌词与无损 FLAC / Hi-Res。
  - **酷狗音乐（主版）**：手机扫码登录，支持云歌单、我喜欢、猜你喜欢私人 FM、每日推荐、新歌速递、全曲库搜索与 KRC 毫秒级逐字歌词原生解码。
- **Windows 自动更新**启动时核对 [Releases](https://github.com/Trip1eY/Lume/releases/latest) 版本号，可自动下载并校验更新包，也支持拖入本地 `.zip` 升级。
- **本地音乐支持**：支持拖入本地音频（MP3/FLAC/WAV/M4A 等）、`.lrc` 歌词与封面，支持列表循环 / 单曲循环 / 随机播放。

## Windows 安装与更新

- **首次安装**可运行 v0.5.0 的 Windows 安装程序，启动后即可更新到最新版。[下载 Windows 安装程序](https://github.com/Trip1eY/Lume/releases/download/v0.5.0/Lume_0.5.0_x64-setup.exe)
- **自动更新**：`v0.4.0` 及以上版本启动时会自动检测 GitHub Releases 并自动下载更新。
- **离线更新**：也可从 Releases 下载 `Lume-vX.Y.Z-update.zip`，直接拖进正在运行的 Lume 窗口一键升级。

> 所有账号登录态仅保存在本机用户目录（`~/.lume-player/`），升级与重装不会丢失登录状态与微调参数。

## 本地开发与发版

```powershell
# 1. 开发模式
npm install
npm run tauri dev

# 运行测试。前端测试需要支持 --experimental-strip-types 的 Node.js 22.14 或更新版本。
npm test
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib

# 2. 构建 Windows 更新包（更新说明取自 docs/releases/v<版本号>.md）
npm run tauri -- build --no-bundle --ci
pwsh -File scripts/pack-update-zip.ps1

# 3. 推送该版本的提交和标签后，发布更新包
pwsh -File scripts/publish-release.ps1 -UpdateOnly
```
