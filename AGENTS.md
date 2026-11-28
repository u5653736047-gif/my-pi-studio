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
- Go 后端使用 JSONL over stdio 控制 SDK 辅助进程。
- 每个正在运行的会话使用一个 SDK 辅助进程。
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
- `apps/pi-studio/internal/studio` 管理会话和 SDK 辅助进程。
- `apps/pi-studio/sdk-host/src/host.ts` 运行 Pi SDK。
- `apps/pi-studio/src` 是 Web 页面。
- 当前页面使用左侧会话栏、中间过程列表、右侧会话信息和底部输入区。
- 当前页面使用对话框创建会话。
- 当前页面可以搜索会话。
- 当前页面可以创建会话。
- 当前页面可以显示多个会话。
- 当前页面可以发送消息。
- 当前页面可以显示常见的 Markdown 内容。
- 当前页面可以显示工具调用的耗时、输入和输出。
- 空会话页面提供任务建议。
- 当前页面可以停止运行。
- 当前页面可以关闭会话。
- 当前页面会在同一项目已有活动会话时要求确认。
- SDK 辅助进程使用 faux provider。
- 当前实现不访问真实模型服务。
- Pi 会话文件使用 `SessionManager.create` 保存。
- 应用还不能继续、重命名、复制和分叉会话。

## 暂缓功能

- 文件差异视图。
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
- 安装包较小是因为安装程序压缩了 SDK 辅助进程。

## 验证命令

应用类型检查命令如下。

```bash
cd apps/pi-studio
../../.tools/bun/bun.exe run typecheck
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
