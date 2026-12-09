# Pi Studio 接入扩展、技能与外部工具：调研与方案

本文调研 Pi Studio 接入 Pi 扩展（Extensions）、技能（Skills）、MCP 和其他外部工具的可行方案，并给出推荐的分阶段落地路径。

## 0. 结论

推荐直接使用 Pi 原生扩展点，不另造插件协议：

- **Skills**：Agent Skills 规范，适合“教模型怎么做事”，可带脚本、参考资料和资产。
- **Extensions**：进程内 TypeScript/JavaScript 扩展，适合自定义工具、命令、事件拦截、权限门、模型服务和 MCP 注册。
- **MCP**：适合接入已有的外部工具/资源服务，支持 stdio 和 streamable HTTP。
- **Pi Packages**：适合把扩展、技能、提示模板、主题作为一个整体分发。
- **Prompt Templates**：轻量复用提示词。
- **Shell/CLI**：简单外部命令继续通过 `bash`/`powershell` 工具使用，不必为每个 CLI 写扩展。

产品策略建议：

1. **Pi 原生资源模型 + Pi Studio 托管 UI**，保持与 Pi CLI 的配置兼容。
2. **资源分层加载**：内置、用户级、项目级、包级、MCP；项目级默认不加载，必须显式信任。
3. **工具目录动态化**，移除 Go、SDK 宿主和前端三处的固定工具白名单。
4. **先做低风险的 Skills/提示模板，再做扩展，最后做 MCP 和包管理**。
5. **扩展运行在 SDK 宿主进程内**，第一版接受“可信扩展”模型；用安全模式、错误隔离和明确提示控制风险。

## 1. 能力地图

| 能力 | Pi 机制 | 适合场景 | 运行位置 | 主要风险 |
|---|---|---|---|---|
| 技能 | `SKILL.md` + Agent Skills 规范 | 领域知识、工作流、脚本用法、参考资料 | 模型按需读取文件 | 可指示模型执行命令；不是安全边界 |
| 提示模板 | `prompts/*.md` | 可复用的提示词、带参数命令 | Pi 进程内展开 | 项目模板需要信任 |
| 扩展 | `extensions/*.ts` / `*.js` | 自定义工具、命令、事件拦截、权限门、Provider | SDK 宿主进程内 | 任意代码、全系统权限、可读写凭证 |
| MCP | `mcp.json` + 内置 MCP 扩展 | 已有外部工具服务、SaaS、内部系统 | 独立子进程或远程 HTTP | 外部进程/网络、数据外泄、OAuth |
| Pi 包 | npm / git / 本地目录 | 分发多个资源 | 安装后由 Pi 加载 | npm 生命周期脚本、供应链 |
| CLI | `bash` / `powershell` | 简单命令、已有 CLI | 会话的工作目录 | 与普通命令相同 |
| 产品内建工具 | SDK `customTools` | 产品自身能力 | SDK 宿主进程内 | 需要随产品发版 |

### 1.1 选择原则

- 只是“告诉模型怎么做” → **Skill**。
- 需要注册工具、拦截事件、加命令、加 Provider → **Extension**。
- 外部系统已经提供 MCP 服务 → **MCP**。
- 只是复用一段提示词 → **Prompt Template**。
- 需要整体分发多个资源 → **Pi Package**。
- 只是调用一个命令行程序 → **Skill + bash**，不要写扩展。
- 需要产品级 UI 或深度集成 → 产品内建工具，而不是第三方扩展。

## 2. Pi SDK 1.6.1 的关键能力

### 2.1 资源加载

`DefaultResourceLoader` 负责发现和加载：

- 扩展：`<agent-dir>/extensions/`、`<cwd>/.pi/extensions/`、`settings.json` 的 `extensions`、包内扩展。
- 技能：`<agent-dir>/skills/`、`.pi/skills/`、`~/.agents/skills/`、`.agents/skills/`、`settings.json` 的 `skills`、包内技能。
- 提示模板：`prompts/`、`settings.json` 的 `prompts`、包内提示。
- 主题：`themes/`、`settings.json` 的 `themes`、包内主题。
- 上下文文件：`AGENTS.md`、`CLAUDE.md` 等。
- 系统提示文件：`SYSTEM.md`、`APPEND_SYSTEM.md`。
- 包：`settings.json` 的 `packages`，支持 npm、git、本地路径。

`reload()` 支持：

- `resolveProjectTrust` 回调，决定是否加载项目级资源。
- `extensionsOverride`、`skillsOverride`、`promptsOverride`、`themesOverride` 等后置过滤。
- `additionalExtensionPaths`、`additionalSkillPaths`、`additionalPromptTemplatePaths`、`additionalThemePaths`。
- `extensionFactories` 注入产品内联扩展（当前 Codemode、Tool Search 就是这样接入的）。
- `packageCommandOutput`，控制 npm/git 输出去向；默认 `inherit`，在 JSONL 宿主中必须改成 `capture`。

### 2.2 扩展能力

扩展可以：

