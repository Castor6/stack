# 单机部署与恢复

适用于 Linux amd64，使用 Python 3.11+、Docker Engine 和 Compose v2、Nginx、curl、rsync 与 systemd。需要有权读取镜像的主机账号，以及客户端已信任、SAN 覆盖公网 IP 的 HTTPS 证书。仅将外部 HTTPS 端口加入安全组，应用端口绑定 `127.0.0.1`。同一 IP 的不同端口会共享 Cookie，务必让每个站点只把自己的 Cookie 传给后端。

## 首次安装

在服务器上按已审核的 Git 提交取得 `deploy` 目录。将 `compose.yaml`、`stack.nginx.conf.in`、`update.py` 安装在 `/opt/stack`，由 root 管理。将 [配置示例](../deploy/settings.example.json) 复制到 `/etc/stack/settings.json`，修改下列参数。生产地址及敏感文件只保存在服务器。

| 参数 | 要求 |
| --- | --- |
| `ip`、`public_port`、`port` | 例如外部 `https://192.0.2.1:10443/` 和后端 `127.0.0.1:3210`。公网、回环端口均需空闲 |
| `cert`、`key`、`ca` | Nginx 证书、私钥、curl 验证使用的 CA 证书路径。私有 CA 需预先在访问设备信任 |
| `uid`、`gid` | 为 Stack 创建专用不可登录的系统用户，使用其非零 UID 和 GID |
| `data` | 例如 `/srv/stack`。其下 `db` 存放 SQLite，`photos` 直接存放用随机编号命名的原图。预创建这两个目录，属主为专用用户、权限 0700。父目录由 root 管理 |
| `backup`、`keep` | 独立的本机恢复点目录，root 专用 0700。默认保留最近 3 份成功写完的快照，首次快照需要容纳全部原图。另备异地副本 |
| `repository` | 经审核的 GHCR 仓库，省略标签。若为私有包，预先在宿主机给 root 配置仅拉取权限 |

`/var/lib/stack-update` 由 root 持有，权限 0755，供 Nginx 探测维护标记，内部文件由更新器按 0600 创建。以 root 在空白站点操作，先确认配置文件路径未被其他应用占用。

```sh
install -d -m 0755 /var/lib/stack-update
touch /var/lib/stack-update/maintenance
python3 /opt/stack/update.py --nginx > /etc/nginx/conf.d/stack.conf
nginx -t && systemctl reload nginx
python3 /opt/stack/update.py --bootstrap
python3 /opt/stack/update.py --status
```

`--bootstrap` 只允许空目录，创建一次性初始账号 `stack`。在受信任的交互终端读取 `/var/lib/stack-update/initial-password`，不要通过公开日志、云助手回显或聊天传递。首次登录必须修改密码，更新器检测到密码已使用后删除该文件。如自行在容器中执行过交互式 `node dist/server/setup.js`，使用 `--init` 接管初始化完成的库。

确认公网 HTTPS、登录、上传、原图读取和私密保护均正常后，安装 `stack-update.service`、`stack-update.timer` 至 `/etc/systemd/system`，执行 `systemctl daemon-reload` 和 `systemctl enable --now stack-update.timer`。更新器独立运行，不更改其他服务。主机脚本、Nginx 和 Compose 由管理员单独按审核过的版本更新，应用镜像不会替换这些文件。

## 升级与故障处理

- 定时器每约 5 分钟检查一次，核对镜像摘要、平台、来源、提交、版本、运行容器和挂载。拒绝同版本替换、降级及上次失败的镜像。维护前检查空间，预留数据库和系统余量。
- 只有新版本才进入维护。验证 HTTPS 维护响应后停服，复制整个数据库目录与原图。相邻快照通过 rsync 硬链接复用未变更的原图，线上文件不和备份共享 inode。使用独立镜像摘要启动，检查 SQLite、外键、账号、相册关联、有效原图大小及抽样内容，核对前端和本机 HTTPS。
- 维护中升级失败时尝试还原旧数据库与原图，保留多出的未引用文件以供检查。恢复成功后才重新开放。若已开放写入，更新器不会自动覆盖新数据。旧镜像及本机恢复点不能取代异地备份。
- 使用 `journalctl -u stack-update.service -n 80 --no-pager` 与 `python3 /opt/stack/update.py --status` 检查。若存在 `pending.json`，先停 timer 并等 service 退出，确认维护标记有效且无新写入，核对上次事务和恢复点，再执行 `python3 /opt/stack/update.py --recover`。没有未完成事务时切勿盲目恢复。若恢复失败，保持维护状态，保留现场并修复原因。上线检查通过后恢复 timer。
- 容量会随原图、最近删除、备份、旧镜像增长。定期核对 `df -h`、`docker system df` 和恢复能力。只清理已确认不被当前应用或任何恢复点依赖的镜像，禁止对共享主机执行全局清理。
