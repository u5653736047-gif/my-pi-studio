# AGENTS.md

## 项目方向

- 仓库名是 `my-pi-studio`。
- 应用名是 `Pi Studio`。
- Pi Studio 是一个桌面端 Pi Coding Agent。
- Pi Studio 面向所有开发者。
- 第一版只支持 Windows。
- 第一版使用 MyGo 作为桌面应用框架。
- 第一版使用 MyGo Web 页面。
- MyGo 的后端代码使用 Go。
- 第一版使用 `@earendil-works/pi-coding-agent` 的 SDK。
- 正式项目使用 Pi SDK 1.6.1。
- Pi SDK 版本和 Pi CLI 版本保持一致。
- Go 后端使用 JSONL over stdio 控制 SDK 宿主进程。
- Go 后端启动一个长寿命的 SDK 宿主进程。这个进程在内存中托管全部 Pi 会话。
- RPC 不是第一版的主要集成方式。

## 第一版目标

- 清楚展示 Pi 的运行过程。
- 支持多个会话同时运行。
- 简化安装和配置。
- 用户可以创建、继续、重命名、复制和分叉会话。
- 用户可以停止正在运行的会话。

## 当前实现

- `apps/pi-studio` 是第一版应用框架。
- `apps/pi-studio/main.go` 创建 MyGo 窗口并绑定 Go 服务。
- `apps/pi-studio/internal/studio` 管理会话和 SDK 宿主进程。
- `apps/pi-studio/sdk-host/src/host.ts` 运行 Pi SDK。
- `apps/pi-studio/frontend` 是 Web 前端。
- `apps/pi-studio/frontend/src/main.ts` 是前端入口。
- `apps/pi-studio/frontend/src/app.ts` 连接状态、服务和组件。
- `apps/pi-studio/frontend/src/api` 保存 Go 服务适配代码。
- `apps/pi-studio/frontend/src/models` 保存前端数据类型。
- `apps/pi-studio/frontend/src/state` 保存不依赖 DOM 的状态逻辑。
- `apps/pi-studio/frontend/src/components` 按组件保存代码和样式。
- `apps/pi-studio/internal/studio/attachments.go` 保存粘贴图片的落盘与校验。
- `apps/pi-studio/internal/studio/local_pages.go` 保存本地 HTML 的回环服务和令牌。
- `apps/pi-studio/frontend/src/state/prompt-images.ts` 保存粘贴图片的纯逻辑。
- `apps/pi-studio/frontend/src/lib/paste-image.ts` 保存粘贴图片的缩放与编码。
- `apps/pi-studio/frontend/src/generated/mygo.ts` 是生成文件。
- 不要手工修改 `apps/pi-studio/frontend/src/generated/mygo.ts`。
- `apps/pi-studio/frontend/src/components/conversation-view` 保存会话内容区域。
- `apps/pi-studio/frontend/src/components/navigation-rail` 保存常驻图标导航栏。
- `apps/pi-studio/frontend/src/components/session-list` 保存可折叠会话面板。
- `apps/pi-studio/frontend/src/components/settings-dialog` 保存设置对话框。
- `apps/pi-studio/frontend/src/components/model-selector` 保存一层浮层的模型选择器。
- `apps/pi-studio/frontend/src/components/workspace-selector` 保存工作区选择器。
- `apps/pi-studio/frontend/src/components/context-indicator` 保存上下文占用圆环和浮层。
- `apps/pi-studio/frontend/src/components/right-sidebar` 保存右侧栏外壳。
- `apps/pi-studio/frontend/src/components/right-sidebar-git` 保存右侧栏 Git 面板。
- `apps/pi-studio/frontend/src/components/right-sidebar-files` 保存右侧栏文件面板。
- `apps/pi-studio/frontend/src/components/right-sidebar-browser` 保存右侧栏浏览器面板，包括本地 HTML 页面。
- 当前页面使用常驻图标导航栏、可折叠会话面板、输入区和右侧栏。
- 右侧栏由顶部导航的标签按钮打开。再次点击同一个标签会关闭右侧栏。
- 右侧栏宽度可以拖拽调整，可用宽度不足时自动收起。
- 右侧栏的展开状态和宽度保存在本机。
- 文件面板可以把工作区文件作为附件插入输入区。
- 文件面板用 CodeMirror 6 显示和编辑工作区内的文本文件。
- 文件面板的保存把内容写回原文件，不留副本。
- Agent 运行期间文件面板锁定写入，Agent 停止后自动放开。
- 文件信息栏的锁按钮可以手动加锁。Agent 停止不会解开手动锁。
- 二进制、被截断和工作区外的文件只能查看，不能编辑。
- 有未保存修改时，关闭标签页、重新读取和切换工作区会先询问。
- 保存时比对文件大小和修改时间。冲突时不写入，并让用户选择重新载入或覆盖。
- 文件面板可以把选中的内容作为引用添加到输入区。
- 引用包含路径、行号、选中文本和可选备注，并内联进提示词。
- 单条引用最多 200 行、20 KB。单条消息的引用总量最多 60 KB。
- Markdown 预览模式和被截断的文件不提供引用。
- 引用未保存内容时内联编辑器缓冲区，并标注未保存。
- Git 面板可以把“提交这些变更”写入输入区。
- Go 后端提供 `GitStatus`、`GitDiff`、`GitHistory` 和 `GitCommitFiles` 四个 Git 接口。
- Go 后端提供 `ListWorkspaceFiles`、`ReadWorkspaceFile` 和 `WriteWorkspaceFile` 三个工作区文件接口。
- Go 后端提供 `OpenExternalURL` 和 `ProbeBrowserPage`，用于系统浏览器和内嵌页面。
- Go 后端提供 `ProbeLocalPage`，把工作区 HTML 文件映射成只绑定 `127.0.0.1` 的临时地址。
- 本地 HTML 由浏览器面板渲染，每个工作区一条随机令牌，令牌外的工作区不可读。
- 文件面板的 HTML 文件信息栏提供“在浏览器中打开”。应用不自动打开生成的 HTML。
- 本地页面在 iframe 里运行，保留自己的回环源，去掉弹窗、模态和下载权限。
- 输入区是唯一一层卡片。
- 输入区底栏左侧是圆形的附件按钮，右侧是圆形的发送按钮。
- 输入区聚焦和悬停都不改变描边，也不加光环。
- Agent 运行时发送按钮原地变成停止按钮，只换图标和提示文字。
- 输入区底栏在模型选择器和发送按钮之间显示不带数字的上下文占用圆环。
- 圆环悬停或键盘聚焦时，浮层在圆环上方展开，显示上下文占比、缓存命中率、平均速率和 token 明细。
- SDK 宿主进程使用 Pi 会话统计发布 `session_stats` 事件。前端只使用每个会话的最新统计快照。
- 如果没有会话，页面居中显示会话引导内容和输入区。
- 无会话状态下输入区直接可用。
- 无会话状态下发送消息时，系统目录选择器先打开。
- 用户选择目录后直接创建会话并发送。取消选择器则保留已输入文本。
- 新建会话流程只创建草稿，不创建会话。
- 草稿状态下输入区在页面中心。
- 草稿状态下页面隐藏会话内容区域。
- 草稿状态下输入区的左上外侧显示可点击的目标工作区路径。
- 用户可以点击目标工作区路径打开工作区下拉框。
- 工作区下拉框列出当前草稿工作区和既有工作区。
- 既有工作区按最近使用顺序排列。
- 工作区下拉框提供选择新工作区的入口。
- 切换草稿工作区时输入文本保留。
- 用户发送第一条消息时，前端才创建会话并发送消息。
- 草稿不持久化。选择既有会话或退出应用后草稿消失。
- 如果会话有用户消息，输入区在页面底部。
- 如果会话有用户消息，输入区不再显示目标工作区路径。
- 常驻图标导航栏顶部提供会话面板按钮。
- 会话面板按钮在会话面板折叠时展开面板。
- 应用隐藏系统标题栏。
- 顶部导航左侧提供产品标识和会话面板折叠按钮。
- 顶部导航居中显示会话标题、工作区路径、Agent 预设和状态。
- 顶部导航右侧为系统窗口按钮保留空间。
- 顶部导航的空白区域和文字区域支持拖拽窗口。
- 会话面板在工作区列表上方的操作行提供添加工作区按钮。
- 添加工作区按钮使用系统目录选择器，并用所选目录创建草稿。
- 常驻图标导航栏底部提供设置按钮。
- 设置按钮打开设置对话框。
- 设置对话框左侧导航栏依次是外观、模型配置、终端、Agent 预设、技能与文档、同步、更新。
- 设置对话框的外观页面支持深浅主题切换，并把主题保存到本机。
- 设置对话框的模型配置页面列出支持 API key 登录的 Pi 内置模型适配器。
- 设置对话框显示已配置的模型服务。
- 设置对话框可以配置、重新配置和移除模型服务的 API key。
- API key 配置使用 `ModelRuntime.login` 执行各模型适配器自己的登录流程。
- 登录流程的提问通过 stdio 转发到设置对话框。
- 凭证保存在 `~/.pi-studio/agent/auth.json` 中。
- 全部会话和凭证操作共享同一个 `~/.pi-studio/agent/auth.json`。
- 设置对话框的终端页面配置新会话默认终端和 Bash、PowerShell 程序路径。
- 新会话默认终端只影响使用内置默认工具的新会话。自定义 Agent 预设的工具选择不变。
- 内置默认工具集是 Pi 的默认工具集：`read`、`bash`、`edit`、`write`。
- 选择 PowerShell 时，默认工具集用 `powershell` 替换 `bash`。
- 默认终端设置为“跟随 Pi 默认”时使用 `bash`。
- 终端程序路径留空时使用 Pi 配置或自动检测。
- 终端设置作为 `terminal` 对象保存在 `~/.pi-studio/studio-settings.json` 中。
- 自定义终端路径对之后执行的工具命令生效，包括已经创建的会话。
- 设置对话框的技能与文档页面管理 Skills、AGENTS.md 和工作区资源信任。
- 用户技能从 `~/.pi-studio/agent/skills`、`~/.agents/skills` 和 Pi `settings.json` 的资源路径加载。
- `~/.pi-studio/agent/AGENTS.md` 作为全局上下文，工作区和祖先目录的 `AGENTS.md`、`CLAUDE.md` 作为项目上下文。
- 项目 `.agents/skills` 和 `.pi/skills` 默认不加载，信任工作区后才加载。
- 技能脚本不单独解析，由模型读取 `SKILL.md` 后通过 `bash` 或 `powershell` 执行。
- 技能只有在预设启用 `read` 或 `bash` 时才会进入系统提示。
- 资源设置保存在 `~/.pi-studio/resource-settings.json`，项目信任保存在 `~/.pi-studio/agent/trust.json`。
- 输入区支持 `/skill:<name>` 命令，选择后插入命令文本并由 Pi 会话展开。
- Go 后端通过 `resources_list`、`resources_reload`、`trust_get` 和 `trust_set` 与 SDK 宿主交换资源状态。
- 应用启动时，Go 后端预热一个长寿命的 SDK 宿主进程。
- SDK 宿主进程在内存中托管全部 Pi 会话，进程内只有一个共享的 `ModelRuntime`。
- 凭证操作和会话命令都发给同一个 SDK 宿主进程。
- 创建会话时不会在宿主进程中创建 Pi 会话。
- 用户发送消息时，Go 后端通过 `ensure` 命令按需创建或复用内存中的 Pi 会话。
- 每个 `ensure` 命令都携带当前终端设置。保存 Studio 设置后，Go 后端也会尽力立即同步到运行中的 SDK 宿主进程。
- Agent 回复完成后，Pi 会话留在内存中复用。SDK 宿主进程继续运行。
- SDK 宿主进程崩溃后，进行中的会话标记为错误。下一条消息重启进程并从 Pi 会话文件恢复。
- SDK 宿主进程是控制台程序。
- Go 后端使用 `CREATE_NO_WINDOW` 标志启动宿主进程，避免弹出控制台窗口。
- SDK 宿主进程使用 Pi 默认系统提示，包括文档路径段落。
- 构建宿主进程后，构建脚本把 Pi SDK 的 `README.md`、`docs` 和 `examples` 复制到 `resources/windows-amd64/bin`，使文档路径指向有效文件。
- 当前页面流式显示 Pi 的思考、工具调用和回复内容。
- 连续工具调用会合成为工具组。思考、文本和通知会中断工具组。
- 工具组标题显示工具调用数量。存在失败时额外显示失败数量。
- `write` 和 `edit` 的详情显示文件变更，不显示原始参数。
- 成功工具结果和失败工具内容的默认展开行为保存在本机设置中。
- 思考内容和工具详情在运行完成后折叠。
- 会话页面按用户消息把 assistant 输出分成任务轮次。
- `ConversationStore` 根据用户消息和 `prompt_done` 事件维护轮次状态。
- 一轮任务中，前序 assistant 消息、思考内容、工具调用和中间文本归入“工作过程”折叠栏。
- 轮次运行时工作过程默认展开。轮次成功完成后工作过程自动折叠。
- 折叠后最终 assistant 消息末尾的文本保持可见。错误和停止状态保持可见。
- 自动重试成功时，中间模型错误留在工作过程中，不显示为最终错误。
- 如果最终 assistant 消息是模型错误，轮次显示错误，即使 `prompt_done` 成功。
- 会话面板的新建按钮和 Ctrl+N 使用同一个默认新建流程。
- 默认新建流程优先使用当前会话的工作区。
- 如果没有当前会话，默认新建流程使用最近更新的会话工作区。
- 如果默认新建流程找到工作区，它直接创建草稿。
- 如果没有可用工作区，默认新建流程打开系统目录选择器。
- 直接创建草稿的错误显示在输入区。
- 应用使用 Pi 会话的名称。
- 如果 Pi 会话没有名称，应用使用第一条用户消息。
- 当前页面可以搜索会话。
- 当前页面可以创建会话。
- 当前页面可以显示多个会话。
- 会话面板按工作区目录分组显示会话。
- 工作区组可以展开和折叠。折叠状态保存在本机。
- 工作区组的添加按钮直接在该工作区创建草稿。
- 工作区组默认显示最近 10 个会话。用户可以加载更多会话。
- 输入行首的单个 `/` 会打开 GUI 命令抽屉。
- 命令抽屉提供附件、模型、上下文压缩、停止、新建会话和设置操作。
- 命令抽屉支持继续输入过滤、键盘选择和鼠标选择。
- 选择命令后，应用直接执行对应操作，并移除输入框中的命令文本。
- `/compact` 只在有用户消息且会话状态为 running 或 error 时显示。
- `/stop` 只在会话状态为 busy 时显示。
- 当前页面可以发送消息。
- 输入区左下角提供加号按钮。
- 加号按钮打开附件菜单。附件菜单可以添加文件或文件夹。
- 文件和文件夹都通过系统选择器选择。文件选择器支持多选。
- 选中的附件在输入区上方显示为可删除的附件标记。
- 附件只保存绝对路径。应用不复制文件，附件本身不注入文件内容。
- 图片可以直接粘贴或拖进输入区。输入区按 68×68 缩略图显示，最多 6 张。
- 粘贴的图片先在 `state/prompt-images.ts` 里校验，再由 `lib/paste-image.ts` 缩放编码。
- 发送带图片的消息时，Go 后端把图片写进 `~/.pi-studio/sessions/<会话 ID>/attachments`。
- 图片同时作为 `images` 传给 SDK 的 `session.prompt`，模型不需要先用工具读图。
- 消息文本附带图片绝对路径，模型之后可以重新读取原图。
- 会话消息里的粘贴图片由 `ReadExternalFile` 读回，路径存在 `prompt` 事件的 `images` 字段。
- 用户显式选中的引用片段会连同路径、行号和备注内联进提示词。
- 发送消息时，应用把附件绝对路径和引用片段放在用户消息前。Pi 使用文件工具按需读取路径。
- 当前页面可以停止运行。
- 当前页面直接允许在同一项目创建并行会话，不弹出重复会话确认弹窗。
- 会话输入区在发送按钮旁显示模型选择器。
- 模型选择器是一层浮层，上部是模型服务和模型，下部是折叠的思考强度。
- 浮层默认展开当前模型的模型服务，其他模型服务点一下展开。
- 浮层只显示模型名称，不显示模型 ID。
- 浮层右上角的关闭按钮关闭浮层，选择模型不关闭浮层。
- 思考强度滑块跟手移动，松手吸附到最近一档。每个档位有一条标志线。
- 工作区、Agent 预设和模型下拉框使用抽屉式展开动画。
- 应用把模型选择保存为本机默认值，并把该默认值传给新会话。
- 用户修改模型选择时，应用同时修改当前活动会话的模型。
- 如果用户没有选择模型，Pi 会话使用 faux provider。
- 如果用户选择模型，Pi 会话使用真实的模型服务。
- 会话第一次在宿主进程中创建时使用 `SessionManager.create` 创建 Pi 会话文件。
- 宿主进程重启后，第一条消息使用 `SessionManager.open` 打开既有 Pi 会话文件。
- 进程没有重启时，后续消息直接复用内存中的 Pi 会话。
- Go 后端把会话信息写入用户数据目录中的 `sessions/<会话 ID>/session.json`。
- Go 后端把运行事件写入用户数据目录中的 `sessions/<会话 ID>/events.jsonl`。
- 应用启动时恢复已经保存的会话和事件。
- 应用重启后仍然可以显示 Agent 的工作流程。
- 恢复时 Go 后端扫描 `sessions/<会话 ID>/agent/sessions` 重建 Pi 会话文件路径。
- 恢复时跳过没有用户消息且没有 Pi 会话文件的会话。
- 恢复后的会话可以继续发送消息。
- 如果应用异常退出中断了运行，恢复后的会话显示错误状态。
- 错误状态的会话可以继续发送消息。发送新消息时会话从错误状态恢复。
- 应用可以重命名、分叉和删除会话。
- 应用还不能复制会话。
- Pi Studio 的用户数据目录是 `~/.pi-studio`。
- Pi 兼容配置保存在 `~/.pi-studio/agent`。
- Pi Studio 会话保存在 `~/.pi-studio/sessions`。
- Pi Studio 产品设置保存在 `~/.pi-studio/studio-settings.json`。
- 技能与文档开关保存在 `~/.pi-studio/resource-settings.json`。
- 设置对话框的同步页面可以手动从 Pi 导入配置，也可以把配置同步到 Pi。
- 同步只复制和合并，不移动、不删除、不持续监听。
- 设置对话框的更新页面显示当前版本、可用版本和上次检查时间。
- 更新页面可以检查更新、开关自动检查、自动下载并安装和接收测试版。
- 应用启动 10 秒后在后台检查一次更新，之后每天检查一次。
- 发现新版本时，更新窗口显示 `CHANGELOG.md` 中对应版本的发布说明。
- 更新包由 `mygo build` 使用 Ed25519 私钥签名，客户端使用编译进应用的公钥校验。
- 更新通过 GitHub Releases 发布，发布工作流在 `.github/workflows/release.yml`。
- `mygo.config.ts` 的 `version` 必须与发布标签去掉 `v` 后的值一致。
- 更新私钥只放在 `MYGO_UPDATER_PRIVATE_KEY` 机密中，不提交到仓库。
- 发布仓库必须公开，已安装的应用才能匿名读取 GitHub Releases。