- 注册工具：`pi.registerTool()`，支持 `exposure`、`namespace`、`annotations`、动态注册。
- 注册命令：`pi.registerCommand()`。
- 注册快捷键、Flag、Provider、虚拟模型、MCP 服务器。
- 监听生命周期事件：`session_start`、`before_agent_start`、`tool_call`、`tool_result`、`session_before_compact` 等。
- 使用 `ctx.ui` 请求用户交互。
- 通过 `pi.appendEntry()` 持久化自定义状态。
- 通过 `pi.sendMessage()` 注入消息。

扩展运行在 Pi 进程内，拥有与 Pi 相同的操作系统权限，可以读取凭证、会话历史和文件。**扩展不是沙箱。**

### 2.3 技能与提示模板

技能：

- 目录包含 `SKILL.md`，YAML frontmatter 至少有 `name`、`description`。
- Pi 启动时只把名称、描述、路径加入系统提示；模型需要时再读取完整 `SKILL.md`。
- 支持 `/skill:name` 强制调用，参数会附加到技能指令后。
- `disable-model-invocation: true` 表示只允许手动调用。
- 支持 `scripts/`、`references/`、`assets/` 等附带文件。
- 兼容 `~/.agents/skills/` 和 `.agents/skills/`。
- 名称冲突保留第一个，非法字段通常是警告而不是启动失败。

提示模板：

- Markdown 文件即命令，文件名是命令名。
- 支持 `$1`、`$@`、`${1:-default}` 等参数替换。
- 项目模板需要信任后加载。

### 2.4 MCP

Pi 的 MCP 扩展支持：

- stdio 服务器和 streamable HTTP 服务器。
- `mcpServers` 配置格式，兼容 Claude Desktop、Cursor 等。
- 工具命名：`mcp__<server>__<tool>`。
- 资源工具：`list_mcp_resources`、`list_mcp_resource_templates`、`read_mcp_resource`。
- 工具暴露方式：
  - `codemode`（默认）：通过 Codemode 脚本调用，不直接声明给模型。
  - `deferred`：通过 `tool_search` 搜索后加载。
  - `direct`：直接声明给模型。
  - `hidden`：注册但不可达。
- OAuth：HTTP 服务器无 `Authorization` 时支持登录，凭证在 `<agent-dir>/mcp-auth.json`。
- 项目配置 `.pi/mcp.json` 仅在项目被信任后读取。

SDK 默认不加载 MCP、Codemode、Tool Search 内置扩展，需要显式把 `createMcpExtension()`、`createCodemodeExtension()`、`createToolSearchExtension()` 加入 `extensionFactories`，并调用 `session.bindExtensions()`。MCP 在 `session_start` 时开始连接。

### 2.5 Pi 包

`DefaultPackageManager` 是公开导出的，可以：

- `install` / `installAndPersist`
- `remove` / `removeAndPersist`
- `update`
- `listConfiguredPackages`
- `checkForAvailableUpdates`
- `resolve`

包可以声明：

```json
{
  "pi": {
    "extensions": ["./src/extension.ts"],
    "skills": ["./resources/skills"],
    "prompts": ["./resources/prompts/*.md"],
    "themes": ["./resources/themes/*.json"]
  }
}
```

注意：

- npm 包安装使用 npm（或 bun/pnpm），需要系统中有对应命令；第一版不能假设用户安装了 Node.js。
- npm 安装没有默认加 `--ignore-scripts`，包的生命周期脚本可能执行。
- 扩展代码安装后仍在 SDK 宿主进程内运行。
- 包依赖的 Pi 宿主包应放在 `peerDependencies`，不要把 `@earendil-works/pi-*` 放进 `dependencies`。

### 2.6 扩展 UI

扩展的 `ctx.ui` 支持：

- 阻塞式对话框：`select`、`confirm`、`input`、`editor`。
- 通知：`notify`。
- 状态：`setStatus`、`setWidget`、`setTitle`。
- 编辑器：`setEditorText`、`pasteToEditor`。
- TUI 专属：`custom`、`onTerminalInput`、`setFooter`、`setHeader`、`setEditorComponent`、快捷键等。

RPC 模式已经定义了完整的扩展 UI 协议，可以作为 Pi Studio 的参考实现：

- 请求：`extension_ui_request`，带 `id`、`method`、参数和可选 `timeout`。
- 响应：`extension_ui_response`，带 `id`、`value`/`confirmed`/`cancelled`。
- RPC 模式下 `ctx.mode = "rpc"`、`ctx.hasUI = true`，但 `custom()` 返回 `undefined`，TUI 专属方法为 no-op。

Pi Studio 需要自己实现一个类似的 UI 适配层，把对话框转发到 Web 前端。

### 2.7 项目信任

可用 API：

- `ProjectTrustStore`：读写 `<agent-dir>/trust.json`。
- `hasTrustRequiringProjectResources(cwd)`：判断项目是否有需要信任的资源。
- `resolveProjectTrusted(...)`：按 CLI 覆盖、扩展 `project_trust` 事件、已保存决策、`defaultProjectTrust` 的顺序决定。
- `DefaultResourceLoader.reload({ resolveProjectTrust })`：在加载项目资源前回调。

需要信任的项目资源包括：

