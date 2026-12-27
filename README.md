# MeetScribe

[![Windows CI](https://github.com/adekang/meetscribe/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/adekang/meetscribe/actions/workflows/ci.yml) · [GPL-3.0-only](LICENSE)

MeetScribe 是一款面向 Windows 的开源会议记录工具。它通过 WASAPI 采集扬声器和麦克风声音，适用于腾讯会议、飞书、Zoom、Teams 等客户端，无需安装虚拟声卡。你可以边开会边看悬浮字幕，会后点击逐字稿回听原声，再整理纪要和待办。

[下载最新 Windows x64 版本](https://github.com/adekang/meetscribe/releases/latest) · [历史版本](https://github.com/adekang/meetscribe/releases) · [开发与发布](DEVELOPMENT.md)

## 安装与更新

在最新版的 **Assets** 中下载以 `x64-setup.exe` 结尾的安装包，也可选择 `.msi`。从 1.4 或更早版本升级时，请先从系统托盘退出旧版，再运行安装程序。原有配置和会议记录会保留。

从 1.5 开始，可在「设置 → 软件更新」中查看发布说明并下载新版。默认在主窗口启动后空闲时自动检查，每 24 小时最多一次，可在设置中关闭。下载和安装都需要确认。应用会核验更新包签名和版本，录音、暂停、转写或 AI 任务进行中会暂缓安装。免安装版更新时也会运行安装程序。

## 快速上手

首次体验可直接点「模拟演示」，无需配置云服务。实际录音前，请先征得参会者同意。

1. 在「设置 → 阿里云通义听悟」填写 AccessKey ID、AccessKey Secret 和 AppKey，测试连接。需要生成纪要或追问时，再到「AI 大模型」配置 OpenAI 兼容接口的地址、模型名和 API Key。
2. 在「设置 → 音频设备」中选择与会议软件一致的播放设备和麦克风。建议开启「同步保存本地 WAV 录音」，便于回听和断网补转。
3. 选择下表中的采集模式，点击「开始实时记录」。在历史会议中点击「录制新会议」会另建记录，保留原有音频。
4. 录制中可暂停、继续或标记重点。暂停期间计时冻结，新声音不会保存或上传。点击「停止」保存会议。

| 采集模式 | 适用场景 |
| --- | --- |
| 双路分离 | 系统音和麦克风分别转写，自己的发言标为「我」 |
| 单路混音 | 两路声音在本地混合后通过一路任务转写 |
| 仅系统音 | 只记录播放设备的声音，不采集麦克风 |

默认关闭主窗口后录音仍会继续。单击托盘图标或再次启动程序即可恢复窗口。要结束程序，在托盘菜单选择「退出 MeetScribe」。

## 回听与整理

- **回听与补转**　点击逐字稿正文或时间戳定位原声，支持前后跳转 10 秒和 0.5–2 倍速播放。开启本地备份后，断网期间会继续录音并自动尝试重连。停止后点「补转缺失片段」即可处理遗漏时段。
- **导入音视频**　点击「导入」或将一个文件拖进主窗口。支持 WAV、MP3、含 AAC 音轨的 M4A 和 MP4 等格式，具体取决于编码。应用在本地提取 16 kHz 单声道 WAV 副本并保留原件，点击「用听悟转写」后才上传音频。文件转写复用实时接口，耗时约等于待处理音频的时长。
- **跨会议搜索**　左侧可检索会议标题、项目、说话人、逐字稿、纪要、重点及待办。带时间的结果可直接跳转到对应发言。点击「添加项目」设置分类，清空项目名可移出项目。
- **纪要与待办**　右侧可生成纪要、追问细节，手动添加或自动提取待办。左侧「全部待办」可跨会议查看负责人、截止日期和完成状态。导出 Markdown 可保留项目、待办、重点、待补转时段、最新纪要与逐字稿。

## 桌面操作

「设置 → 外观与常规」可切换浅色、深色或跟随系统。登录时静默启动、会议客户端检测、AI 自动命名和全局快捷键默认关闭。检测依据是会议客户端进程，发现客户端后会询问是否录音，需确认才开始。

| 全局快捷键 | 操作 |
| --- | --- |
| `Ctrl + Alt + R` | 新建录音或停止并保存 |
| `Ctrl + Alt + S` | 暂停或继续 |
| `Ctrl + Alt + M` | 标记重点 |
| `Ctrl + Alt + C` | 开关悬浮字幕 |

快捷键冲突时可在组合中加上 `Shift`。主窗口还支持 `Ctrl + K` 搜索本场逐字稿、`Ctrl + ,` 开关设置、`Alt + C` 切换字幕。字幕窗口聚焦后按 `Esc` 关闭。

## 数据与隐私

- 系统音采集范围是选定播放设备，可能包含其他程序的声音。实时转写和补转会向通义听悟发送音频，生成纪要、追问、AI 命名及提取待办会向所配置的大模型发送相关文本。云服务可能按量计费。
- 默认数据目录为 `%APPDATA%\com.meetscribe.app`。会议、回收站和录音分别位于 `meetings`、`trash`、`recordings`。可在音频设置中指定其他录音目录，旧录音仍按原路径读取。
- **配置文件 `settings.json` 包含明文密钥。** 请勿将配置、会议文件或录音提交到仓库或附在公开问题中。检查更新仅从 GitHub Releases 获取版本信息，不发送会议内容和服务密钥。
- 删除会议会先移入回收站。永久删除会一并清除应用管理的录音副本，保留导入的源文件。若更换过自定义目录，清除旧录音前可能需要临时切回原目录。

## 从源码运行

项目使用 Tauri 2、Rust、React、TypeScript 和 Tailwind CSS 4。在 Windows x64 上准备 Git、Node.js 24、pnpm 11、Rust 1.90 或更高版本的 MSVC 工具链、Visual Studio C++ 桌面开发工具、Windows SDK 和 WebView2 Runtime。

```powershell
git clone https://github.com/adekang/meetscribe.git
Set-Location meetscribe
pnpm install --frozen-lockfile
pnpm tauri:dev
```

本地开发和常规测试无需发布签名私钥。退出开发版后，可在项目根目录运行以下检查。

```powershell
pnpm typecheck
pnpm build
node --test scripts/github-release.test.mjs
cargo test --locked --manifest-path src-tauri/Cargo.toml
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
```

媒体格式测试、隔离桌面测试和 GitHub Actions 发布流程见[开发与发布说明](DEVELOPMENT.md)。请勿将签名私钥提交到仓库。

## 许可证

MeetScribe 根据 [GNU 通用公共许可证第 3 版](LICENSE)（GPL-3.0-only）发布。第三方库和外部云服务适用各自的许可证或服务条款。
