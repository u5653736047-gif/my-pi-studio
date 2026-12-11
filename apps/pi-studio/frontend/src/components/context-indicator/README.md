# `apps/pi-studio/frontend/src/components/context-indicator`

保存上下文占用指示器组件。

组件显示一个不带数字的圆环。圆环放在输入区底栏的模型选择器和发送按钮之间。
圆环悬停或键盘聚焦时，浮层在圆环上方展开。浮层显示上下文占比、已用和剩余 token、缓存命中率、平均速率和 token 明细。
会话还没有指标时组件整体隐藏。

本目录树只列出当前目录中会上传到 GitHub 的直接内容。

```text
context-indicator/
├── README.md  # 当前目录说明
├── context-indicator.css  # 圆环和浮层样式
└── context-indicator.ts  # 圆环和浮层结构与指标渲染
```
