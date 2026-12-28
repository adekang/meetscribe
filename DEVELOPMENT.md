# MeetScribe 本地开发与发布

## 开发与测试

```powershell
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test:tasks
pnpm build
cargo test --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
pnpm tauri:dev
```

运行完整媒体测试需要 FFmpeg 生成合成测试音轨。程序本身不依赖 FFmpeg。

```powershell
$env:FFMPEG = uv run --no-project --with imageio-ffmpeg python -c "import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())"
cargo test --manifest-path src-tauri/Cargo.toml -- --include-ignored --skip validate_staged_installers
```

桌面端测试使用独立标识 `com.meetscribe.qa140` 和合成数据，依赖 Python Playwright、psutil 与系统 WebView2。关闭运行中的测试版后执行。测试会重置专用 QA 配置和测试会议。不要将个人数据放入该目录。

```powershell
pnpm build
$env:TAURI_CONFIG = '{"identifier":"com.meetscribe.qa140","productName":"MeetScribe QA"}'
try { cargo build --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol }
finally { Remove-Item Env:TAURI_CONFIG }
python tests/desktop_smoke.py
python tests/tray_smoke.py
python tests/tray_smoke.py --demo
```

隔离测试完成后，请确认当前终端没有设置 `TAURI_CONFIG`。

## 待办与兼容性

会议待办继续使用原有会议 JSON。列表接口在读取会议索引时同时返回待办，打开待办中心不再扫描第二次。独立任务存储在同一数据目录下的 `personal-todos.json`，由 Rust 在进程内加锁并通过临时文件替换写入，读取失败时拒绝覆盖。旧记录的优先级默认是 `none`，未设置完成时间时不推测时间。

`pnpm test:tasks` 覆盖时间边界、排序、组合筛选和来源。桌面测试还会验证在没有会议时创建个人待办、会议移入回收站与恢复、跨页跳转、编辑和取消。所有桌面测试只使用隔离 QA 配置及模拟数据。

### 1.7 规划与复盘

[周期引擎](src-tauri/src/planner.rs) 同时供个人和会议任务调用，处理本地自然日、短月、闰年、去重以及撤销。一次保存会将本期和下一期写进同一文件。前端通过同一引擎获取下期预览与可见日历日期，预览不落盘。复盘笔记按本地日期和周期分开，独立存入 `task-reviews.json`，读取失败不会覆盖原文件。

[日期与复盘测试](tests/tasks.test.mjs) 覆盖周一边界、4–6 行月历、当地午夜、逾期口径和清单导出。[桌面验收](tests/planner_smoke.py) 由 `tests/desktop_smoke.py` 在专用测试配置中调用，验证清单编辑、循环和撤销、日历选日、日周切换、重载及报告复制，不需要实际会议。

### 1.8 排期、提醒与回收

- 旧数据通过 Serde 默认值读取，不需要批量迁移。任务的 `plannedDate` 和 `dueDate` 均为本地自然日。快捷改期默认改计划，重复仍以截止日为基准。日历预览和真实下一期均按相同的天数偏移计算。
- `deletedAt` 标记单条回收，文件和来源不变。恢复与永久删除使用单独命令，后端拒绝直接清除未回收任务或通过普通保存覆盖回收记录。
- [提醒服务](src-tauri/src/reminders.rs) 启动时构建按来源分组的下次提醒索引。保存、删除及恢复后只重新读取对应文件。触发时在写锁内复查状态，将毫秒时间戳 `remindedAt` 写回原任务。延后只更新 `snoozedUntil`，保留重复任务的基准 `reminderAt`。没有常驻的提醒 WebView。
- [排期验收](tests/schedule_smoke.py) 由桌面测试调用，覆盖两种日历、改期、恢复与永久删除、提醒隐私和合并。运行 `python tests/tray_smoke.py --demo` 可验证录音暂缓、无主窗口提醒和从卡片唤起待办中心。

## 界面样式

前端使用 Tailwind CSS 4 和官方 Vite 插件。入口是 [index.css](src/styles/index.css)，只扫描应用源码。主题色和暗色变体在 [theme.css](src/styles/theme.css) 维护，按钮、输入框等公共控件在 [controls.css](src/styles/controls.css) 使用组件层定义。布局、状态和容器查询在组件中使用完整的工具类名，运行时尺寸和说话人颜色由 React 传入。调整样式时请同时检查浅色、深色、跟随系统、1000 × 660 窗口和字幕窗口。

## GitHub Actions 持续集成

