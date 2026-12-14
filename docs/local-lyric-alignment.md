# 可选歌词卡点补全

在 **微调工坊 → 本地 AI → 歌词卡点补全** 点击下载并确认。支持暂停、续传、取消、卸载和离线 ZIP 导入。默认不下载，应用与更新包均不含模型、推理引擎或词典。

| 平台 | 下载量 | 安装大小 | 本地推理 |
| --- | --- | --- | --- |
| Windows x64 | 47.9 MB | 87.9 MB | Vulkan，失败时尝试 CPU |
| Apple 芯片 Mac，macOS 14 及以上 | 32.8 MB | 34.4 MB | CPU |

Intel Mac 或较早版本的 macOS 仍可正常播放并使用平台提供的逐字歌词。

## 模型与离线安装

Windows 版引擎启动时需要系统提供 Vulkan 加载器，使用 CPU 推理也需要该组件。若提示缺失，请先安装或更新显卡驱动。

Mac 版上游引擎使用临时签名，未附带 Metal 着色器，本版只使用 CPU。每次推理前都会调用系统 `codesign` 检查引擎及其动态库。若系统拒绝加载，播放器保留原歌词。请保留系统安全设置。

使用 [openvpi TIFA 1.0 ST](https://github.com/openvpi/TIFA/releases/tag/v1.0.0) 的 Q4 权重（CC BY-NC-SA 4.0，仅限非商业用途）和 [tifa.cpp 0.2.0](https://github.com/KakaruHayate/tifa.cpp/releases/tag/v0.2.0)（MPL-2.0）。运行无需 Python。版本、来源、字节数和 SHA-256 见 [Windows 清单](../src-tauri/src/lyric_ai/manifest.json)及 [Mac 清单](../src-tauri/src/lyric_ai/manifest-macos-arm64.json)。

离线安装时将以下三个文件原样放入同一个 ZIP 的根目录，无需解压第一项。在本地 AI 面板选择导入 ZIP，或将 ZIP 拖入面板。

- 按系统选择 [tifa-cli-windows-x64-q4.tar.gz](https://github.com/KakaruHayate/tifa.cpp/releases/download/v0.2.0/tifa-cli-windows-x64-q4.tar.gz) 或 [tifa-cli-macos-arm64-q4.tar.gz](https://github.com/KakaruHayate/tifa.cpp/releases/download/v0.2.0/tifa-cli-macos-arm64-q4.tar.gz)
- [ds-zh-pinyin-lite.txt](https://raw.githubusercontent.com/openvpi/TIFA/v1.0.0/dictionaries/ds-zh-pinyin-lite.txt)
- [ds_cmudict-07b.txt](https://raw.githubusercontent.com/openvpi/TIFA/v1.0.0/dictionaries/ds_cmudict-07b.txt)

安装过程只提取清单内的文件，并校验每一项。启动推理前重新核对所有已安装文件。请勿混用旧版 MMS_FA 文件或 Lume 更新包。旧开发版的模型和缓存不会自动删除或复用。

## 使用与隐私

- 仅处理 45 秒至 12 分钟、非试听且完整的歌曲，需有可用的中英文逐行歌词。任一行已有逐字时间就跳过整首。分析期间沿用原歌词，成功后切换。关闭开关立即恢复原歌词，切歌或关闭补全会取消任务。
- 按原行时间切分音频，按汉字或英文单词对齐。每行至少需要两个可用单元。置信度低于 0.5、首字或首词比行首晚超过 200 毫秒、音素不匹配等情况都会保留该行原节奏。电影单句的未补全行仍按原显示规则处理。
- 未命中缓存时，在线歌曲会额外读取标准音质。音频在本机解码和分析，推理引擎设置为两个工作线程，完成后退出。Windows 首次运行可能需要额外的显卡初始化时间。
- 模型存放在 `~/.lume-player/models/` 下，Windows 使用 `lyric-tifa-q4-v1/`，Mac 使用 `lyric-tifa-q4-v1-macos-arm64/`。分析期间会在其中创建随机临时目录，存放分行 WAV、音素与时间结果，正常完成、取消或返回错误时清理。若系统异常断电可能留有 `.align-*` 临时目录。
- `~/.lume-player/analysis-cache/lyrics/` 仅缓存文字长度、起止时间。文件名由模型版本、歌曲标识、时长、歌词和行时间共同散列生成。卸载模型保留时间缓存。

## 网页开发版

在仓库根目录执行下列命令。修改 Rust 代码后需先停止使用该助手的开发服务器，再重新编译。

```powershell
cargo build --locked --manifest-path src-tauri/Cargo.toml --example lyric_ai_dev
npm run dev -- --host 127.0.0.1
```

Vite 仅在开发时提供本机同源接口，复用桌面端 Rust 实现。Mac 需使用原生 arm64 版 Node.js 和 Rust。默认模型与缓存位于系统临时目录的 `lume-lyric-ai-dev` 文件夹，可在启动 Vite 前设置 `LUME_LYRIC_AI_DEV_ROOT` 指定独立测试目录。网页端不能传递本地文件路径。
