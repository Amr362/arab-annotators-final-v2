// =============================================
// Arab Annotators - Database (SQLite via libsql)
// Replaces in-memory store with persistent storage
// =============================================
import { createClient } from '@libsql/client';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH   = process.env.DB_PATH || path.join(__dirname, '../data/annotators.db');

// Ensure data directory exists
import fs from 'fs';
const dataDir = path.dirname(DB_PATH);
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

const db = createClient({ url: `file:${DB_PATH}` });

// ── Schema Setup ─────────────────────────────
export async function initDB() {
  await db.executeMultiple(`
    CREATE TABLE IF NOT EXISTS tasks (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      title       TEXT    NOT NULL,
      description TEXT    DEFAULT '',
      status      TEXT    DEFAULT 'pending',
      assignedTo  TEXT    DEFAULT NULL,
      createdAt   TEXT    NOT NULL,
      updatedAt   TEXT    NOT NULL
    );

    CREATE TABLE IF NOT EXISTS task_files (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      taskId       INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      filename     TEXT    NOT NULL,
      originalName TEXT    NOT NULL,
      mimetype     TEXT    NOT NULL,
      size         INTEGER NOT NULL,
      url          TEXT    NOT NULL,
      textContent  TEXT    DEFAULT NULL,
      uploadedAt   TEXT    NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_logs (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      taskId    INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      role      TEXT    NOT NULL,
      content   TEXT    NOT NULL,
      timestamp TEXT    NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_tasks_status   ON tasks(status);
    CREATE INDEX IF NOT EXISTS idx_files_taskId   ON task_files(taskId);
    CREATE INDEX IF NOT EXISTS idx_logs_taskId    ON ai_logs(taskId);

    CREATE TABLE IF NOT EXISTS notifications (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      userId     TEXT    NOT NULL,
      type       TEXT    NOT NULL,
      title      TEXT    NOT NULL,
      body       TEXT    DEFAULT '',
      taskId     TEXT    DEFAULT NULL,
      isRead     INTEGER DEFAULT 0,
      createdAt  TEXT    NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_notif_userId ON notifications(userId);
    CREATE INDEX IF NOT EXISTS idx_notif_isRead ON notifications(isRead);

    CREATE TABLE IF NOT EXISTS users (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      username    TEXT    NOT NULL UNIQUE,
      password    TEXT    NOT NULL,
      displayName TEXT    DEFAULT '',
      email       TEXT    DEFAULT '',
      role        TEXT    DEFAULT 'tasker',
      isActive    INTEGER DEFAULT 1,
      createdAt   TEXT    NOT NULL,
      lastLogin   TEXT    DEFAULT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);

    CREATE TABLE IF NOT EXISTS annotation_items (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      taskId      INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      content     TEXT    NOT NULL,
      type        TEXT    DEFAULT 'classification',
      labels      TEXT    DEFAULT '[]',
      metadata    TEXT    DEFAULT '{}',
      sortOrder   INTEGER DEFAULT 0,
      createdAt   TEXT    NOT NULL
    );

    CREATE TABLE IF NOT EXISTS annotations (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      itemId      INTEGER NOT NULL REFERENCES annotation_items(id) ON DELETE CASCADE,
      taskId      INTEGER NOT NULL,
      label       TEXT    NOT NULL,
      note        TEXT    DEFAULT '',
      annotator   TEXT    DEFAULT 'admin',
      createdAt   TEXT    NOT NULL,
      updatedAt   TEXT    NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_items_taskId ON annotation_items(taskId);
    CREATE INDEX IF NOT EXISTS idx_annot_itemId ON annotations(itemId);
    CREATE INDEX IF NOT EXISTS idx_annot_taskId ON annotations(taskId);
  `);

  console.log(`✅ Database ready: ${DB_PATH}`);
}

// ── Helper: attach files + logs to task row ──
async function hydrate(taskRow) {
  if (!taskRow) return null;
  const task = { ...taskRow };

  const files = await db.execute({
    sql:  'SELECT * FROM task_files WHERE taskId = ? ORDER BY uploadedAt ASC',
    args: [task.id],
  });
  const logs = await db.execute({
    sql:  'SELECT * FROM ai_logs WHERE taskId = ? ORDER BY timestamp ASC',
    args: [task.id],
  });

  task.id      = String(task.id);
  task.files   = files.rows;
  task.aiLogs  = logs.rows;
  return task;
}

