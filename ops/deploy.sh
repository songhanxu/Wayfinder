#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ -f .env ]] || { echo '请先根据 .env.example 准备 .env' >&2; exit 1; }
if ! docker compose version >/dev/null 2>&1; then
  echo '未检测到 docker compose 插件，正在自动安装 docker-compose-plugin...'
  if command -v apt-get >/dev/null 2>&1; then
    apt-get update && apt-get install -y docker-compose-plugin
  else
    echo '请先手动安装 Docker Compose v2 插件' >&2
    exit 1
  fi
fi
docker compose version >/dev/null
if [[ ! -d data ]]; then install -d -m 700 -o 1000 -g 1000 data; fi
docker network inspect app_gateway >/dev/null 2>&1 || docker network create app_gateway
docker compose config --quiet
docker compose build lushu
if [[ -s data/lushu.db ]]; then
  docker compose run --rm --no-deps lushu bash ops/backup.sh
fi
docker compose up -d --no-deps lushu
for attempt in {1..20}; do
  if docker compose exec -T lushu node -e "fetch('http://127.0.0.1:8787/health').then(r=>process.exit(r.ok?0:1))" 2>/dev/null; then
    echo '路书容器已就绪，未更改公网入口'
    exit 0
  fi
  sleep 1
done
echo '路书健康检查失败，请查看 docker compose logs lushu' >&2
exit 1
