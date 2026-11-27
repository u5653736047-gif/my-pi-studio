# AGENTS.md

## 项目方向

- 仓库名是 `my-pi-studio`。
- 应用名是 `Pi Studio`。
- Pi Studio 是一个桌面端 Pi Coding Agent。
- Pi Studio 面向所有开发者。
- 第一版只支持 Windows。
- 第一版使用 MyGo 作为桌面应用框架。
- MyGo 的后端代码使用 Go。
- 第一版使用 `@earendil-works/pi-coding-agent` 的 SDK。
- Pi SDK 需要运行在 Node.js 或 Bun 辅助进程中。
- RPC 不是第一版的主要集成方式。
- MyGo 使用 Web 前端还是原生 UI 尚未确定。

## 第一版目标

- 清楚展示 Pi 的运行过程。
- 支持多个会话同时运行。
- 简化安装和配置。
- 用户可以创建、继续、重命名、复制和分叉会话。
- 用户可以停止正在运行的会话。

## 暂缓功能

- 文件差异视图。
- 多个 Agent 协作。
- 插件市场。
- 云端同步。
- 团队功能。

## 技术试验

- `experiments/001-sdk-mygo` 验证 Go 后端和 Pi SDK 的连接方式。
- Go 后端使用 JSONL over stdio 控制 SDK 辅助进程。
- 每个正在运行的会话使用一个 SDK 辅助进程。
- 试验使用 faux provider。
- 试验不访问真实模型服务。
- 两个会话同时运行的测试已经通过。
- 中文路径、空格路径和括号路径的测试已经通过。
- Bun 编译后的独立 Windows 可执行文件测试已经通过。
- 编译后的 `pi-sdk-host.exe` 大约是 121.8 MiB。
- 文件体积主要来自 Bun 运行时。
- 正式项目使用 Pi SDK 1.6.1。
- Pi SDK 版本和 Pi CLI 版本保持一致。
- 正式项目需要决定打包方式。

## 验证命令

开发模式测试命令如下。

```bash
cd experiments/001-sdk-mygo/go-host
../../../.tools/go/bin/go.exe run . -mode dev
```

编译文件测试命令如下。

```bash
cd experiments/001-sdk-mygo/go-host
../../../.tools/go/bin/go.exe run . -mode exe
```

静态检查命令如下。

```bash
cd experiments/001-sdk-mygo/go-host
../../../.tools/go/bin/go.exe vet ./...
```