// ── Create ───────────────────────────────────
export async function createTask({ title, description = '', assignedTo = null }) {
  const now = new Date().toISOString();
  const result = await db.execute({
    sql:  `INSERT INTO tasks (title, description, status, assignedTo, createdAt, updatedAt)
           VALUES (?, ?, 'pending', ?, ?, ?)`,
    args: [title.trim(), description.trim(), assignedTo, now, now],
  });

  return getTask(String(result.lastInsertRowid));
}

// ── Read ─────────────────────────────────────
export async function listTasks() {
  const result = await db.execute('SELECT * FROM tasks ORDER BY createdAt DESC');
  return Promise.all(result.rows.map(hydrate));
}

export async function getTask(id) {
  const result = await db.execute({
    sql:  'SELECT * FROM tasks WHERE id = ?',
    args: [id],
  });
  return hydrate(result.rows[0] || null);
}

// ── Update ───────────────────────────────────
export async function updateTask(id, patch) {
  const allowed = ['title', 'description', 'status', 'assignedTo'];
  const fields  = Object.keys(patch).filter(k => allowed.includes(k));
  if (!fields.length) return getTask(id);

  const now    = new Date().toISOString();
  const setClauses = [...fields.map(f => `${f} = ?`), 'updatedAt = ?'].join(', ');
  const args   = [...fields.map(f => patch[f]), now, id];

  await db.execute({ sql: `UPDATE tasks SET ${setClauses} WHERE id = ?`, args });
  return getTask(id);
}

export async function assignTask(id, assignedTo) {
  return updateTask(id, { assignedTo, status: 'in_progress' });
}

export async function submitTask(id) {
  return updateTask(id, { status: 'completed' });
}

// ── Files ────────────────────────────────────
export async function addFileToTask(taskId, fileInfo) {
  const now = new Date().toISOString();
  await db.execute({
    sql:  `INSERT INTO task_files (taskId, filename, originalName, mimetype, size, url, textContent, uploadedAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [taskId, fileInfo.filename, fileInfo.originalName, fileInfo.mimetype,
           fileInfo.size, fileInfo.url, fileInfo.textContent || null, now],
  });
  return getTask(taskId);
}

// ── AI Logs ──────────────────────────────────
export async function addAiLog(taskId, { role, content }) {
  await db.execute({
    sql:  'INSERT INTO ai_logs (taskId, role, content, timestamp) VALUES (?, ?, ?, ?)',
    args: [taskId, role, content, new Date().toISOString()],
  });
}

// ── Stats ────────────────────────────────────
export async function getStats() {
  const r = await db.execute(`
    SELECT
      COUNT(*)                              AS total,
      SUM(CASE WHEN status='pending'     THEN 1 ELSE 0 END) AS pending,
      SUM(CASE WHEN status='in_progress' THEN 1 ELSE 0 END) AS inProgress,
      SUM(CASE WHEN status='completed'   THEN 1 ELSE 0 END) AS completed
    FROM tasks
  `);
  const row = r.rows[0];
  return {
    total:      Number(row.total),
    pending:    Number(row.pending),
    inProgress: Number(row.inProgress),
    completed:  Number(row.completed),
  };
}

// ── Annotation Items ─────────────────────────
export async function addAnnotationItems(taskId, items) {
  const now = new Date().toISOString();
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    await db.execute({
      sql:  `INSERT INTO annotation_items (taskId, content, type, labels, metadata, sortOrder, createdAt)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [
        taskId,
        item.content.trim(),
        item.type     || 'classification',
        JSON.stringify(item.labels   || []),
        JSON.stringify(item.metadata || {}),
        i,
        now,
      ],
    });
  }
  return getAnnotationItems(taskId);
}

export async function getAnnotationItems(taskId) {
  const result = await db.execute({
    sql:  'SELECT * FROM annotation_items WHERE taskId = ? ORDER BY sortOrder ASC',
    args: [taskId],
  });
  return result.rows.map(r => ({
    ...r,
    labels:   JSON.parse(r.labels   || '[]'),
    metadata: JSON.parse(r.metadata || '{}'),
  }));
}

export async function getAnnotationProgress(taskId) {
  const items = await db.execute({
    sql: 'SELECT COUNT(*) as total FROM annotation_items WHERE taskId = ?',
    args: [taskId],
  });
  const done = await db.execute({
    sql:  `SELECT COUNT(DISTINCT itemId) as done FROM annotations WHERE taskId = ?`,
    args: [taskId],
  });
  const total    = Number(items.rows[0].total);
  const completed = Number(done.rows[0].done);
  return { total, completed, remaining: total - completed, percent: total ? Math.round((completed/total)*100) : 0 };
}

