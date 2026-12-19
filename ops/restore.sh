#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ $# == 2 && -s "$1" && ! -e "$2" && ! -L "$2" ]] || { echo '用法：bash ops/restore.sh 备份.db.gz 全新目标.db' >&2; exit 1; }
temp=$(mktemp "$2.XXXXXXXX")
trap 'rm -f "$temp" "$temp-wal" "$temp-shm"' EXIT
gzip -dc "$1" > "$temp"
node --experimental-sqlite --no-warnings - "$temp" <<'NODE'
const {DatabaseSync} = require('node:sqlite');
const db = new DatabaseSync(process.argv[2]);
if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
    db.prepare('PRAGMA foreign_key_check').get()) throw Error('备份校验失败');
db.prepare('SELECT 1 FROM users LIMIT 1').get();
// 只清理临时副本，避免恢复时重新激活旧登录、验证码和云端授权。
db.exec('PRAGMA journal_mode=DELETE; BEGIN IMMEDIATE; DELETE FROM sessions; DELETE FROM verification_codes;');
if (db.prepare('PRAGMA table_info(users)').all().some(c => c.name === 'ai_consent')) {
  db.exec('UPDATE users SET ai_consent=NULL, ai_consent_at=NULL');
}
db.exec('COMMIT');
db.close();
NODE
ln "$temp" "$2"
printf '校验通过，已恢复到 %s\n' "$2"
