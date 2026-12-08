# 发布与自动更新

Pi Studio 使用 MyGo 内置的签名更新机制，通过 GitHub Releases 分发：

- 应用启动后 10 秒在后台检查一次新版本，之后每天检查一次。
- 有新版本时弹出更新窗口，显示发布说明，可立即安装、稍后提醒或跳过该版本。
- 用户可以在更新窗口或“设置 → 更新”中打开“自动下载并安装”，让更新在下次启动时生效。
- 更新包使用 Ed25519 签名。客户端只接受用编译进应用的公钥签名的更新。
- 优先下载增量更新，只传输版本之间变化的文件；增量失败时回退到完整包。

## 1. 准备签名密钥

首次发布前生成一次密钥对：

```sh
cd apps/pi-studio
PATH="/d/CODE/my-pi-studio/.tools/go/bin:$PATH" ./node_modules/.bin/mygo.exe keygen
```

它会把文件写到 `%APPDATA%\mygo\update-keys`（macOS/Linux 为配置目录下的 `mygo/update-keys`）：

- `mygo-update.key`：私钥。不要提交到仓库，备份到密码管理器。
- `mygo-update.pub`：公钥。已经写入 `mygo.config.ts` 的 `updates.publicKey`。

把私钥内容加入 GitHub 仓库机密：

```sh
gh secret set MYGO_UPDATER_PRIVATE_KEY < "$APPDATA/mygo/update-keys/mygo-update.key"
```

丢失私钥后，已安装的应用将再也无法验证新版本，只能让用户重新安装。不要把私钥打印到日志或提交到 Git。

## 2. 让发布仓库可被客户端读取

`mygo.config.ts` 当前配置为：

```ts
updates: {
  publicKey: "…",
  github: "u5653736047-gif/my-pi-studio",
  tagPrefix: "v",
}
```

已安装的应用检查更新时直接读取 GitHub Releases，不带 GitHub 令牌，因此这个仓库必须公开。当前仓库是私有的，需要二选一：

- 把 `u5653736047-gif/my-pi-studio` 改为公开仓库；或
- 新建一个公开的发布仓库（例如 `my-pi-studio-releases`），把 `updates.github` 指向它，并让工作流用有该仓库写权限的令牌上传。这样源码可以继续保持私有。

如果使用独立的发布仓库，需要把 `.github/workflows/release.yml` 中的 `GH_TOKEN` 换成有发布仓库 `contents: write` 权限的 PAT 机密，并相应调整草稿发布步骤的 `--repo`。

## 3. 发布新版本

1. 更新 `mygo.config.ts` 的 `version`，例如 `0.2.0`。
2. 在 `CHANGELOG.md` 添加对应章节：

   ```md
   ## 0.2.0 - 2026-01-15

   - 新增……
   ```

   这一节会成为更新窗口中的发布说明。

3. 提交并推送代码。
4. 创建并推送标签：

   ```sh
   git tag v0.2.0
   git push origin v0.2.0
   ```

5. GitHub Actions 会：
   - 创建 `v0.2.0` 草稿发布版本；
   - 在 Ubuntu 构建 `windows/amd64`；
   - 生成安装包、更新归档、增量更新和 `update-windows-amd64.json`；
   - 用 `MYGO_UPDATER_PRIVATE_KEY` 签名并上传到草稿。

6. 在 GitHub 上检查草稿中的文件和发布说明，然后发布。已安装的应用随后会检查到新版本。

工作流会检查标签是否等于 `v` + `mygo.config.ts` 的版本，版本不一致时构建失败。

## 4. 发布测试版

把 `mygo.config.ts` 的版本设为 `0.2.0-beta.1`，推送标签 `v0.2.0-beta.1`。在 GitHub 发布草稿时勾选“设为预发布版”（或使用 `gh release edit v0.2.0-beta.1 --draft=false --prerelease`）。

默认用户不会收到预发布版本。用户可以在“设置 → 更新 → 接收测试版”中打开测试版通道。关闭后不会降级，等正式版本号高于当前预发布版本时才会再次更新。

## 5. 用户看到的更新体验

- 后台检查发现新版本后自动打开更新窗口，并显示 `CHANGELOG.md` 中该版本的说明。
- “稍后提醒我”会在下一次检查时再提示；“跳过这个版本”不会再次提示该版本。
- 打开“以后自动下载并安装更新”后，后台检查会静默下载并安装，用户下次启动应用时生效。
- 开发构建和无法写入安装目录的构建会显示“当前构建不支持自动更新”，不会执行后台检查。

## 6. 验证更新链路

发布前可以本地检查配置和构建产物：

```sh
cd apps/pi-studio
PATH="/d/CODE/my-pi-studio/.tools/go/bin:/d/CODE/my-pi-studio/.tools/bun:$PATH" \
  MYGO_UPDATER_PRIVATE_KEY="$(cat "$APPDATA/mygo/update-keys/mygo-update.key")" \
  ../../.tools/bun/bun.exe run build
```

`build/windows-amd64` 中应出现：

- `pi-studio-setup-<version>-amd64.exe`
- `pi-studio-<version>-windows-amd64.tar.gz`
- 旧版本存在时生成的 `*-to-<version>-windows-amd64.delta`
- `update-windows-amd64.json`

发布后可以用安装版验证：等待后台检查，或打开“设置 → 更新 → 检查更新”。

## 7. 注意事项

- 客户端只接受用当前公钥签名的更新。轮换密钥意味着旧版本无法自动更新到新密钥签名的版本。
- GitHub API 对每个 IP 每小时有 60 次匿名请求限制。正常使用每天一次检查，不会接近限制。
- 更新会替换安装目录中的文件。Windows 使用当前用户安装目录 `%LOCALAPPDATA%\Programs`，因此不需要管理员权限。
- 代码签名（Windows SmartScreen、macOS 公证）与更新签名是两件事。更新签名保证更新来源可信；代码签名减少系统安全警告。正式分发前建议同时配置 Windows 代码签名。
