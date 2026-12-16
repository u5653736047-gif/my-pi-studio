# `apps/pi-studio/frontend/src/components/loading`

加载态共用的界面基元。

```text
loading/
├── README.md  # 当前目录说明
├── loading.css  # spinner、骨架、行内错误和旋转样式
└── loading.ts  # spinner、骨架、行内错误、aria-busy 和动作图标旋转控制器
```

- `createSpinner` 画 12 到 16px 的环段，每 0.9 秒转一圈，降低动态效果时静止。
- `createSkeleton` 按给定尺寸画占位块，整组共用一条 320px 光带，每 1.2 秒扫过一次。
- `createInlineError` 把失败原因和可选的重试按钮留在发生处。
- `setRegionBusy` 给正在加载的区域设置 `aria-busy`。
- `createActionSpin` 让 sync、refresh 这类本身表示动作的图标整圈转动，至少一圈，结束时减速停在整圈。

延迟 300ms 显示和最短 500ms 显示由 `state/loading.ts` 的 `createDelayedFlag` 控制。
