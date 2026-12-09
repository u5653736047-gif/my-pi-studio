# `apps/pi-studio/internal/studio`

管理会话和 SDK 辅助进程。

本目录树只列出当前目录中会上传到 GitHub 的直接内容。

```text
studio/
├── README.md  # 当前目录说明
├── auth_test.go  # 凭证服务测试
├── host.go  # 启动并控制一个 SDK 辅助进程
├── host_other.go  # 非 Windows 平台的进程窗口配置
├── host_windows.go  # Windows 平台的进程窗口隐藏配置
├── paths.go  # 用户数据目录、Pi 兼容配置目录和原子写文件逻辑
├── persistence.go  # 保存和恢复会话信息与事件日志
├── pi_sync.go  # Pi 与 Pi Studio 配置同步逻辑
├── pi_sync_test.go  # Pi 配置同步和 Studio 设置持久化测试
├── presets.go  # Agent 预设的校验和持久化
├── presets_test.go  # Agent 预设测试
├── resources.go  # 技能、AGENTS.md、资源设置和项目信任
├── resources_test.go  # 资源设置和项目信任测试
├── service.go  # 管理会话和凭证并向 MyGo 提供服务
├── service_test.go  # 会话服务测试
├── settings.go  # Studio 设置的读取、校验、保存和终端配置同步
├── terminal.go  # 终端设置的校验、程序选择和宿主进程同步
├── terminal_test.go  # 终端设置测试
├── types.go  # 会话、会话事件、设置和凭证类型
└── updates.go  # 更新状态、更新偏好和手动检查
```
