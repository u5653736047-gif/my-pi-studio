# `apps/pi-studio/internal/studio`

管理会话和 SDK 辅助进程。

本目录树只列出当前目录中会上传到 GitHub 的直接内容。

```text
studio/
├── README.md  # 当前目录说明
├── host.go  # 启动并控制一个 SDK 辅助进程
├── service.go  # 管理会话并向 MyGo 提供服务
├── service_test.go  # 会话服务测试
└── types.go  # 会话和会话事件类型
```
