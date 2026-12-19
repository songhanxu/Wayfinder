#!/usr/bin/env bash
set -euo pipefail
umask 077
DIR="${LUSHU_DIR:-/srv/lushu}"
DB="${DB_FILE:-$DIR/data/lushu.db}"
OUT="${BACKUP_DIR:-$DIR/data/backups}"
[[ -s "$DB" ]] || { echo "数据库不存在，取消备份" >&2; exit 1; }
mkdir -p "$OUT"
tmp=$(mktemp -d "$OUT/.snapshot.XXXXXXXX")
trap 'rm -f "$tmp/copy.db" "$tmp/copy.db.gz" "$tmp/copy.db-shm" "$tmp/copy.db-wal"; rmdir "$tmp"' EXIT
node --experimental-sqlite --no-warnings - "$DB" "$tmp/copy.db" <<'NODE'
const {DatabaseSync} = require('node:sqlite');
const db = new DatabaseSync(process.argv[2], {readOnly:true});
db.exec('PRAGMA busy_timeout = 5000');
db.prepare('VACUUM INTO ?').run(process.argv[3]);
db.close();
const copy = new DatabaseSync(process.argv[3], {readOnly:true});
if (copy.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw Error('校验失败');
copy.prepare('SELECT 1 FROM users LIMIT 1').get();
copy.close();
NODE
gzip "$tmp/copy.db"
target="$OUT/lushu-$(date +%Y%m%d-%H%M%S)-${tmp##*.}.db.gz"
mv "$tmp/copy.db.gz" "$target"
printf '%s\n' "$target"
node - "$OUT" "$target" <<'NODE'
const fs = require('node:fs'), path = require('node:path');
const dir = process.argv[2];
const files = fs.readdirSync(dir).filter(f=>/^lushu-\d{8}-\d{6}(-\w+)?\.db\.gz$/.test(f) && path.join(dir,f)!==process.argv[3]);
for (const f of files.sort().slice(0,-29)) fs.unlinkSync(path.join(dir, f));
NODE
