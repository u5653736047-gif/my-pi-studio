# `apps/pi-studio/frontend/src/state`

保存不依赖 DOM 的状态逻辑。

本目录树只列出当前目录中会上传到 GitHub 的直接内容。

```text
state/
├── README.md  # 当前目录说明
├── action-spin.test.ts  # 动作图标整圈旋转测试
├── action-spin.ts  # 动作图标整圈旋转纯逻辑
├── attention.test.ts  # 会话提醒状态测试
├── attention.ts  # 会话提醒状态逻辑
├── conversation-run.test.ts  # 会话运行分组测试
├── conversation-run.ts  # 会话运行分组和输出拆分
├── conversation.test.ts  # 会话事件聚合测试
├── conversation.ts  # 会话事件流式聚合逻辑
├── loading.test.ts  # 延迟显示和最短显示测试
├── loading.ts  # 延迟显示和最短显示控制器
├── presets.test.ts  # Agent 预设状态测试
├── presets.ts  # Agent 预设状态逻辑
├── prompt-attachments.test.ts  # 输入区附件状态测试
├── prompt-attachments.ts  # 输入区附件去重和消息组装逻辑
├── scrollbar.test.ts  # 滚动条状态测试
├── scrollbar.ts  # 滚动条尺寸和位置计算逻辑
├── sessions.test.ts  # 会话状态逻辑测试
├── sessions.ts  # 会话状态、排序、搜索和状态文字
├── sidebar.test.ts  # 侧栏状态测试
├── sidebar.ts  # 侧栏宽度和折叠状态逻辑
├── slash-commands.test.ts  # 斜杠命令状态测试
├── slash-commands.ts  # GUI 斜杠命令、查询解析、过滤和命令文本移除逻辑
├── studio-settings.test.ts  # Pi Studio 设置迁移测试
├── studio-settings.ts  # Pi Studio 设置解析、迁移和兼容格式逻辑
├── terminal.test.ts  # 终端设置状态测试
├── terminal.ts  # 终端设置解析和校验逻辑
├── theme.test.ts  # 主题状态逻辑测试
├── theme.ts  # 主题状态与解析逻辑
├── thinking-level.test.ts  # 思考强度滑块换算测试
├── thinking-level.ts  # 思考强度档位与滑块位置换算逻辑
├── tool-activity.test.ts  # 工具活动分组测试
├── tool-activity.ts  # 连续工具调用分组逻辑
├── tool-codemode.test.ts  # codemode 卡片解析测试
├── tool-codemode.ts  # codemode 脚本预览、嵌套调用和输出解析逻辑
├── tool-display-settings.test.ts  # 工具展开设置测试
├── tool-display-settings.ts  # 工具展开设置解析和保存格式
├── tool-file-change.test.ts  # 工具文件变更测试
└── tool-file-change.ts  # write 和 edit 参数的文件变更解析逻辑
```
