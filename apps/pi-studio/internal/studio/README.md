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
├── persistence.go  # 保存和恢复会话信息与事件日志
├── service.go  # 管理会话和凭证并向 MyGo 提供服务
├── service_test.go  # 会话服务测试
└── types.go  # 会话、会话事件和凭证类型
```
