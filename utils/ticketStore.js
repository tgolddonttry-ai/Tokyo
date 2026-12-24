const { randomUUID } = require('node:crypto');
const { reminderMs } = require('../config/tickets');

function setupTicketTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ticket_panels (
      message_id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      category_id TEXT NOT NULL,
      role_id TEXT NOT NULL,
      log_id TEXT NOT NULL,
      extra_roles TEXT
    );
    CREATE TABLE IF NOT EXISTS ticket_categories (
      category_id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      staff_key TEXT NOT NULL,
      name TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      panel_id TEXT NOT NULL REFERENCES ticket_panels(message_id),
      kind TEXT NOT NULL,
      marker TEXT NOT NULL UNIQUE,
      channel_id TEXT UNIQUE,
      control_id TEXT,
      claimed_by TEXT,
      created_at INTEGER NOT NULL,
      closed_at INTEGER,
      closed_by TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_active_ticket
      ON tickets(guild_id, user_id) WHERE closed_at IS NULL;
  `);
  // نضيف الحقل للّوحات السابقة ونُبقي تذاكرها وصلاحياتها كما هي
  if (!db.pragma('table_info(ticket_panels)').some(column => column.name === 'extra_roles')) {
    db.exec('ALTER TABLE ticket_panels ADD COLUMN extra_roles TEXT');
  }
  // نحتفظ بتصنيف كل تذكرة مستقلاً عن التصنيف الثابت للوحات القديمة.
  if (!db.pragma('table_info(tickets)').some(column => column.name === 'temporary_category_id')) {
    db.exec('ALTER TABLE tickets ADD COLUMN temporary_category_id TEXT');
  }
  // ترقية القاعدة مرة واحدة، دون إعادة تشغيل تذكيرات تذكرة تلقّت ردًا.
  if (!db.pragma('table_info(tickets)').some(column => column.name === 'next_reminder_at')) {
    db.transaction(() => {
      db.exec(`
        ALTER TABLE tickets ADD COLUMN waiting_sent_at INTEGER;
        ALTER TABLE tickets ADD COLUMN staff_replied_at INTEGER;
        ALTER TABLE tickets ADD COLUMN last_reminder_id TEXT;
        ALTER TABLE tickets ADD COLUMN next_reminder_at INTEGER;
      `);
      // نمنح التذاكر السابقة مهلة كاملة من التحديث بدل إرسال تنبيهات بأثر رجعي.
      db.prepare('UPDATE tickets SET next_reminder_at = ? WHERE closed_at IS NULL').run(Date.now() + reminderMs);
    })();
  }
  db.exec(`CREATE INDEX IF NOT EXISTS pending_ticket_reminders
    ON tickets(guild_id, next_reminder_at) WHERE closed_at IS NULL AND next_reminder_at IS NOT NULL`);
}

const active = `
  SELECT t.*, COALESCE(t.temporary_category_id, p.category_id) AS category_id, p.log_id, p.role_id, p.extra_roles
  FROM tickets t JOIN ticket_panels p ON p.message_id = t.panel_id
  WHERE t.closed_at IS NULL AND t.guild_id = ?
`;

function byUser(db, guildId, userId) {
  return db.prepare(active + ' AND t.user_id = ?').get(guildId, userId);
}

function byChannel(db, guildId, channelId) {
  return db.prepare(active + ' AND t.channel_id = ?').get(guildId, channelId);
}

function pendingTickets(db, guildId, until) {
  return db.prepare(active + ` AND t.control_id IS NOT NULL AND t.channel_id IS NOT NULL
    AND t.next_reminder_at <= ? ORDER BY t.next_reminder_at`).all(guildId, until);
}

function markAnswered(db, ticket, time = Date.now()) {
  db.prepare(`UPDATE tickets SET staff_replied_at = ?, next_reminder_at = NULL
    WHERE id = ? AND closed_at IS NULL AND staff_replied_at IS NULL`).run(time, ticket.id);
}

function reserve(db, panel, userId, kind, categoryId = null) {
  // نحجز مكان التذكرة قبل إرسال طلب إنشاء القناة
  const now = Date.now();
  db.prepare(`INSERT INTO tickets (guild_id, user_id, panel_id, kind, marker, created_at, next_reminder_at, temporary_category_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(panel.guild_id, userId, panel.message_id, kind, 'nexus-' + randomUUID(), now, now + reminderMs, categoryId);
  return byUser(db, panel.guild_id, userId);
}

function finish(db, ticket, closedBy) {
  db.prepare('UPDATE tickets SET closed_at = ?, closed_by = ?, next_reminder_at = NULL WHERE id = ? AND closed_at IS NULL')
    .run(Date.now(), closedBy, ticket.id);
}

module.exports = { setupTicketTables, byUser, byChannel, reserve, finish, pendingTickets, markAnswered };