向 `master` 推送或提交合并请求时，[Windows CI](https://github.com/adekang/meetscribe/actions/workflows/ci.yml) 会在 Windows 上检查版本、锁文件、TypeScript、前端生产构建、发布脚本、Rust 格式、Clippy 和测试。音视频测试使用合成音轨，普通 CI 不需要任何密钥。

## 发布正式版

1. 在 `package.json`、`src-tauri/Cargo.toml` 和 `src-tauri/tauri.conf.json` 中填入相同且高于当前正式版的三段式版本号。运行一次 `cargo check --manifest-path src-tauri/Cargo.toml` 更新 Cargo.lock，新增 `release-notes/<版本号>.md`。变更需合并到 `master`。
2. 确认工作区干净，当前提交与远程 `master` 一致，CI 通过。需要演练时，从 [Windows release](https://github.com/adekang/meetscribe/actions/workflows/release.yml) 的 Run workflow 选择 `master`。演练会编译安装程序，用一次性密钥签名并执行 Tauri 验签测试，不使用正式密钥，不上传或发布文件。
3. 从仓库根目录运行以下 PowerShell 命令。**推送版本标签会触发公开发布**。

```powershell
git fetch origin master --tags
if ($LASTEXITCODE -ne 0) { throw "同步失败" }
if ((git status --porcelain) -or ((git rev-parse HEAD) -ne (git rev-parse origin/master))) { throw "请先同步 master 并提交全部改动" }
node .github/check-version.mjs
if ($LASTEXITCODE -ne 0) { throw "版本或更新说明不一致" }
$version = (Get-Content -Raw src-tauri/tauri.conf.json | ConvertFrom-Json).version
git tag -a "v$version" -m "MeetScribe $version"
if ($LASTEXITCODE -ne 0) { throw "请检查标签是否已存在" }
git push origin "refs/tags/v$version"
```

工作流会核验仓库、版本、标签指向和最新正式版，再运行 CI、构建 Windows x64 NSIS 和 MSI 安装包、签名并生成 `latest.json`。只有发布任务具有仓库写权限。先上传草稿，核对五个附件的 SHA-256 摘要，全部通过后才将其设为最新正式版。流程拒绝覆盖相同或更高版本。若发布时网络中断，优先重跑失败的发布任务，复用该次已验签的制品。重新构建可能改变文件摘要，脚本会拒绝混用不同构建的文件。

正式版从 GitHub `release` 环境读取 `TAURI_SIGNING_PRIVATE_KEY`，仅对匹配 `v*.*.*` 的标签开放，只有签名步骤接收密钥。默认密钥无额外口令。保留离线加密备份，切勿提交到仓库、日志或 Actions 制品。已安装客户端依赖同一公钥。Tauri 更新签名和 Windows Authenticode 证书用途不同。

稳定更新地址为 https://github.com/adekang/meetscribe/releases/latest/download/latest.json 。分叉项目发布前需要使用自己的密钥和更新仓库，修改应用标识、工作流和发布脚本内的仓库限制、更新配置及对应测试。

## 本地打包

无需密钥的本机安装测试可运行 `pnpm exec tauri build --ci --config .github/unsigned.json -- --locked`。正式签名的本机构建使用 `pnpm tauri:build`，默认从 `%USERPROFILE%\.tauri\meetscribe\updater.key` 查找密钥和同名的 `.pub` 文件。此命令只生成本地制品，不上传。发布材料检查可用以下命令。

```powershell
node --test scripts/github-release.test.mjs
python -m unittest discover -s scripts -p "test_*.py"
python scripts/publish_github.py --verify-only
cargo test --locked --manifest-path src-tauri/Cargo.toml --test signed_release validate_staged_installers -- --ignored
```

## 在线更新回归

运行普通桌面测试建立隔离配置后，可额外构建一个版本号为 1.7.0 的测试客户端，与 1.8.0 的测试客户端分别检查线上版本。测试客户端禁用最终安装，只验证在线读取、下载与验签、安装确认和录音中拦截。此处只在隔离测试中覆盖旧版版本号。后续可通过环境变量 MEETSCRIBE_PREVIOUS_VERSION 指定其他旧版。

```powershell
$env:TAURI_CONFIG = '{"identifier":"com.meetscribe.qa140","productName":"MeetScribe QA","version":"1.7.0"}'
try {
  cargo build --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol
  Copy-Item -LiteralPath src-tauri/target/debug/meetscribe.exe -Destination src-tauri/target/qa/update-from-1.7.0.exe
  $env:TAURI_CONFIG = '{"identifier":"com.meetscribe.qa140","productName":"MeetScribe QA"}'
  cargo build --manifest-path src-tauri/Cargo.toml --features tauri/custom-protocol
} finally { Remove-Item Env:TAURI_CONFIG }
python tests/update_smoke.py
```
