# Lume for macOS 测试版

本分支的目标系统为 macOS 13 或更高版本。点开苹果菜单的「关于本机」，按芯片选择安装包。

| 设备 | 选择的 DMG |
| --- | --- |
| Apple 芯片（M 系列） | `Lume_*_macOS_arm64.dmg` |
| Intel 处理器 | `Lume_*_macOS_x86_64.dmg` |

测试构建保存在 [GitHub Actions](https://github.com/Trip1eY/Lume/actions/workflows/macos-test.yml) 的对应运行记录中，保留 1 天。下载并解压后，可在文件所在目录运行 `shasum -a 256 -c *.dmg.sha256` 校验。测试版仅作临时签名，未使用 Developer ID 签名或 Apple 公证，系统可能拦截首次打开。正式分发前需完成签名、公证和下载后安装验证。

## 使用

打开 DMG，将 Lume 拖入「应用程序」。更新时先退出 Lume，再用同架构的新版替换。Mac 版不运行 Windows 自动更新程序。账户与分析缓存保存在当前用户的 `~/.lume-player/` 下。

- 用 ⌘O 选择本地音频，⇧⌘O 选择文件夹，也可以拖入音乐、歌词或封面。
- 优先使用平台提供的逐字歌词。可选的本地歌词补全需要 Apple 芯片和 macOS 14 或更高版本。在 Intel Mac 和 macOS 13 上保留原有歌词。
- 音频播放取决于系统 WebKit 的格式支持。离线高潮分析使用 AudioToolbox，无法解码的曲目仍可使用平台提供的高潮标记。

## 从源码运行

在 Mac 上安装 Xcode 命令行工具、Rust stable 和 Node.js 22.14 以上版本。以下命令在仓库根目录执行。

```sh
npm ci
npm run tauri dev
```

退出开发版后，可在当前 Mac 上构建对应架构的测试包。

```sh
npm test
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib
APPLE_SIGNING_IDENTITY=- npm run tauri -- build --ci --bundles app,dmg -- --locked
bash scripts/check-macos-dmg.sh "$(uname -m)"
```

最后一步验证磁盘映像、应用签名和架构，启动从 DMG 复制出的应用，检查进程能否持续运行 10 秒。通过后 DMG 和校验文件位于 `release/macos/`。

CI 还会在独立的测试进程里用同一套 Tauri 窗口、命令和前端资源启动播放器，模拟拖入带有中文、空格和特殊字符路径的 WAV。测试检查 WebKit 是否挂载界面、能否读取时长，以及播放进度能否走到 1.5 秒。测试入口和生成的音频均不进入安装包。

## 真机验收

- 检查开场、红黄绿窗口按钮、拖动、全屏、置顶、中文输入和 ⌘Q。
- 导入含中文、空格和特殊字符路径的 MP3、FLAC 和 M4A。播放、暂停、拖动进度、手动切换并听完一次 4 秒自动过渡。
- 在已获授权的账号上检查三平台扫码、在线音频、封面和逐字歌词。播放时切换音质，暂停时切换音质并确认保持暂停。
- 检查 H 高潮区间与九种背景效果。支持本地歌词补全的机器再测试模型安装、取消、分析、缓存命中和卸载。
