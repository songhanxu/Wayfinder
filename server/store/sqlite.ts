// SQLite 连接与表结构迁移。用 Node 内置的 node:sqlite，不引入依赖。
// 库文件默认在 data/lushu.db（可用 DB_FILE 指定），WAL 模式，开启外键约束。

import '../env.ts';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { MIGRATIONS } from './schema.ts';

/** 旧版 JSON 文件的位置（迁移用）；库文件默认放在它旁边 */
export const LEGACY_FILE = resolve(process.cwd(), process.env.DATA_FILE || 'data/db.json');
export const DB_FILE = resolve(process.cwd(), process.env.DB_FILE || (process.env.DATA_FILE ? LEGACY_FILE.replace(/\.json$/, '') + '.db' : 'data/lushu.db'));

let conn: DatabaseSync | null = null;

export function sql(): DatabaseSync {
  if (conn) return conn;
  mkdirSync(dirname(DB_FILE), { recursive: true });
  conn = new DatabaseSync(DB_FILE);
  conn.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;');
  migrate(conn);
  return conn;
}

function migrate(db: DatabaseSync) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
  const done = new Set((db.prepare('SELECT version FROM schema_migrations').all() as { version: number }[]).map((r) => r.version));
  for (const m of MIGRATIONS) {
    if (done.has(m.version)) continue;
    tx(db, () => {
      db.exec(m.sql);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(m.version, m.name, new Date().toISOString());
    });
  }
}

let depth = 0;

/** 在一个事务里执行；出错整体回滚。嵌套调用时并入外层事务 */
export function tx<T>(db: DatabaseSync, fn: () => T): T {
  if (depth > 0) return fn();
  db.exec('BEGIN IMMEDIATE');
  depth++;
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  } finally {
    depth--;
  }
}

export function setting(key: string): string | null {
  const r = sql().prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined;
  return r ? r.value : null;
}

export function setSetting(key: string, value: string) {
  sql().prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}
