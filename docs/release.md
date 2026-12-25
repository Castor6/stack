# 版本与发布

## 日常开发

1. 从最新的 `main` 新建分支。安装 Node 22.18 或更高版本，执行 `npm ci`。
2. 功能、修复、依赖和部署更改运行 `npm run changeset`，选 patch、minor 或 major，并写简洁的中文更新说明。文档、测试和内部 CI 调整可省略。不要手动修改版本或删除尚未发布的说明。
3. PR 由 `CI` 检查代码格式、服务端测试、类型、生产构建、Compose 配置、容器安装、重建与恢复、工作流、脚本及版本规则。`validate` 通过后才可合并。安全组、真实相册、服务器口令和镜像推送凭据均不参与 PR 检查。
4. `main` 上 CI 通过后，`Version Packages` 从未发布的 changeset 创建或更新版本 PR。核对版本和 `CHANGELOG.md`，确认本次需要上线时再合并。普通合并不会推进 `stable`。

## GitHub 设置

启用 Actions，默认令牌只读，允许工作流发起 PR。仓库规则见 [保护 main 的配置](../.github/rulesets/main.json)。版本 PR 使用 `GITHUB_TOKEN` 时，GitHub 可能提示仓库管理员批准该 PR 的 CI。需要免审批时，可配置仅允许此仓库读写 Contents 和 Pull requests 的 `CHANGESETS_TOKEN`。工作流在原仓库的主分支执行，PR 检查不读取该密钥。

GHCR 固定使用 `ghcr.io/castor6/stack`，发布任务使用本次运行的 `GITHUB_TOKEN`。在 Stack 仓库的 Settings → Secrets and variables → Actions 单独配置 ACR。PR 测试只使用临时本地仓库。

| 类型 | 名称 | 用途 |
| --- | --- | --- |
| Variable | `ACR_REGISTRY` | 目标 ACR 的登录域名，省略协议和路径 |
| Variable | `ACR_IMAGE` | `命名空间/stack` 或带上述域名的完整仓库名，不含标签 |
| Secret | `ACR_USERNAME` | 能推送和拉取该仓库的 ACR 登录名 |
| Secret | `ACR_PASSWORD` | ACR 仓库专用密码。建议使用仅获该仓库推拉权限的发布账号 |

GHCR 与 ACR 的可见性独立。Stack 的 GHCR 公开，ACR 私有，服务器使用只读身份拉取。代码仓库、镜像和发布附件中不要写入生产地址、证书、密码或照片。

## 发布、重试与升级

- 合并本仓库的 `changeset-release/main` 后，等待主分支 CI。发布任务核对合并来源和最新提交，检查生产依赖和构建，并重算版本差异。每周的扩展检查也会审计生产依赖、验证构建并扫描镜像。浏览器验收在[本地按需进行](../README.md#开发与测试)，CI 和发布流程均不运行 Playwright。
- 只构建一份 Linux amd64 候选，按上一版 Release 的摘要从 GHCR 或 ACR 取得基线，检查全新安装、升级、数据恢复、原图读回与 Grype 扫描。候选保留 30 天，提交状态 `stack/registry-candidate` 记录摘要和对应的 artifact。重试复用已验证的候选，丢失或过期时停止，避免同一版本发布不同内容。应用包保留 `private: true`，防止意外发布到 npm。
- `stage_ghcr` 和 `stage_acr` 独立写入 `v<版本>` 和 `sha-<完整提交>`，并核对平台、来源、版本、提交和摘要。至少一个渠道成功才创建带 `image-digest.txt` 的正式 Release。随后分别推进成功渠道的 `stable`。单个渠道失败时，Actions 会保留失败记录，另一个成功渠道仍可上线。
- 修复外部问题后可重跑失败任务。手动触发 `Publish Release` 只接受当前主分支头为已合并版本 PR 的情形。如果正式版本已存在，优先按下方流程补传。服务器只跟踪[当前选择的镜像源](deployment.md#手动切换镜像源)，部署状态以主机检查和 HTTPS 验收为准。

## 向缺失的渠道补传

在 `main` 的 Actions → **Copy Published Image** → Run workflow 输入不带 v 的版本号，例如 `1.0.1`，再选择目标 `acr` 或 `ghcr`。工作流核对正式 Release、Git 标签和附件摘要，从可用渠道按摘要复制原镜像，保留已有固定标签。默认只补版本与提交标签。仅补传最新正式版本时可以勾选 `advance_stable`，并会检查目标的 `stable` 不倒退。补传与正式发布共享并发锁。若两边都缺少已记录的镜像，应恢复可信原件，不能重建同名版本。