- `.pi/settings.json`
- `.pi/mcp.json`
- `.pi/extensions`、`.pi/skills`、`.pi/prompts`、`.pi/themes`
- `.pi/SYSTEM.md`、`.pi/APPEND_SYSTEM.md`
- `.agents/skills`（当前目录或祖先目录）

上下文文件（`AGENTS.md` 等）不受项目信任保护，启用时会直接加载。项目信任不是运行时沙箱，只控制加载。

## 3. Pi Studio 当前实现与差距

### 3.1 当前实现

`sdk-host/src/host.ts` 中：

- `noExtensions: true`
- `noSkills: true`
- `noPromptTemplates: true`
- `noThemes: true`
- `noContextFiles: true`

也就是说，除内联的 Codemode、Tool Search 外，外部资源和技能都没有接入。

`DefaultResourceLoader` 当前使用：

- `cwd: command.cwd`
- `agentDir: command.agentDir`
- `settingsManager: SettingsManager.inMemory(...)`

而 `command.agentDir` 是每个会话自己的数据目录：

```text
~/.pi-studio/sessions/<会话 ID>/agent
```

不是全局配置目录：

```text
~/.pi-studio/agent
```

`settingsManager` 则是 `SettingsManager.create(cwd, agentConfigDir, { projectTrusted: false })`，但资源加载器没有使用它。

> 当前状态更新：本文的 Skills、AGENTS.md 和项目信任部分已按 Phase 1 的子集落地。资源加载器仍使用内存 SettingsManager，避免在文档资源阶段触发包安装；扩展、Prompt Templates、MCP 和包管理仍按本文后续阶段推进。

### 3.2 必须解决的差距

| 差距 | 位置 | 影响 |
|---|---|---|
| 关闭了扩展、技能、提示模板、主题、上下文文件 | `sdk-host/src/host.ts` | 外部能力全部不可用 |
| 资源加载器的 `agentDir` 使用每会话目录 | `sdk-host/src/host.ts` | 看不到 `~/.pi-studio/agent/skills`、`extensions` 等全局资源，包安装路径也会落到会话目录 |
| 资源加载器使用内存 SettingsManager | `sdk-host/src/host.ts` | 不会读取 `settings.json` 中的 `packages`、`extensions`、`skills` 等 |
| `projectTrusted: false` 硬编码 | `sdk-host/src/host.ts` | 无法加载项目级资源 |
| 固定工具白名单 | `sdk-host/src/host.ts`、`internal/studio/presets.go`、`frontend/src/state/presets.ts` | 扩展工具、MCP 工具会被拒绝或过滤 |
| 未调用 `session.bindExtensions()` | `sdk-host/src/host.ts` | `session_start`、`resources_discover`、MCP 连接、命令上下文都不工作 |
| 没有扩展 UI 桥 | `sdk-host/src/host.ts` + Go + 前端 | 权限门、确认框、输入框无法使用；`ctx.hasUI` 为 false |
| JSONL stdout 没有保护 | `sdk-host/src/host.ts` | 扩展 `console.log`、npm/git 的 inherit 输出会破坏协议 |
| 包安装可能阻塞 `ensure` | `internal/studio/service.go` | `ensure` 只有 15 秒超时，首次安装包可能超时 |
| 同步只复制固定文件 | `internal/studio/pi_sync.go` | `extensions/`、`skills/`、`mcp.json`、`trust.json` 不会同步 |
| 会话恢复只依赖 Studio 事件日志 | `internal/studio/persistence.go` | 扩展通过 `pi.appendEntry()` 写入的自定义条目不会自动出现在 UI |
| 主题是 Pi TUI 主题 | Pi 资源 | 与 Pi Studio Web 主题体系不兼容，第一版不应接入 |

### 3.3 已确认的 SDK 行为

用 SDK 直接加载本地 `.ts` 扩展验证：

- `DefaultResourceLoader({ additionalExtensionPaths: [...] })` 可以加载本地扩展。
- 只有调用 `session.bindExtensions()` 后，扩展的 `session_start` 才会触发。
- 扩展注册的工具可以通过 `session.getAllTools()` 看到。
- `tools: ["ls"]` 这种 allowlist 会在工具注册层把扩展工具过滤掉，即使之后调用 `setActiveToolsByName()` 也找不到。
- `noTools: "all"` 也会把扩展工具一起禁用。

因此，工具选择不能继续使用“只传选中工具”的 allowlist 模式。

## 4. 方案对比

### 方案 A：直接透传 Pi 配置

做法：打开 `noExtensions`、`noSkills` 等开关，让用户直接编辑 `~/.pi-studio/agent/settings.json`、`.pi/`、`mcp.json`。

优点：

- 开发量最小。
- 与 Pi CLI 完全兼容。
- 高级用户可以直接复用现有 Pi 配置。

缺点：

- 没有信任 UI，项目扩展会在用户不知情时执行。
- 没有工具目录，预设仍然是静态白名单。
- 没有扩展 UI 桥，权限门会拒绝或挂起。
- 出错后用户很难定位。
- 不符合 Pi Studio 面向所有开发者的产品定位。

