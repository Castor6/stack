# Stack 开发规范

## 分支与提交

- 所有改动（包括文档）都从最新的 `main` 新建主题分支，通过面向 `main` 的 PR 合并。每个 PR 聚焦一个主题。
- 每个会话首次准备提交时，运行 `./scripts/install-git-hooks.sh`。如检测到自定义 Git Hooks，保留原有配置，核对现有 `pre-commit` 是否调用 `.githooks/pre-commit` 并传递失败状态。
- 暂存后运行 `./.githooks/pre-commit`。它会执行 `git diff --cached --check`，并检查暂存的 Changeset 包名、版本级别和说明。修复后重新暂存并复查，不要绕过钩子。
- 推送普通 PR 前，更新 `origin/main`，在仓库根目录检查整个分支已提交的差异。

```sh
git fetch origin main
git diff --check origin/main...HEAD
bash scripts/release-check.sh "$(git merge-base origin/main HEAD)" HEAD
```

## 版本管理

- 功能、修复、依赖和部署改动需在仓库根目录运行 `npm run changeset`，为 `stack` 新增一份 `.changeset/*.md`。选择 `patch`、`minor` 或 `major`，用简洁的中文说明用户能感知的变化。纯文档、测试和内部 CI 调整可省略。
- 只有自动生成的 `Version Packages` PR 可以更新 `package.json` 和 `package-lock.json` 中的项目版本号、修改 `CHANGELOG.md` 或移除已汇总的 Changeset。详见[版本与发布](docs/release.md)。

## 本地开发

- 修改应用代码后，Agent 在本地运行 `npm test` 和 `npm run build`。构建已包含类型检查。
- 保留 Playwright 供 Agent 按需复测。涉及界面或用户操作流程时，先构建，再选跑与改动相关的用例。日常开发无需跑全量 E2E。
- 本地运行 Playwright 时使用默认的 `chromium` 项目和 Chromium Headless Shell，避免打扰 macOS 程序坞。缺少对应版本时运行 `npx playwright install --only-shell chromium`。例如，修改菜单或弹窗后运行 `npm run test:e2e -- tests/panels.spec.ts`。
- 仅在用户明确要求时才启动完整浏览器。日常复测排除会启动完整浏览器恢复标签页的 `tests/restore.spec.ts`，交付时说明因需要完整浏览器而未运行的相关用例。
- 自动化测试使用临时数据库和照片目录，避免读写用户的真实相册。交付时说明已验证的流程和未覆盖的部分，用户在本地做最终的视觉和使用体验验收。

## GitHub Actions

- 保留脚本测试、类型检查和生产构建。普通 PR、版本 PR、`main`、定时检查和正式发布均不运行 Playwright。
- Docker 镜像构建、容器冒烟测试和部署验证交给 GitHub Actions。日常本地开发无需安装 Docker 或重复运行这些检查。

## 生产运维

- 生产排障、部署或服务器维护前，先读仓库根目录的 `LOCAL_OPS.md`。若文件缺失，向用户确认维护说明的位置。按文件指明的路径操作，避免全盘搜索。
- `LOCAL_OPS.md` 已由 `.gitignore` 排除，仅保留在本地。不要将私有路径、服务器地址或凭据写入提交、PR 或任务记录。
