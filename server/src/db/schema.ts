import { sqliteTable, text, integer, real } from 'drizzle-orm/sqlite-core';

export type UserRole = 'ADMIN' | 'HOST' | 'MEMBER';
export type UserStatus = 'UNCLAIMED' | 'ACTIVE' | 'DISABLED';
export type SessionStatus = 'OPEN' | 'LOCKED' | 'CLOSED';
export type PlaybackStatus = 'IDLE' | 'PLAYING' | 'PAUSED';
export type QueueItemStatus =
  | 'QUEUED'
  | 'PLAYING'
  | 'PLAYED'
  | 'SKIPPED'
  | 'ERROR_UNEMBEDDABLE';

export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  passwordHash: text('password_hash'),
  role: text('role').$type<UserRole>().notNull().default('MEMBER'),
  status: text('status').$type<UserStatus>().notNull().default('UNCLAIMED'),
  activatedAt: integer('activated_at'),
  createdAt: integer('created_at').notNull(),
});

export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  status: text('status').$type<SessionStatus>().notNull().default('OPEN'),
  maxSongsPerUser: integer('max_songs_per_user').notNull().default(2),
  createdBy: text('created_by')
    .notNull()
    .references(() => users.id),
  currentItemId: text('current_item_id'),
  playbackStatus: text('playback_status')
    .$type<PlaybackStatus>()
    .notNull()
    .default('IDLE'),
  playbackStartedAtMs: integer('playback_started_at_ms'),
  playbackPausedAtSec: real('playback_paused_at_sec').notNull().default(0),
  createdAt: integer('created_at').notNull(),
  closedAt: integer('closed_at'),
});

export const queueItems = sqliteTable('queue_items', {
  id: text('id').primaryKey(),
  sessionId: text('session_id')
    .notNull()
    .references(() => sessions.id, { onDelete: 'cascade' }),
  requestedBy: text('requested_by')
    .notNull()
    .references(() => users.id),
  youtubeVideoId: text('youtube_video_id').notNull(),
  youtubeUrl: text('youtube_url').notNull(),
  title: text('title').notNull(),
  channelName: text('channel_name').notNull().default(''),
  thumbnailUrl: text('thumbnail_url').notNull().default(''),
  durationSec: integer('duration_sec'),
  position: integer('position').notNull(),
  status: text('status').$type<QueueItemStatus>().notNull().default('QUEUED'),
  errorReason: text('error_reason'),
  createdAt: integer('created_at').notNull(),
});

export const chatMessages = sqliteTable('chat_messages', {
  id: text('id').primaryKey(),
  sessionId: text('session_id')
    .notNull()
    .references(() => sessions.id, { onDelete: 'cascade' }),
  userId: text('user_id')
    .notNull()
    .references(() => users.id),
  message: text('message').notNull(),
  imageUrl: text('image_url'),
  replyToId: text('reply_to_id'),
  createdAt: integer('created_at').notNull(),
});

export const passwordResetTokens = sqliteTable('password_reset_tokens', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  codeHash: text('code_hash').notNull(),
  expiresAt: integer('expires_at').notNull(),
  attempts: integer('attempts').notNull().default(0),
  usedAt: integer('used_at'),
  createdAt: integer('created_at').notNull(),
});