结论：只适合作为内部实验，不作为产品方案。

### 方案 B：Pi 原生资源 + 产品托管（推荐）

做法：

- 使用 Pi 的 Extensions、Skills、MCP、Packages 格式。
- 产品负责发现、安装、启用/禁用、信任、诊断和 UI。
- 资源仍然由 `DefaultResourceLoader` 加载，扩展仍然运行在 SDK 宿主内。
- 工具目录从会话实时读取，预设保存工具名而不是固定白名单。

优点：

- 与 Pi 生态兼容。
- 可以逐步开放，风险可控。
- 复用 SDK 已有能力，不需要维护第二套插件协议。
- 可以先把 Skills 做成低风险入口。

缺点：

- 需要补齐 UI 桥、动态工具、信任、日志和包管理。
- 扩展仍在进程内，隔离性有限。

结论：推荐。

### 方案 C：自研插件协议 / 沙箱

做法：定义 Pi Studio 自己的扩展 API，在独立进程或沙箱中运行。

优点：

- 可以按产品需要设计权限模型。
- 隔离性最好。

缺点：

- 与 Pi 生态不兼容。
- 需要维护运行时、协议、权限、包管理和 UI 渲染。
- 第一版成本过高。

结论：长期可考虑，不建议第一版做。

## 5. 推荐目标架构

```text
Web 前端
  │  MyGo typed IPC / events
  ▼
Go Service
  │  JSONL over stdio
  ▼
SDK Host（单进程，多 Pi 会话）
  ├─ Pi Session A
  │    ├─ DefaultResourceLoader（扩展/技能/提示/包）
  │    ├─ Extension Runner（工具/命令/事件）
  │    └─ MCP 连接（每会话独立）
  ├─ Pi Session B
  └─ 共享 ModelRuntime
```

### 5.1 资源分层

| 层级 | 位置 | 默认策略 |
|---|---|---|
| 内置 | 产品内联扩展 | 启用；Codemode、Tool Search；后续可加权限门 |
| 用户级 | `~/.pi-studio/agent/extensions`、`skills`、`prompts`、`settings.json` | 用户安装后启用 |
| 项目级 | `<workspace>/.pi/...`、`.agents/skills` | 默认不加载，显式信任后加载 |
| 包级 | `~/.pi-studio/agent/npm`、`agent/git`、本地路径 | 显式安装后启用 |
| MCP | `~/.pi-studio/agent/mcp.json`、项目 `.pi/mcp.json` | 用户添加后启用；项目配置需信任 |

建议先支持用户级 Skills/提示模板，再支持用户级扩展，最后开放项目级和包级。

### 5.2 工具模型

当前问题：

- Go 端 `supportedAgentTools` 是固定列表。
- SDK 宿主 `SUPPORTED_TOOLS` 是固定列表。
- 前端 `canonicalToolOrder` 是固定列表。
- `createAgentSession({ tools })` 是 allowlist，会过滤扩展和 MCP 工具。

推荐改法：

1. 删除三处固定白名单，只做“非空、去重、去空白”的基础校验。
2. 宿主不再把 `tools` 作为 allowlist 传给 `createAgentSession`。
3. 用 `settingsManager.applyOverrides({ defaultTools: selectedTools })` 设置初始工具。
4. 创建会话并 `bindExtensions()` 后，读取 `session.getAllTools()` 和 `session.getActiveToolNames()`。
5. 用 `session.setActiveToolsByName(selectedTools.filter(available))` 应用预设。
6. 预设中不存在的工具保留在数据里，但在 UI 标记“当前工作区不可用”，会话实际工具列表以宿主返回为准。

示意：

```ts
const settingsManager = SettingsManager.create(cwd, agentConfigDir, { projectTrusted });
const loader = new DefaultResourceLoader({
  cwd,
  agentDir: agentConfigDir, // 全局配置目录，不是每会话目录
  settingsManager,
  packageCommandOutput: "capture",
  noThemes: true,
  noContextFiles: true, // 第一阶段保持关闭
  extensionFactories: [
    piStudioSystemPromptExtension,
    createCodemodeExtension(),
    createToolSearchExtension(),
  ],
});
await loader.reload({ resolveProjectTrust: ... });
settingsManager.applyOverrides({ defaultTools: selectedTools, cacheWarming: "off" });

const { session } = await createAgentSession({
  cwd,
  model,
  modelRuntime,
  settingsManager,
  sessionManager: manager,
  resourceLoader: loader,
  // 不再传 tools
});

await session.bindExtensions({
  uiContext,
  mode: "rpc",
  commandContextActions,
  onError,
});

const available = new Set(session.getAllTools().map((tool) => tool.name));
session.setActiveToolsByName(selectedTools.filter((name) => available.has(name)));
```

注意：

- `bindExtensions()` 会触发 `session_start`，MCP 在这一步开始连接。
- MCP 工具可能在 `bindExtensions()` 返回后才注册。第一版建议 MCP 只用 `codemode`/`deferred` 暴露，预设只选择 `codemode`/`tool_search`，不要选择单个 MCP 工具。
- 扩展如果在 `session_start` 中动态注册工具，需要重新读取目录并刷新 UI。
- `session.reload()` 后要重新读取工具目录并重新应用预设。

