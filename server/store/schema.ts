// 表结构。只追加新的迁移，不要修改已上线的迁移。
//
// 账户：users（账户）→ user_identities（登录方式：手机号/邮箱/密码/微信/Apple）→ sessions（登录态）
//       verification_codes（短信/邮件验证码）
// 数据：每个账户有两个数据空间 spaces：main（自己的数据）和 demo（示例数据），互不影响。
//       所有业务表都以 (space_id, id) 为主键，同一份示例数据可以放进不同用户的空间。

export const MIGRATIONS: { version: number; name: string; sql: string }[] = [
  {
    version: 1,
    name: 'accounts and user data',
    sql: `
CREATE TABLE app_settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- ---------- 账户 ----------

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled', 'deleted')),
  -- 当前看的是自己的数据还是示例
  active_space  TEXT NOT NULL DEFAULT 'main' CHECK (active_space IN ('main', 'demo')),
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  last_login_at TEXT,
  deleted_at    TEXT
);

-- 一个账户可以绑定多种登录方式；同一个手机号/邮箱/微信只能属于一个账户
CREATE TABLE user_identities (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider     TEXT NOT NULL CHECK (provider IN ('phone', 'email', 'password', 'wechat', 'wechat_mp', 'apple')),
  -- 手机号（E.164）、小写邮箱、用户名、微信 unionid/openid、Apple sub
  identifier   TEXT NOT NULL,
  -- 密码登录：scrypt 哈希；其他方式为空
  secret_hash  TEXT,
  -- 第三方返回的昵称、头像等
  meta         TEXT,
  verified_at  TEXT,
  created_at   TEXT NOT NULL,
  last_used_at TEXT,
  UNIQUE (provider, identifier)
);
CREATE INDEX idx_identities_user ON user_identities(user_id);

-- 登录态：只存 token 的 SHA-256，泄露数据库也拿不到可用的 token
CREATE TABLE sessions (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   TEXT NOT NULL UNIQUE,
  client       TEXT,
  ip           TEXT,
  created_at   TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  revoked_at   TEXT
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE verification_codes (
  id          TEXT PRIMARY KEY,
  target      TEXT NOT NULL,
  purpose     TEXT NOT NULL CHECK (purpose IN ('login', 'bind', 'reset_password')),
  code_hash   TEXT NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  consumed_at TEXT
);
CREATE INDEX idx_codes_target ON verification_codes(target, purpose);

-- ---------- 数据空间 ----------

CREATE TABLE spaces (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('main', 'demo')),
  last_scan  TEXT,
  -- 最近一次聊天改计划前的快照，用于“撤销”
  plan_undo  TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, kind)
);

-- 以下每张表都有 extra 列：类型里新增、还没建列的字段先放这里，保证读写不丢数据。
-- sort 保存在原数组里的顺序。JSON 列存数组或对象。

CREATE TABLE profiles (
  space_id         TEXT PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE,
  name             TEXT NOT NULL DEFAULT '',
  age              REAL,
  occupation       TEXT,
  education        TEXT,
  years_exp        REAL,
  skills           TEXT,
  weekly_hours     REAL,
  annual_income    REAL,
  assets           REAL,
  monthly_expense  REAL,
  risk_preference  TEXT,
  priorities       TEXT,
  perm_use_journal INTEGER,
  perm_use_finance INTEGER,
  perm_proactive   INTEGER,
  extra            TEXT
);

CREATE TABLE goals (
  space_id      TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  id            TEXT NOT NULL,
  sort          INTEGER NOT NULL,
  title         TEXT NOT NULL,
  why           TEXT,
  horizon       TEXT,
  deadline      TEXT NOT NULL,
  deadline_type TEXT,
  status        TEXT NOT NULL,
  weekly_hours  REAL,
  created_at    TEXT,
  feasibility   TEXT,
  keywords      TEXT,
  extra         TEXT,
  PRIMARY KEY (space_id, id)
);
CREATE INDEX idx_goals_status ON goals(space_id, status);

CREATE TABLE milestones (
  space_id   TEXT NOT NULL,
  goal_id    TEXT NOT NULL,
  id         TEXT NOT NULL,
  sort       INTEGER NOT NULL,
  title      TEXT NOT NULL,
  level      TEXT,
  start_date TEXT,
  end_date   TEXT,
  extra      TEXT,
  PRIMARY KEY (space_id, id),
  FOREIGN KEY (space_id, goal_id) REFERENCES goals(space_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_milestones_goal ON milestones(space_id, goal_id);

CREATE TABLE tasks (
  space_id       TEXT NOT NULL,
  goal_id        TEXT NOT NULL,
  id             TEXT NOT NULL,
  sort           INTEGER NOT NULL,
  milestone_id   TEXT,
  title          TEXT NOT NULL,
  due            TEXT NOT NULL,
  estimate_hours REAL,
  status         TEXT NOT NULL,
  done_at        TEXT,
  evidence       TEXT,
  reason         TEXT,
  reason_note    TEXT,
  rescheduled    INTEGER,
  dropped        INTEGER,
  extra          TEXT,
  PRIMARY KEY (space_id, id),
  FOREIGN KEY (space_id, goal_id) REFERENCES goals(space_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_tasks_goal ON tasks(space_id, goal_id);
CREATE INDEX idx_tasks_due ON tasks(space_id, due);

CREATE TABLE adjustments (
  space_id   TEXT NOT NULL,
  goal_id    TEXT NOT NULL,
  id         TEXT NOT NULL,
  sort       INTEGER NOT NULL,
  created_at TEXT,
  trigger    TEXT,
  cause      TEXT,
  diagnosis  TEXT,
  proposal   TEXT,
  status     TEXT NOT NULL,
  extra      TEXT,
  PRIMARY KEY (space_id, id),
  FOREIGN KEY (space_id, goal_id) REFERENCES goals(space_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_adjustments_goal ON adjustments(space_id, goal_id);

CREATE TABLE habits (
  space_id   TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  id         TEXT NOT NULL,
  sort       INTEGER NOT NULL,
  title      TEXT NOT NULL,
  cue        TEXT,
  target     TEXT,
  goal_id    TEXT,
  created_at TEXT,
  redesigns  TEXT,
  extra      TEXT,
  PRIMARY KEY (space_id, id)
);

-- 一个习惯每天最多一条记录
CREATE TABLE habit_logs (
  space_id   TEXT NOT NULL,
  habit_id   TEXT NOT NULL,
  date       TEXT NOT NULL,
  sort       INTEGER NOT NULL,
  done       INTEGER NOT NULL,
  value      TEXT,
  note       TEXT,
  source     TEXT,
  journal_id TEXT,
  extra      TEXT,
  PRIMARY KEY (space_id, habit_id, date),
  FOREIGN KEY (space_id, habit_id) REFERENCES habits(space_id, id) ON DELETE CASCADE
);

CREATE TABLE journals (
  space_id          TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  id                TEXT NOT NULL,
  sort              INTEGER NOT NULL,
  date              TEXT NOT NULL,
  summary           TEXT,
  mood              INTEGER,
  mood_label        TEXT,
  stress            INTEGER,
  stress_sources    TEXT,
  sleep             TEXT,
  events            TEXT,
  messages          TEXT,
  task_updates      TEXT,
  habit_updates     TEXT,
  memory_candidates TEXT,
  tags              TEXT,
  extra             TEXT,
  PRIMARY KEY (space_id, id)
);
CREATE INDEX idx_journals_date ON journals(space_id, date);

CREATE TABLE memories (
  space_id   TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  id         TEXT NOT NULL,
  sort       INTEGER NOT NULL,
  category   TEXT NOT NULL,
  content    TEXT NOT NULL,
  source     TEXT,
  source_id  TEXT,
  created_at TEXT,
  ai_usable  INTEGER NOT NULL DEFAULT 1,
  extra      TEXT,
  PRIMARY KEY (space_id, id)
);

CREATE TABLE insights (
  space_id   TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  id         TEXT NOT NULL,
  sort       INTEGER NOT NULL,
  key        TEXT,
  kind       TEXT,
  severity   TEXT,
  title      TEXT,
  body       TEXT,
  evidence   TEXT,
  action     TEXT,
  created_at TEXT,
  updated_at TEXT,
  status     TEXT NOT NULL,
  extra      TEXT,
  PRIMARY KEY (space_id, id)
);
CREATE INDEX idx_insights_status ON insights(space_id, status);

CREATE TABLE reports (
  space_id        TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  id              TEXT NOT NULL,
  sort            INTEGER NOT NULL,
  goal_id         TEXT,
  created_at      TEXT,
  from_date       TEXT,
  to_date         TEXT,
  completion_rate REAL,
  overall_rate    REAL,
  expected_rate   REAL,
  adjusted_count  INTEGER,
  done_count      INTEGER,
  total_count     INTEGER,
  achievements    TEXT,
  obstacles       TEXT,
  gap             TEXT,
  suggestions     TEXT,
  quotes          TEXT,
  extra           TEXT,
  PRIMARY KEY (space_id, id)
);

CREATE TABLE coach_sessions (
  space_id    TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  id          TEXT NOT NULL,
  sort        INTEGER NOT NULL,
  scenario_id TEXT,
  title       TEXT,
  messages    TEXT,
  evaluation  TEXT,
  overall     REAL,
  created_at  TEXT,
  extra       TEXT,
  PRIMARY KEY (space_id, id)
);
`,
  },
  {
    version: 2,
    name: 'anonymous devices and privacy consent',
    sql: `
-- 还没登录的设备各自有一个匿名账户，换手机登录时把原来的数据一起带走
ALTER TABLE users ADD COLUMN is_anonymous INTEGER NOT NULL DEFAULT 0;
-- 设备标识只存哈希
ALTER TABLE users ADD COLUMN device_hash TEXT;
ALTER TABLE users ADD COLUMN privacy_accepted_at TEXT;
ALTER TABLE users ADD COLUMN privacy_version TEXT;
CREATE UNIQUE INDEX idx_users_device ON users(device_hash) WHERE device_hash IS NOT NULL;
`,
  },
  {
    version: 3,
    name: 'AI consent and daily budgets',
    sql: `
ALTER TABLE users ADD COLUMN ai_consent TEXT;
ALTER TABLE users ADD COLUMN ai_consent_at TEXT;
CREATE TABLE ai_usage (
  day TEXT NOT NULL, scope TEXT NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0, tokens INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(day, scope)
);
CREATE TRIGGER forget_ai_usage AFTER DELETE ON users
BEGIN DELETE FROM ai_usage WHERE scope=OLD.id; END;
`,
  },
  {
    version: 4,
    name: 'user roles',
    sql: `
ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin'));
UPDATE users
SET role = 'admin'
WHERE id IN (
  SELECT user_id FROM user_identities WHERE provider = 'password' AND lower(identifier) = 'hanxusong'
);
`,
  },
  {
    version: 5,
    name: 'cloud chat drafts',
    sql: `
CREATE TABLE chat_drafts (
  space_id   TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  day        TEXT NOT NULL,
  messages   TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (space_id, day)
);
`,
  },
  {
    version: 6, name: 'plan previews and undo history',
    sql: `
CREATE TABLE plan_changes (
  id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  created INTEGER NOT NULL, applied INTEGER, payload TEXT NOT NULL
);
CREATE INDEX plan_changes_space ON plan_changes(space_id,applied);
`,
  },
  {
    version: 7, name: 'single use account recovery',
    sql: 'CREATE TABLE recovery_codes (user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, digest TEXT NOT NULL);',
  },
];
