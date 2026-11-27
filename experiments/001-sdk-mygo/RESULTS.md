# 试验 001: Pi SDK 与 MyGo 集成

## 结论

技术试验通过。

Go 后端可以启动和控制 Pi SDK 辅助进程。
两个 Pi 会话可以同时运行。
SDK 辅助进程可以发送实时事件。
Bun 可以把 SDK 辅助进程编译成独立 Windows 可执行文件。
编译后的文件可以在没有 `node_modules` 和源码的目录运行。

本试验没有创建 MyGo 窗口。
本试验只验证 Go 后端和 Pi SDK 的连接方式。

## 验证结构

```text
MyGo Web 页面
    ↓ typed IPC
Go 后端
    ↓ JSONL over stdio
SDK 辅助进程
    ↓
Pi SDK
```

本试验实现了 `Go 后端` 到 `Pi SDK` 的部分。

## 文件

- `sdk-host/src/host.ts` 实现 SDK 辅助进程。
- `go-host/main.go` 实现 Go 测试程序。
- `sdk-host/package.json` 固定 Pi SDK 依赖版本。
- `go-host/go.mod` 定义 Go 模块。

## 验证环境

- Windows amd64。
- Go 1.27.4。
- Bun 1.4.5。
- Node.js 24.12.0。
- `@earendil-works/pi-ai` 1.5.2。
- `@earendil-works/pi-coding-agent` 1.5.2。

## 验证内容

1. Go 测试程序启动两个 SDK 辅助进程。
2. 每个 SDK 辅助进程创建一个 Pi 会话。
3. Go 测试程序同时向两个会话发送任务。
4. SDK 辅助进程把 Pi 事件发送给 Go 测试程序。
5. Go 测试程序检查两个会话的运行时间是否重叠。
6. Go 测试程序停止两个 SDK 辅助进程。

测试路径包含中文字符。
测试路径包含空格。
测试路径包含括号。

## 验证结果

开发模式测试通过。
编译文件模式测试通过。
独立目录测试通过。
`go vet ./...` 通过。

两个会话都收到这些事件。

- `agent_start`
- `turn_start`
- `message_start`
- `message_update`
- `message_end`
- `tool_execution_start`
- `tool_execution_end`
- `turn_end`
- `agent_end`

并发检查输出为 `concurrency overlap: true`。
两个 SDK 辅助进程的错误输出文件为 0 bytes。

## 独立文件验证

测试程序把 `dist/pi-sdk-host.exe` 复制到一个临时目录。
该目录没有 `node_modules`。
该目录没有 TypeScript 源码。
`pi-sdk-host.exe` 仍然完成两个并发会话测试。

## 编译结果

编译命令如下。

```bash
../../../.tools/bun/bun.exe build --compile --outfile dist/pi-sdk-host.exe src/host.ts
```

编译结果如下。

- `pi-sdk-host.exe` 是 127204864 bytes。
- `pi-sdk-host.exe` 大约是 121.3 MiB。
- `bun.exe` 是 115378776 bytes。
- `bun.exe` 大约是 110.0 MiB。

文件体积主要来自 Bun 运行时。
Pi SDK 不是主要原因。

## 已确认的问题

### Pi 版本

当前 Pi SDK 依赖版本是 1.5.2。
本机 Pi CLI 版本是 1.6.1。
试验明确固定了 SDK 依赖版本。
正式项目需要选择一个明确的 SDK 版本。

### Bun 安装脚本

Bun 没有运行两个依赖安装脚本。

- `@google/genai` 的 `preinstall` 脚本。
- `protobufjs` 的 `postinstall` 脚本。

当前 faux provider 测试不依赖这两个脚本。
真实模型服务可能依赖 `protobufjs` 的安装结果。
正式项目需要验证这些脚本的影响。

### 可执行文件体积

一个编译后的 SDK 辅助进程大约是 121.3 MiB。
文件体积不符合轻量安装目标。
正式项目必须选择打包方式。

可选方式如下。

1. 每个应用只携带一个编译后的 SDK 辅助进程文件。
2. 应用携带 Node.js 或 Bun 运行时。
3. 应用要求用户安装 Node.js 或 Bun。
4. 应用继续研究更小的打包方式。

第一种方式仍然可以复用同一个文件。
文件体积不会按照会话数量增加。
每个会话只增加一个运行进程。

## 未验证的内容

- 真实模型服务。
- 真实 API 密钥。
- Pi 扩展加载。
- 会话恢复。
- 会话复制。
- 会话分叉。
- MyGo 窗口。
- MyGo typed IPC。
- 应用打包安装。

## 后续工作

1. 创建最小 MyGo 应用。
2. 在 Go 后端中复用本试验的进程控制代码。
3. 通过 MyGo typed IPC 把 Pi 事件发送到 Web 页面。
4. 使用一个真实模型服务做小型测试。
5. 决定正式项目的 Pi SDK 版本。
6. 决定正式项目的打包方式。

## 复现命令

开发模式测试命令如下。

```bash
cd experiments/001-sdk-mygo/go-host
../../../.tools/go/bin/go.exe run . -mode dev
```

编译命令如下。

```bash
cd experiments/001-sdk-mygo/sdk-host
../../../.tools/bun/bun.exe run build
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