## 前端规范

- 新组件放在 `apps/pi-studio/frontend/src/components/<name>/`。
- 组件文件名和组件目录名保持一致。
- 组件样式文件和组件文件放在同一目录。
- 组件通过参数接收数据。
- 组件通过回调报告用户操作。
- 组件不直接调用 `Studio`。
- 组件不直接导入 `generated/mygo.ts`。
- `api/studio.ts` 是前端访问 Go 服务的唯一入口。
- 后端接口变化先在 `api/studio.ts` 中适配。
- 新增接口字段时使用可选字段或默认值。
- 不重命名已有接口方法、事件名和事件字段。
- 必须重命名时先保留旧名称。
- 所有调用方完成迁移后再移除旧名称。
- 前端遇到未知会话状态时显示原始状态。
- 前端遇到未知运行事件时忽略该事件。
- 后续新增的样式类使用所在组件名作为前缀。
- 现有样式类可以继续使用。
- 不修改现有 DOM id，除非同步更新所有调用方。

## 暂缓功能

- 多个 Agent 协作。
- 插件市场。
- 云端同步。
- 团队功能。

## 技术试验

- `experiments/001-sdk-mygo` 验证 Go 后端和 Pi SDK 的连接方式。
- 两个会话同时运行的测试已经通过。
- 中文路径、空格路径和括号路径的测试已经通过。
- Bun 编译后的独立 Windows 可执行文件测试已经通过。
- 编译后的 `pi-sdk-host.exe` 大约是 121.8 MiB。
- 文件体积主要来自 Bun 运行时。
- Windows 安装包大约是 44.5 MiB。
- 安装包较小是因为安装程序压缩了 SDK 宿主进程。