### 5.3 扩展 UI 桥

建议在 SDK 宿主中实现一个 RPC 风格的 UI 上下文：

```ts
type ExtensionUIRequest = {
  id: string;
  sessionId: string;
  method: "select" | "confirm" | "input" | "editor" | "notify"
    | "setStatus" | "setWidget" | "setTitle" | "set_editor_text";
  title?: string;
  message?: string;
  placeholder?: string;
  options?: string[];
  prefill?: string;
  timeout?: number;
  blockedKind?: string;
};
```

流程：

1. 扩展调用 `ctx.ui.confirm(...)`。
2. 宿主生成请求，记录 pending Promise，发送 `extension_ui_request` 给 Go。
3. Go 通过 MyGo event 转发给前端。
4. 前端显示模态框，用户确认/取消。
5. 前端调用 Go 的 `answerExtensionUI(requestId, response)`。
6. Go 发 `extension_ui_response` 给宿主。
7. 宿主 resolve/reject 对应 Promise。

建议映射：

| 扩展方法 | 产品行为 |
|---|---|
| `select` | 模态选择框 |
| `confirm` | 模态确认框 |
| `input` | 单行输入框 |
| `editor` | 多行编辑器 |
| `notify` | Toast + 会话通知中心 |
| `setStatus` | 顶部/会话状态区 |
| `setWidget` | 第一版可显示为会话信息条；不支持组件工厂 |
| `setTitle` | 可忽略，或只改会话显示名 |
| `set_editor_text` / `pasteToEditor` | 更新当前会话输入框；非当前会话先缓存 |
| `custom` | 返回 `undefined`，并提示“该扩展使用了不支持的 Web UI” |
| `onTerminalInput` | no-op |
| `setFooter` / `setHeader` / `setEditorComponent` | no-op |
| `registerShortcut` | 不支持 |
| TUI 渲染器 / 自定义组件 | 不支持，使用通用工具卡片 |

多会话注意事项：

- 后台会话也可能弹出确认框，必须显示会话名称/工作区。
- 同一会话多个请求要排队；不同会话可以并行，但 UI 要避免互相覆盖。
- 会话关闭/宿主退出时要 reject 所有 pending 请求。
- 对话框超时后按 RPC 语义返回 `undefined` / `false`。

命令上下文：

- `waitForIdle`、`reload` 可以直接支持。
- `newSession`、`fork`、`switchSession` 第一版返回 `{ cancelled: true }` 并提示“扩展会话操作暂不支持”。
- `navigateTree` 可以先返回 cancelled；等产品支持 Pi 会话树后再接。
- `shutdownHandler` 不要让扩展直接退出整个宿主；可以映射为停止当前会话或提示用户。

### 5.4 项目信任

建议复用 Pi 的信任存储，而不是另建一套：

- 信任文件：`~/.pi-studio/agent/trust.json`。
- 使用 `ProjectTrustStore`、`hasTrustRequiringProjectResources`。
- 工作区设置中显示“项目包含扩展/技能/MCP 配置”，提供“信任并加载”和“撤销信任”。
- 未信任时，项目资源全部跳过，但仍可显示检测到的资源名称和路径。
- 信任变更后，对相关工作区的活动会话执行 `session.reload()`；撤销信任时建议重启 SDK 宿主，确保代码卸载。
- 不要在发送第一条消息时弹信任框；先以不受信任状态创建会话，用户在工作区设置中确认后再重载。

注意：

- 上下文文件（`AGENTS.md` 等）不受项目信任保护。启用前要单独提示。
- `SYSTEM.md`/`APPEND_SYSTEM.md` 会改变系统提示，第一版建议保持关闭或做成高级开关。
- 项目包安装需要项目信任；不要自动安装。

### 5.5 stdout 与日志安全

SDK 宿主的 stdout 是 JSONL 协议通道，必须保护：

1. 保存原始 `process.stdout.write`，只给协议 `send()` 使用。
2. 将扩展可见的 `console.log/info/debug` 重定向到 stderr，并加前缀。
3. 可选：替换 `process.stdout.write`，把所有非协议输出重定向到 stderr；扩展直接写 stdout 的情况至少不会破坏协议。
4. `DefaultResourceLoader` 设置 `packageCommandOutput: "capture"`，npm/git 输出不要 inherit。
5. 把扩展错误、资源诊断、包安装进度作为 host event 发给 Go，写入日志和 UI。
6. 在 `~/.pi-studio/logs/` 下保留 `sdk-host.log`、`extensions.log` 等，方便用户反馈。

这是启用扩展前必须完成的硬性改造。

### 5.6 存储与数据模型

建议的目录：

```text
~/.pi-studio/
├── agent/
│   ├── settings.json        # Pi 资源、包、默认设置
│   ├── mcp.json             # 用户级 MCP
│   ├── mcp-auth.json        # MCP OAuth
│   ├── trust.json           # 项目信任
│   ├── extensions/
│   ├── skills/
│   ├── prompts/
│   ├── themes/              # 产品第一版可忽略
│   ├── npm/                 # npm 包
│   └── git/                 # git 包
├── sessions/
├── agent-presets.json
├── studio-settings.json
└── logs/
```

