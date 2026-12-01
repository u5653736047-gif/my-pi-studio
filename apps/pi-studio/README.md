# `apps/pi-studio`

Pi Studio 桌面应用。

本目录树只列出当前目录中会上传到 GitHub 的直接内容。

```text
pi-studio/
├── README.md  # 当前目录说明
├── .agents/  # 项目专用的 AI 助手技能
├── .gitignore  # 应用级 Git 忽略规则
├── bun.lock  # Bun 依赖锁定文件
├── frontend/  # Web 前端代码
├── go.mod  # Go 模块定义
├── go.sum  # Go 依赖校验记录
├── internal/  # Go 后端内部代码
├── main.go  # 桌面应用入口
├── mygo.config.ts  # MyGo 应用配置
├── package.json  # 前端脚本和依赖配置
├── resources/  # 应用资源
└── sdk-host/  # Pi SDK 辅助进程代码
```

## 子目录

- [`.agents/`](.agents/README.md)：项目专用的 AI 助手技能。
- [`frontend/`](frontend/README.md)：Web 前端代码。
- [`internal/`](internal/README.md)：Go 后端内部代码。
- [`resources/`](resources/README.md)：应用资源。
- [`sdk-host/`](sdk-host/README.md)：Pi SDK 辅助进程代码。
