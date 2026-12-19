#!/usr/bin/env bash
# 在现有 Nginx 后面追加路书。默认只校验，显式 apply 才重建。
set -euo pipefail
cd "${WAYFINDER_DIR:-/root/Wayfinder}"
wise="${WISE_DIR:-/root/WiseInvest}"
case "${1:-check}" in check|apply) ;; *) echo '仅支持 check 或 apply' >&2; exit 1;; esac
for domain in lushu.space api.lushu.space; do
  for suffix in _bundle.pem .key; do
    test -s "/home/ubuntu/ssl/lushu.space/$domain$suffix" || { echo "请准备 $domain$suffix" >&2; exit 1; }
  done
done
mkdir -p ops/runtime
# 避免覆盖原配置和重复加载早期的静态站草稿。
awk '
  /include +\/etc\/nginx\/lushu\.conf;/ {next}
  {print}
  /include +\/etc\/nginx\/conf\.d\/\*\.conf;/ {
    print "    include /etc/nginx/lushu-site.inc;"
    count++
  }
  END {if(count != 1) exit 1}
' "$wise/nginx/nginx.conf" > ops/runtime/nginx.conf.new
mv ops/runtime/nginx.conf.new ops/runtime/nginx.conf
wise_compose() {
  (cd "$wise" && docker compose -f docker-compose.yml -f "${WAYFINDER_DIR:-/root/Wayfinder}/ops/wiseinvest.override.yaml" "$@")
}
docker compose exec -T lushu node -e "fetch('http://127.0.0.1:8787/health').then(r=>process.exit(r.ok?0:1))"
wise_compose run --rm --no-deps nginx nginx -t
if [[ "${1:-check}" == apply ]]; then
  docker compose exec -T lushu node -e '
    const missing=["OPERATOR_NAME","CONTACT_EMAIL","ICP_NUMBER"].filter(k=>!process.env[k]?.trim());
    if(missing.length) {console.error("请先填写路书环境变量并重新部署", missing.join(", "));process.exit(1)}
  '
  wise_compose up -d --no-deps --force-recreate nginx
  for domain in hanxusong.asia api.lushu.space lushu.space; do
    curl --retry 5 --retry-connrefused --max-time 10 --noproxy '*' --resolve "$domain:443:127.0.0.1" -fsS "https://$domain/health"
  done
fi