项目：

```text
<workspace>/.pi/
├── settings.json
├── mcp.json
├── extensions/
├── skills/
├── prompts/
└── themes/
```

数据原则：

- Pi 的 `settings.json`、`mcp.json`、`trust.json` 作为兼容配置的权威来源。
- `studio-settings.json` 只保存产品 UI 偏好，不重复保存资源路径。
- `agent-presets.json` 保存工具名；工具目录变化时，UI 负责标记不可用项。
- 可选：在会话创建事件中保存资源快照（资源 ID、来源、版本），用于审计和“本次会话加载了什么”。

### 5.7 会话恢复与扩展状态

Pi 会话文件和 Studio 的 `events.jsonl` 是两套数据：

- Pi 会话文件保存模型上下文、扩展自定义条目、工具调用等。
- Studio 事件日志保存 UI 展示所需的事件。

扩展通过 `pi.appendEntry()` 写入的自定义条目会被 Pi 持久化，但 Studio 当前不会从 Pi 会话文件重放 UI；重启后这些自定义 UI 可能消失。模型上下文仍然保留。

建议：

- 第一版接受这个限制，扩展的 TUI 自定义渲染本来也不支持。
- 对 `pi.sendMessage()` 产生的消息，确保前端能按通用消息/通知显示。
- 后续可以从 Pi 会话文件补一层投影，用于恢复扩展自定义条目。
- 扩展 UI 请求、`setStatus`、`setWidget` 等瞬态数据不要写入长期事件日志；用前端内存 store 管理。

## 6. 建议新增的宿主接口

| 命令/事件 | 方向 | 用途 |
|---|---|---|
| `resources_list` | Go → Host | 列出扩展/技能/提示/包/MCP 配置及诊断，不执行扩展代码 |
| `resources_reload` | Go → Host | 重新加载资源，返回诊断和工具目录 |
| `tools_list` | Go → Host | 返回 `getAllTools()`、活动工具、来源、exposure |
| `commands_list` | Go → Host | 返回技能、提示模板、扩展命令；SDK 公开 API 不足时先用内部 runner |
| `extension_ui_response` | Go → Host | 回答扩展对话框 |
| `extension_ui_request` | Host → Go | 请求前端交互 |
| `extension_error` | Host → Go | 扩展异常 |
| `resource_diagnostics` | Host → Go | 资源警告/错误 |
| `mcp_list` | Go → Host | 读取配置并可选测试连接 |
| `mcp_add` / `mcp_remove` / `mcp_update` | Go → Host | 修改 `mcp.json` |
| `mcp_login` / `mcp_logout` | Go → Host | OAuth 登录/登出 |
| `packages_list` | Go → Host | 已配置包、安装路径、更新 |
| `packages_install` / `packages_remove` / `packages_update` | Go → Host | 包管理，带进度事件 |
| `trust_get` / `trust_set` | Go → Host | 读写项目信任 |

`commands_list` 需要特别注意：当前 SDK 没有公开的 `session.getCommands()`。可以从 `resourceLoader.getPrompts()`、`getSkills()` 和内部 `ExtensionRunner.getRegisteredCommands()` 读取，或向上游提一个公开 API。内部读取要封装在一个适配文件中，升级 SDK 时集中验证。

## 7. 分阶段落地

### Phase 0：基础改造（必须先做）

- 修复 `DefaultResourceLoader.agentDir`：使用 `agentConfigDir`，不是每会话 `agentDir`。
- 让资源加载器和会话共享同一个文件型 `SettingsManager`，或至少使用能读取 `settings.json` 的 manager。
- 增加 stdout 保护、`packageCommandOutput: "capture"`。
- 将工具白名单改为动态目录。
- 增加安全模式开关（禁用所有外部资源）。

验收：

- 现有会话和预设不受影响。
- 宿主 stdout 不会被普通 `console.log` 破坏。
- 预设中的未知工具不会导致会话创建失败。

### Phase 1：Skills + Prompt Templates（低风险，优先）

- 打开 `noSkills`、`noPromptTemplates`；第一版只加载用户级资源，项目级仍跳过。
- 设置页新增“技能”列表：名称、描述、来源、路径、是否仅手动、诊断。
- 支持添加技能目录、从 Pi 导入、打开目录、重载。
- 命令面板列出技能和提示模板；`/skill:name`、`/template` 直接通过 `sendPrompt` 交给 Pi。
- 提示模板预览和参数提示。
- 保持 `noThemes`、`noContextFiles` 关闭，避免行为突变。

验收：

- 用户技能出现在设置和命令面板。
- `/skill:name` 能强制调用。
- 提示模板 `/review` 能展开。
- 非法 `SKILL.md` 只显示诊断，不崩溃。
- 项目技能在未信任时不会加载。

### Phase 2：Extensions 基础

