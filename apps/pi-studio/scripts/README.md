# `apps/pi-studio/scripts`

保存构建和发布辅助脚本。

```text
scripts/
├── README.md  # 当前目录说明
├── copy-pi-docs.ts  # 复制 Pi SDK 文档到 SDK 宿主目录
└── test-sidebar-layout.mjs  # 侧栏和会话滚动的浏览器回归检查
```

## `copy-pi-docs.ts`

Pi SDK 按 `pi-sdk-host.exe` 所在目录查找 `README.md`、`docs/` 和 `examples/`。构建宿主后运行该脚本，把当前锁定版本的 Pi 文档复制到 `resources/windows-amd64/bin/`，使原生 `<docs>` 提示段落指向有效文件。

这些复制出来的文件是构建产物，不提交到仓库。

## `test-sidebar-layout.mjs`

该脚本构建测试页面，并使用 Playwright 检查生产前端组件。
在应用目录运行 `bun run test:browser`。
检查范围和浏览器配置见 [`../frontend/tests/README.md`](../frontend/tests/README.md)。
