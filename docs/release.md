# 版本与发布

## 日常开发

1. 从最新的 `main` 新建分支。安装 Node 22.18 或更高版本，执行 `npm ci`。
2. 功能、修复、依赖和部署更改运行 `npm run changeset`，选 patch、minor 或 major，并写简洁的中文更新说明。文档、测试和内部 CI 调整可省略。不要手动修改版本或删除尚未发布的说明。
3. PR 由 `CI` 检查代码格式、服务端测试、生产构建、Chromium、Compose 配置、容器安装、重建与恢复、工作流、脚本及版本规则。`validate` 通过后才可合并。安全组、真实相册、服务器口令和镜像推送凭据均不参与 PR 检查。
4. `main` 上 CI 通过后，`Version Packages` 从未发布的 changeset 创建或更新版本 PR。核对版本和 `CHANGELOG.md`，确认本次需要上线时再合并。普通合并不会推进 `stable`。

## GitHub 设置

启用 Actions，默认令牌只读，允许工作流发起 PR。仓库规则见 [保护 main 的配置](../.github/rulesets/main.json)。版本 PR 使用 `GITHUB_TOKEN` 时，GitHub 可能提示仓库管理员批准该 PR 的 CI。需要免审批时，可配置仅允许此仓库读写 Contents 和 Pull requests 的 `CHANGESETS_TOKEN`。工作流在原仓库的主分支执行，PR 检查不读取该密钥。

## 发布、重试与升级

- 合并本仓库的 `changeset-release/main` 后，等待主分支 CI。发布任务核对合并来源和最新提交，重算版本差异，跑生产依赖审计、移动 WebKit 和公开 HEIC 样片。样片下载到临时目录，按固定版本和 Git 对象 ID 校验。定期扩展检查也覆盖移动端和镜像扫描。
- Linux amd64 镜像从同一候选生成。通过全新安装、从上一版摘要升级、恢复测试数据、原图读回和 Grype 检查后，发布至 `ghcr.io/castor6/stack`。先写 `sha-<完整提交>` 和 `v<版本>`，再创建包含 `image-digest.txt` 的 GitHub Release，最后推进 `stable`。应用包保留 `private: true`，防止意外发布到 npm。
- 首次发布后单独确认 GHCR 包的可见性。私有包需要在服务器单独配置只读拉取凭据。公开源码与公开容器是两种独立设置。任何部署参数、证书密钥、账号和照片都不能进入镜像。
- 失败时查看具体检查，修复外部问题后重跑对应工作流。手动触发 `Publish Release` 只接受当前主分支头为已合并版本 PR 的情形。已有 SHA 镜像时直接复用，拒绝用不同内容覆盖已有固定标签。后续主分支已有其他提交时，通过新的版本 PR 发布。
- GitHub Actions 成功只确认镜像已发布，主机部署状态以主机更新器和 HTTPS 验收为准。