- 打开用户级扩展加载。
- 实现 `session.bindExtensions()` 和扩展 UI 桥。
- 动态工具目录接入预设编辑器。
- 扩展错误、资源诊断、通知展示。
- 添加本地扩展/目录、启用/禁用、重载、打开日志。
- 安全模式、宿主崩溃提示。
- 先不支持项目扩展、npm/git 包、TUI 自定义组件。

验收：

- 本地扩展注册的工具能在预设中选择并调用。
- 权限门 `confirm` 能从前端往返。
- 扩展 `console.log` 不破坏协议。
- 扩展抛错只影响当前操作，宿主不退出。
- 扩展工具被禁用后不会出现在活动工具中。

### Phase 3：项目级资源与信任

- 集成 `ProjectTrustStore`、`hasTrustRequiringProjectResources`。
- 工作区设置显示项目资源清单和信任开关。
- 未信任时跳过 `.pi/extensions`、`.pi/skills`、`.pi/prompts`、`.pi/mcp.json`。
- 信任后 `session.reload()`；撤销信任后重启宿主。
- 扩展同步：把资源目录、`mcp.json`、`trust.json` 纳入 Pi 同步，或明确说明不同步。

验收：

- 未信任工作区打开时不执行任何项目扩展。
- 信任后项目技能/扩展可见可用。
- 撤销信任并重启后不再加载。
- 项目 `AGENTS.md` 的行为有单独开关和提示。

### Phase 4：MCP

- 条件加载 `createMcpExtension()`，并确保 `bindExtensions()` 已调用。
- 默认使用 `codemode`/`deferred` 暴露，避免单个 MCP 工具直接进入模型声明。
- 设置页新增 MCP 服务器列表：来源、状态、工具数、exposure、错误。
- 添加/编辑/删除/启用/禁用服务器，写回 `mcp.json`。
- “测试连接”使用 `runMcpCommand(["list", "--json"])` 或内部 `loadMcpConfig` + 连接。
- OAuth 登录使用 `runMcpCommand(["login", name, "--timeout", ...])`，前端显示“等待浏览器授权”。
- 项目 `.pi/mcp.json` 仅在信任后读取。
- 如果预设排除 `codemode`/`tool_search`，提示 MCP 工具将不可达。

验收：

- 添加 stdio MCP 服务器后能看到工具。
- Codemode 脚本能调用 MCP 工具。
- 需要登录的 HTTP 服务器能完成 OAuth 并刷新状态。
- 项目 MCP 配置在未信任时不连接。
- MCP 进程在会话关闭时正确结束。

### Phase 5：Pi Packages

- 集成 `DefaultPackageManager`。
- 支持本地目录、npm、git 三种来源；第一版可先只支持本地目录。
- 安装/移除/更新/检查更新，显示进度。
- 检测 npm/git 是否存在；缺失时给出明确提示，不静默失败。
- 包安装前显示来源、版本、是否执行脚本、包含哪些资源。
- 默认固定版本；更新前备份/提示。
- 包安装输出 capture，避免破坏协议。

验收：

- 本地包中的技能/扩展能加载。
- npm 包安装失败时不影响已有会话，错误可见。
- 更新/卸载后资源状态正确刷新。
- 没有 npm 时给出可操作的提示。

### Phase 6：高级能力（可选）

- 产品内置权限门扩展：危险 bash、写工作区外文件、MCP destructive 工具确认。
- 扩展自定义 Web 渲染协议（可选 `details.piStudio` 约定）。
- `newSession`/`fork`/`switchSession` 命令上下文。
- 每工作区资源缓存、工具目录预扫描。
- 扩展市场/精选目录。
- 进程/Worker 隔离，按会话拆分宿主。

## 8. 扩展兼容性分级

| 级别 | 能力 | 第一版支持情况 |
|---|---|---|
| A | 工具、命令、事件拦截、权限门、通知、确认框 | 支持 |
| B | 动态工具、Provider、MCP 注册、`ctx.reload()` | 支持但需要刷新目录/UI |
| C | `newSession`/`fork`/`switchSession`、TUI 自定义组件、快捷键、Footer/Header | 不支持或降级 |
| D | 依赖 TUI 渲染器、`ctx.ui.theme` 深度使用、终端输入 | 不保证 |

建议在产品内明确标注“桌面版支持扩展的工具/命令/确认框；终端专属 UI 不支持”。

## 9. 关键文件改动

| 文件 | 改动 |
|---|---|
| `sdk-host/src/host.ts` | 修复 `agentDir`、启用资源、`bindExtensions`、UI 桥、动态工具、stdout 保护、宿主命令 |
| `sdk-host/src/extension-ui.ts`（新增） | 扩展 UI 请求/响应适配 |
| `sdk-host/src/resources.ts`（可选新增） | 资源列表、MCP/包适配 |
| `internal/studio/types.go` | 资源、工具目录、扩展 UI、MCP、包类型 |
| `internal/studio/service.go` | 新服务方法、事件广播、`ensure` 超时、信任和重载 |
| `internal/studio/presets.go` | 移除固定工具白名单，改为动态校验 |
| `internal/studio/pi_sync.go` | 资源目录、`mcp.json`、`trust.json` 同步 |
| `internal/studio/paths.go` | 资源目录常量、日志路径 |
| `main.go` | 新事件广播：扩展 UI、扩展错误、包进度 |
| `frontend/src/api/studio.ts` | 新接口适配 |
| `frontend/src/state/presets.ts` | 动态工具目录、未知工具展示 |
| `frontend/src/state/slash-commands.ts` | 技能/提示模板/扩展命令 |
| `frontend/src/components/settings-dialog/` | 技能、扩展、MCP、包、项目资源页面 |
| `frontend/src/components/agent-preset-settings/` | 动态工具选择器 |
| `frontend/src/components/`（新增） | 扩展对话框、通知中心、MCP/包进度 |