## 验证命令

应用类型检查命令如下。

```bash
cd apps/pi-studio
../../.tools/bun/bun.exe run typecheck
```

前端构建命令如下。

```bash
cd apps/pi-studio
../../.tools/bun/bun.exe run build:web
```

前端状态测试命令如下。

```bash
cd apps/pi-studio
../../.tools/bun/bun.exe run test:web
```

应用测试命令如下。

```bash
cd apps/pi-studio
PATH='/d/CODE/my-pi-studio/.tools/go/bin':$PATH CGO_ENABLED=0 go test ./...
```

MyGo 检查命令如下。

```bash
cd apps/pi-studio
PATH='/d/CODE/my-pi-studio/.tools/go/bin:/d/CODE/my-pi-studio/.tools/bun':$PATH ./node_modules/.bin/mygo.exe vet .
```

应用构建命令如下。

```bash
cd apps/pi-studio
PATH='/d/CODE/my-pi-studio/.tools/go/bin:/d/CODE/my-pi-studio/.tools/bun':$PATH GOPROXY='https://goproxy.cn,direct' ../../.tools/bun/bun.exe run build
```

试验开发模式命令如下。

```bash
cd experiments/001-sdk-mygo/go-host
../../../.tools/go/bin/go.exe run . -mode dev
```

试验编译文件命令如下。

```bash
cd experiments/001-sdk-mygo/go-host
../../../.tools/go/bin/go.exe run . -mode exe
```
