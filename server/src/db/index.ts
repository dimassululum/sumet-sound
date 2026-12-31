import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import { config } from '../config.js';
import * as schema from './schema.js';

const dbDir = path.dirname(config.databasePath);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

export const sqlite = new Database(config.databasePath);
sqlite.pragma('journal_mode = WAL');
sqlite.pragma('foreign_keys = ON');
sqlite.pragma('busy_timeout = 5000');

export const db = drizzle(sqlite, { schema });

export function initDatabase(): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT,
      role TEXT NOT NULL DEFAULT 'MEMBER',
      status TEXT NOT NULL DEFAULT 'UNCLAIMED',
      activated_at INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'OPEN',
      max_songs_per_user INTEGER NOT NULL DEFAULT 2,
      created_by TEXT NOT NULL REFERENCES users(id),
      current_item_id TEXT,
      playback_status TEXT NOT NULL DEFAULT 'IDLE',
      playback_started_at_ms INTEGER,
      playback_paused_at_sec REAL NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      closed_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS queue_items (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      requested_by TEXT NOT NULL REFERENCES users(id),
      youtube_video_id TEXT NOT NULL,
      youtube_url TEXT NOT NULL,
      title TEXT NOT NULL,
      channel_name TEXT NOT NULL DEFAULT '',
      thumbnail_url TEXT NOT NULL DEFAULT '',
      duration_sec INTEGER,
      position INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'QUEUED',
      error_reason TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_queue_unique_video_per_session
      ON queue_items(session_id, youtube_video_id)
      WHERE status IN ('QUEUED', 'PLAYING', 'PLAYED', 'SKIPPED');

    CREATE INDEX IF NOT EXISTS idx_queue_session_position
      ON queue_items(session_id, position);

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id),
      message TEXT NOT NULL,
      image_url TEXT,
      reply_to_id TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_chat_session_created
      ON chat_messages(session_id, created_at);

    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code_hash TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      used_at INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_reset_tokens_user_created
      ON password_reset_tokens(user_id, created_at);
  `);

  // Safe idempotent migrations for existing databases
  const chatCols = sqlite.prepare('PRAGMA table_info(chat_messages)').all() as Array<{
    name: string;
  }>;
  if (!chatCols.some((c) => c.name === 'image_url')) {
    sqlite.exec('ALTER TABLE chat_messages ADD COLUMN image_url TEXT');
  }
  if (!chatCols.some((c) => c.name === 'reply_to_id')) {
    sqlite.exec('ALTER TABLE chat_messages ADD COLUMN reply_to_id TEXT');
  }

  const now = Date.now();

  // Seed default app settings if absent
  const existingCode = db
    .select()
    .from(schema.appSettings)
    .where(eq(schema.appSettings.key, 'office_join_code'))
    .get();
  if (!existingCode) {
    db.insert(schema.appSettings)
      .values({
        key: 'office_join_code',
        value: config.defaultJoinCode,
        updatedAt: now,
      })
      .run();
  }

  const existingReg = db
    .select()
    .from(schema.appSettings)
    .where(eq(schema.appSettings.key, 'registration_enabled'))
    .get();
  if (!existingReg) {
    db.insert(schema.appSettings)
      .values({
        key: 'registration_enabled',
        value: 'true',
        updatedAt: now,
      })
      .run();
  }

  // Seed initial Admin if no users exist at all
  const userCount = sqlite
    .prepare('SELECT COUNT(*) as count FROM users')
    .get() as { count: number };

  if (userCount.count === 0) {
    const hash = bcrypt.hashSync(config.adminSeed.password, 10);
    db.insert(schema.users)
      .values({
        id: crypto.randomUUID(),
        email: config.adminSeed.email,
        name: config.adminSeed.name,
        passwordHash: hash,
        role: 'ADMIN',
        status: 'ACTIVE',
        activatedAt: now,
        createdAt: now,
      })
      .run();
    console.log(
      `[Seed] Initial Admin created -> email: ${config.adminSeed.email} | password: ${config.adminSeed.password}`
    );
  }
}

export function getSetting(key: string, fallback = ''): string {
  const row = db
    .select()
    .from(schema.appSettings)
    .where(eq(schema.appSettings.key, key))
    .get();
  return row ? row.value : fallback;
}

export function setSetting(key: string, value: string): void {
  const now = Date.now();
  db.insert(schema.appSettings)
    .values({ key, value, updatedAt: now })
    .onConflictDoUpdate({
      target: schema.appSettings.key,
      set: { value, updatedAt: now },
    })
    .run();
}
