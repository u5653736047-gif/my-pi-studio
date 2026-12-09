# `apps/pi-studio/frontend/src/components/resource-settings`

保存设置对话框中的技能与文档面板。

```text
resource-settings/
├── README.md  # 当前目录说明
├── resource-settings.css  # 面板样式
└── resource-settings.ts  # 技能、AGENTS.md、诊断和信任状态
```

面板只展示后端返回的元数据，不直接读取文件系统。脚本执行仍由 Pi 会话的 Bash 或 PowerShell 工具完成。