export async function saveAnnotation(itemId, taskId, { label, note = '', annotator = 'admin' }) {
  const now = new Date().toISOString();
  // Upsert: update if exists for same annotator
  const existing = await db.execute({
    sql:  'SELECT id FROM annotations WHERE itemId = ? AND annotator = ?',
    args: [itemId, annotator],
  });
  if (existing.rows.length) {
    await db.execute({
      sql:  'UPDATE annotations SET label = ?, note = ?, updatedAt = ? WHERE itemId = ? AND annotator = ?',
      args: [label, note, now, itemId, annotator],
    });
  } else {
    await db.execute({
      sql:  'INSERT INTO annotations (itemId, taskId, label, note, annotator, createdAt, updatedAt) VALUES (?,?,?,?,?,?,?)',
      args: [itemId, taskId, label, note, annotator, now, now],
    });
  }
  return { itemId, label, note, annotator, updatedAt: now };
}

export async function getAnnotationsForTask(taskId) {
  const result = await db.execute({
    sql:  `SELECT a.*, i.content, i.type FROM annotations a
           JOIN annotation_items i ON a.itemId = i.id
           WHERE a.taskId = ? ORDER BY a.updatedAt DESC`,
    args: [taskId],
  });
  return result.rows;
}

export async function deleteAnnotationItems(taskId) {
  await db.execute({ sql: 'DELETE FROM annotation_items WHERE taskId = ?', args: [taskId] });
}

// ── Users ─────────────────────────────────────
export async function createUser({ username, password, displayName = '', email = '', role = 'tasker' }) {
  const now = new Date().toISOString();
  try {
    const result = await db.execute({
      sql:  `INSERT INTO users (username, password, displayName, email, role, isActive, createdAt)
             VALUES (?, ?, ?, ?, ?, 1, ?)`,
      args: [username.trim().toLowerCase(), password, displayName.trim(), email.trim(), role, now],
    });
    return getUserById(String(result.lastInsertRowid));
  } catch (e) {
    if (e.message?.includes('UNIQUE')) throw new Error('اسم المستخدم مستخدم بالفعل');
    throw e;
  }
}

export async function getUserByUsername(username) {
  const r = await db.execute({
    sql:  'SELECT * FROM users WHERE username = ? AND isActive = 1',
    args: [username.trim().toLowerCase()],
  });
  return r.rows[0] || null;
}

export async function getUserById(id) {
  const r = await db.execute({ sql: 'SELECT * FROM users WHERE id = ?', args: [id] });
  const u = r.rows[0];
  if (!u) return null;
  const { password, ...safe } = u;
  return safe;
}

export async function listUsers() {
  const r = await db.execute('SELECT id, username, displayName, email, role, isActive, createdAt, lastLogin FROM users ORDER BY createdAt DESC');
  return r.rows;
}

export async function updateUser(id, patch) {
  const allowed = ['displayName', 'email', 'role', 'isActive', 'password'];
  const fields  = Object.keys(patch).filter(k => allowed.includes(k));
  if (!fields.length) return getUserById(id);
  const setClauses = fields.map(f => `${f} = ?`).join(', ');
  const args       = [...fields.map(f => patch[f]), id];
  await db.execute({ sql: `UPDATE users SET ${setClauses} WHERE id = ?`, args });
  return getUserById(id);
}

export async function updateLastLogin(id) {
  await db.execute({
    sql:  'UPDATE users SET lastLogin = ? WHERE id = ?',
    args: [new Date().toISOString(), id],
  });
}

export async function deleteUser(id) {
  await db.execute({ sql: 'DELETE FROM users WHERE id = ?', args: [id] });
}

export async function getUserCount() {
  const r = await db.execute('SELECT COUNT(*) as c FROM users');
  return Number(r.rows[0].c);
}