## 10. 测试计划

### 单元测试

- 资源路径解析、项目信任判断。
- 预设工具名校验、未知工具处理。
- 扩展 UI 请求/响应状态机、超时、会话关闭清理。
- stdout 保护：`console.log` 不进入协议。
- MCP 配置合并、项目覆盖。
- 包管理进度和错误转换。

### 集成测试

- 本地技能发现、frontmatter 校验、名称冲突。
- 本地扩展注册工具、命令、确认框。
- `bindExtensions()` 触发 `session_start`。
- 项目未信任时不加载 `.pi/extensions`。
- MCP stdio 假服务器连接、工具调用、关闭。
- 包安装（本地路径优先）和资源加载。
- 宿主崩溃后恢复会话。

### 回归测试

- 旧会话、旧预设（只有内置工具）继续工作。
- 会话恢复、分叉、重命名、删除不受影响。
- 工具显示、思考流、压缩、模型切换不受影响。
- 多会话并行时扩展 UI 不串会话。

## 11. 风险与开放问题

### 风险

1. **进程内扩展没有隔离**：一个扩展可以阻塞事件循环、读凭证、结束宿主，影响所有会话。
2. **MCP 进程按会话增长**：每个会话独立连接 MCP 服务器，多会话会放大进程和内存。
3. **扩展版本兼容**：SDK 升级可能破坏旧扩展；需要固定版本、错误提示和安全模式。
4. **包供应链**：npm 生命周期脚本、git 包代码、项目包都可能执行任意代码。
5. **TUI 扩展不兼容**：大量现有扩展依赖自定义组件、Footer、快捷键，产品无法完整支持。
6. **会话恢复不完整**：扩展自定义条目和瞬态 UI 不会随 Studio 事件日志恢复。
7. **信任撤销不彻底**：已加载的模块可能仍在宿主内存中，撤销信任通常需要重启宿主。
8. **npm/git 前置依赖**：第一版用户可能没有 Node.js/npm/git，包管理不能作为默认入口。

### 开放问题

1. 第一版是否支持项目级扩展，还是只做用户级？
2. 是否接受 npm/git 作为可选前置依赖，还是只支持本地目录和精选内置扩展？
3. MCP 第一版是否必须支持 OAuth？只支持 stdio/HTTP header 是否够用？
4. 扩展工具是每个预设置信选择，还是安装后默认激活？
5. 是否允许 Pi 的 `SYSTEM.md`、`APPEND_SYSTEM.md`、`AGENTS.md` 改变产品默认提示？
6. 是否要支持扩展的自定义 Web 渲染，还是统一使用通用工具卡片？
7. 单宿主进程是否可接受？如果扩展生态变大，是否拆分为每会话宿主或 Worker？
8. 安全模式如何触发：启动参数、设置开关，还是宿主崩溃后自动进入？

## 12. 建议下一步

先做一个 1-2 天的技术 spike，验证最小闭环：

1. 在 `~/.pi-studio/agent/skills` 放一个技能，确认能出现在系统提示和 `/skill:name`。
2. 在 `~/.pi-studio/agent/extensions` 放一个本地扩展，注册一个工具和一个 `confirm`。
3. 修复 `agentDir` 和资源 SettingsManager，调用 `bindExtensions()`。
4. 实现最小扩展 UI 桥，让确认框从前端往返。
5. 用动态工具目录替换固定白名单，确认扩展工具能被预设启用和调用。
6. 用 `console.log` 和本地 npm 包验证 stdout 保护。
7. 测量扩展加载时间、宿主内存和多会话影响。

Spike 通过后，再按 Phase 1 → Phase 5 推进。

## 参考

- `node_modules/@earendil-works/pi-coding-agent/docs/sdk.md`
- `node_modules/@earendil-works/pi-coding-agent/docs/extensions.md`
- `node_modules/@earendil-works/pi-coding-agent/docs/skills.md`
- `node_modules/@earendil-works/pi-coding-agent/docs/mcp.md`
- `node_modules/@earendil-works/pi-coding-agent/docs/packages.md`
- `node_modules/@earendil-works/pi-coding-agent/docs/rpc-extension-ui.md`
- `node_modules/@earendil-works/pi-coding-agent/docs/security.md`
- `sdk-host/src/host.ts`
- `internal/studio/service.go`
- `internal/studio/presets.go`
- `internal/studio/pi_sync.go`
- `frontend/src/state/presets.ts`
