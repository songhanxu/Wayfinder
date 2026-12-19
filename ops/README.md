# 路书部署和恢复

使用 Docker Compose v2。路书（Wayfinder）独立运行在 `/root/Wayfinder`（与 `/root/WiseInvest`、`/root/StudyPal` 同级），端口仅绑定本机 `127.0.0.1:8787`，并通过共享 Docker 网络 `app_gateway` 复用 `/root/WiseInvest` 的 Nginx。以下服务器命令按 root 用户编写。先在预发布环境验证容器构建和挂载，再安排公网切换。

## 审核期间可准备的内容

在服务器克隆仓库并按以下步骤启动。更新时保留已存在的 `.env`、`data/`。

```bash
git clone https://github.com/songhanxu/Wayfinder.git /root/Wayfinder
cd /root/Wayfinder
test -f .env || install -m 600 .env.example .env
nano .env
bash ops/deploy.sh
docker compose ps
curl -fsS http://127.0.0.1:8787/health
```

脚本构建镜像，发现已有数据库时先在线备份，再更新路书并检查 `/health`。新建 `data/` 时使用容器 UID 1000 和权限 700。容器仅监听本机 `127.0.0.1:8787` 并加入共享网络 `app_gateway`，不对外暴露端口。此步骤不重启慧投，不修改 DNS。

- 填写 OPERATOR_NAME、CONTACT_EMAIL，核对隐私政策和用户协议中的实际处理方式。审核通过后将路书自己的完整备案号写入 ICP_NUMBER，重新运行部署脚本。
- 短信需配置 TENCENT_SECRET_ID、TENCENT_SECRET_KEY、SMS_SDK_APP_ID、SMS_SIGN_NAME 和 SMS_TEMPLATE_ID。模板参数依次为验证码和有效分钟数。请用自己的号码测试。REVIEW_PHONE 和 REVIEW_CODE 默认留空，如有审核需要仅临时用于独立测试账号，审核结束后移除并重建容器。
- 云端模型可留空。启用时核对 LLM_PROVIDER、LLM_BASE_URL、LLM_MODEL、LLM_API_KEY，按实际情况填 AI_REGISTRATION。默认访客每天 5 次、注册账号 30 次，全站 500 次，每次外部模型请求计一次，失败也计次。按北京时间重置。全站同时最多 4 次，每个账号 1 次。Token 阈值依据模型返回的用量累计，可能有延迟或漏报，费用上限另在服务商侧设置。

## 审核完成后再开放入口

1. 准备 lushu.space 和 api.lushu.space 的 DNS、HTTPS 证书及私钥。两条 A 记录指向同一台服务器。此配置只启用这两个域名，不配置 www 的 HTTPS。文件置于 /home/ubuntu/ssl/lushu.space/，文件名为 lushu.space_bundle.pem、lushu.space.key、api.lushu.space_bundle.pem、api.lushu.space.key，私钥仅限管理员读取。
2. 确认慧投仍使用 /root/WiseInvest/docker-compose.yml 和 nginx/nginx.conf，记录原有容器、网络和挂载。旧生活随笔站保持关闭。不要同时启用慧投的 LUSHU_SITE=on。
3. 检查配置。脚本在路书 ops/runtime 生成合并配置，调用一次性 Nginx 容器检查语法，不会替换运行中的入口。

```bash
cd /root/Wayfinder
bash ops/gateway.sh check
```

4. 核对配置后选低峰期执行下列操作。apply 会重建共享 Nginx，两个站点可能短暂中断。脚本在服务器本机校验证书和健康接口，随后还需从外网核对真实 DNS。

```bash
bash ops/gateway.sh apply
curl -fsS https://lushu.space/health
curl -fsS https://api.lushu.space/health
curl -fsS https://hanxusong.asia/health
```

核对官网备案号、/app/、/records.html、/legal/privacy.html 和 /legal/terms.html。无登录凭证时 /api/state 应返回 401。使用两个设备验证登录隔离和退出，检查关闭 AI 后不再发起外部调用。

单独更新路书通常只需运行 deploy.sh。更新网关配置、证书或用慧投原脚本重建 Nginx 后，重新执行 gateway.sh check 和 apply。慧投原脚本不会自动加载路书的 Compose 覆盖文件。若切换失败，使用慧投原配置恢复入口，保持 LUSHU_SITE=off。

```bash
cd /root/WiseInvest
LUSHU_SITE=off docker compose -f docker-compose.yml up -d --no-deps --force-recreate nginx
curl -fsS https://hanxusong.asia/health
```

## 备份与恢复

在服务器 root 的 crontab 中添加下面一行，每日按服务器时间执行。部署脚本不自动安装定时任务。第一次手动运行并检查备份目录，后续监控日志和磁盘空间。

```cron
20 3 * * * cd /root/Wayfinder && docker compose exec -T lushu bash ops/backup.sh >> /var/log/lushu-backup.log 2>&1
```

备份使用 SQLite 在线快照，校验后压缩，data/backups/ 保留最近 30 份。另行设置加密异机备份及相同的保留策略。同机副本无法应对整机损坏。恢复演练使用全新目标名，脚本拒绝覆盖现有文件。

```bash
cd /root/Wayfinder
docker compose exec -T lushu bash ops/backup.sh
ls -lt data/backups/
# 将文件名替换为要验证的实际备份
docker compose run --rm --no-deps lushu bash ops/restore.sh data/backups/文件名.db.gz data/verify.db
```

真实恢复前暂停写入，核对恢复点，先备份当前库，再停止路书容器。把原库及其 -wal、-shm 文件一起移到独立受保护目录。将验证通过的新库放到 data/lushu.db，确认 UID 1000 可读写。脚本会在恢复副本中清除旧会话、验证码和云端 AI 授权，原始压缩包保持不变。核对恢复点以后的注销与撤权记录，完成检查后再重启和开放入口。如需回退代码，使用匹配的旧部署包和数据库版本。