// ── Analytics ─────────────────────────────────
export async function getAnalytics() {
  const now   = new Date();
  const day30 = new Date(now - 30 * 864e5).toISOString();
  const day7  = new Date(now - 7  * 864e5).toISOString();

  // ── Overview counts
  const [tasksR, usersR, itemsR, annotR] = await Promise.all([
    db.execute(`SELECT COUNT(*) c, SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END) done FROM tasks`),
    db.execute('SELECT COUNT(*) c FROM users WHERE isActive=1'),
    db.execute('SELECT COUNT(*) c FROM annotation_items'),
    db.execute('SELECT COUNT(*) c FROM annotations'),
  ]);

  // ── Task status breakdown
  const statusR = await db.execute(`
    SELECT status, COUNT(*) c FROM tasks GROUP BY status`);

  // ── Annotations per annotator (top 10)
  const annotatorR = await db.execute(`
    SELECT annotator, COUNT(*) c
    FROM annotations
    GROUP BY annotator
    ORDER BY c DESC LIMIT 10`);

  // ── Daily annotations – last 30 days
  const dailyR = await db.execute({
    sql: `SELECT substr(createdAt,1,10) day, COUNT(*) c
          FROM annotations
          WHERE createdAt >= ?
          GROUP BY day ORDER BY day ASC`,
    args: [day30],
  });

  // ── Label distribution (global)
  const labelsR = await db.execute(`
    SELECT label, COUNT(*) c
    FROM annotations
    GROUP BY label ORDER BY c DESC LIMIT 20`);

  // ── Recent activity (last 7 days)
  const recentR = await db.execute({
    sql: `SELECT a.annotator, a.label, a.createdAt, i.content
          FROM annotations a JOIN annotation_items i ON a.itemId=i.id
          WHERE a.createdAt >= ?
          ORDER BY a.createdAt DESC LIMIT 20`,
    args: [day7],
  });

  // ── Avg annotations per task
  const avgR = await db.execute(`
    SELECT AVG(c) avg FROM (
      SELECT taskId, COUNT(*) c FROM annotations GROUP BY taskId
    )`);

  // ── Completion rate per task
  const taskProgressR = await db.execute(`
    SELECT t.id, t.title, t.status,
           COUNT(DISTINCT i.id)  total_items,
           COUNT(DISTINCT an.itemId) done_items
    FROM tasks t
    LEFT JOIN annotation_items i  ON i.taskId = t.id
    LEFT JOIN annotations an      ON an.taskId = t.id
    GROUP BY t.id ORDER BY t.createdAt DESC LIMIT 10`);

  return {
    overview: {
      totalTasks:       Number(tasksR.rows[0].c),
      completedTasks:   Number(tasksR.rows[0].done),
      activeUsers:      Number(usersR.rows[0].c),
      totalItems:       Number(itemsR.rows[0].c),
      totalAnnotations: Number(annotR.rows[0].c),
      avgAnnotPerTask:  Math.round(Number(avgR.rows[0].avg) || 0),
    },
    taskStatus:   statusR.rows.map(r => ({ status: r.status, count: Number(r.c) })),
    topAnnotators:annotatorR.rows.map(r => ({ name: r.annotator, count: Number(r.c) })),
    dailyActivity: dailyR.rows.map(r => ({ day: r.day, count: Number(r.c) })),
    labelDistribution: labelsR.rows.map(r => ({ label: r.label, count: Number(r.c) })),
    recentActivity: recentR.rows,
    taskProgress:   taskProgressR.rows.map(r => ({
      id:        r.id,
      title:     r.title,
      status:    r.status,
      total:     Number(r.total_items),
      done:      Number(r.done_items),
      percent:   r.total_items ? Math.round((r.done_items / r.total_items) * 100) : 0,
    })),
  };
}

// ── Notifications ─────────────────────────────
export async function createNotification({ userId, type, title, body = '', taskId = null }) {
  const now = new Date().toISOString();
  const r = await db.execute({
    sql:  'INSERT INTO notifications (userId, type, title, body, taskId, isRead, createdAt) VALUES (?,?,?,?,?,0,?)',
    args: [userId, type, title, body, taskId, now],
  });
  return { id: String(r.lastInsertRowid), userId, type, title, body, taskId, isRead: 0, createdAt: now };
}

export async function getNotifications(userId, { limit = 30, unreadOnly = false } = {}) {
  const whereClause = unreadOnly
    ? 'WHERE userId = ? AND isRead = 0'
    : 'WHERE userId = ?';
  const r = await db.execute({
    sql:  `SELECT * FROM notifications ${whereClause} ORDER BY createdAt DESC LIMIT ?`,
    args: [userId, limit],
  });
  return r.rows;
}

export async function getUnreadCount(userId) {
  const r = await db.execute({
    sql:  'SELECT COUNT(*) c FROM notifications WHERE userId = ? AND isRead = 0',
    args: [userId],
  });
  return Number(r.rows[0].c);
}

export async function markAsRead(id, userId) {
  await db.execute({
    sql:  'UPDATE notifications SET isRead = 1 WHERE id = ? AND userId = ?',
    args: [id, userId],
  });
}

export async function markAllAsRead(userId) {
  await db.execute({
    sql:  'UPDATE notifications SET isRead = 1 WHERE userId = ?',
    args: [userId],
  });
}

export async function getUserByAssignedTo(assignedTo) {
  // Try exact username match first
  const r = await db.execute({
    sql:  'SELECT * FROM users WHERE (username = ? OR email = ?) AND isActive = 1 LIMIT 1',
    args: [assignedTo, assignedTo],
  });
  return r.rows[0] || null;
}
