import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { asc, eq } from 'drizzle-orm';
import { config } from '../config.js';
import { db, sqlite } from '../db/index.js';
import { queueItems, sessions, users } from '../db/schema.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  extractYouTubeVideoId,
  fetchYouTubeMetadata,
  searchYouTubeVideos,
  YouTubeValidationError,
} from '../services/youtubeService.js';
import { fetchGiphyGifs, GiphyServiceError } from '../services/giphyService.js';
import { roomManager } from '../services/roomManager.js';

export const sessionsRouter = Router();

sessionsRouter.use(requireAuth);

sessionsRouter.get('/room', (_req, res) => {
  res.json(roomManager.getRoomSnapshot());
});

sessionsRouter.get('/sessions', (_req, res) => {
  const rows = sqlite
    .prepare(
      `SELECT
        s.id,
        s.title,
        s.status,
        s.max_songs_per_user as maxSongsPerUser,
        s.created_at as createdAt,
        s.closed_at as closedAt,
        u.name as createdByName,
        (SELECT COUNT(*) FROM queue_items q WHERE q.session_id = s.id) as totalSongs,
        (SELECT COUNT(*) FROM queue_items q WHERE q.session_id = s.id AND q.status = 'PLAYED') as playedSongs
      FROM sessions s
      JOIN users u ON u.id = s.created_by
      ORDER BY s.created_at DESC
      LIMIT 25`
    )
    .all();

  res.json({ sessions: rows });
});

sessionsRouter.get('/sessions/:id/history', (req, res) => {
  const session = db.select().from(sessions).where(eq(sessions.id, String(req.params.id))).get();
  if (!session) {
    res.status(404).json({ error: 'Sesi tidak ditemukan.' });
    return;
  }

  const items = db
    .select({
      item: queueItems,
      requestedByName: users.name,
    })
    .from(queueItems)
    .innerJoin(users, eq(queueItems.requestedBy, users.id))
    .where(eq(queueItems.sessionId, session.id))
    .orderBy(asc(queueItems.position))
    .all()
    .map(({ item, requestedByName }) => ({ ...item, requestedByName }));

  res.json({ session, items });
});

const createSessionSchema = z.object({
  title: z.string().trim().min(2, 'Judul sesi minimal 2 karakter').max(80),
  maxSongsPerUser: z.number().int().min(1).max(10).default(2),
});

sessionsRouter.post('/sessions', requireRole('ADMIN', 'HOST'), (req, res) => {
  const parsed = createSessionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Input tidak valid' });
    return;
  }

  const snapshot = roomManager.createSession(
    req.user!,
    parsed.data.title,
    parsed.data.maxSongsPerUser
  );
  res.status(201).json(snapshot);
});

const updateSessionSchema = z.object({
  title: z.string().trim().min(2).max(80).optional(),
  status: z.enum(['OPEN', 'LOCKED', 'CLOSED']).optional(),
  maxSongsPerUser: z.number().int().min(1).max(10).optional(),
});

sessionsRouter.patch('/sessions/:id', requireRole('ADMIN', 'HOST'), (req, res) => {
  const parsed = updateSessionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Input tidak valid' });
    return;
  }

  try {
    const snapshot = roomManager.updateSession(String(req.params.id), parsed.data);
    res.json(snapshot);
  } catch (err) {
    res.status(404).json({ error: (err as Error).message });
  }
});

sessionsRouter.delete('/sessions/:id', requireRole('ADMIN', 'HOST'), (req, res) => {
  try {
    roomManager.deleteSession(String(req.params.id));
    res.json({ ok: true });
  } catch (err) {
    const statusCode = (err as Error & { statusCode?: number }).statusCode || 400;
    res.status(statusCode).json({ error: (err as Error).message });
  }
});

const urlSchema = z.object({
  url: z.string().trim().min(1, 'Link YouTube wajib diisi'),
  title: z.string().trim().max(200).optional(),
  channelName: z.string().trim().max(100).optional(),
  durationSec: z.number().int().min(1).max(86400).optional().nullable(),
});

sessionsRouter.get('/queue/search', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (q.length < 2) {
    res.status(400).json({ error: 'Ketik minimal 2 karakter untuk mencari lagu.' });
    return;
  }
  if (q.length > 100) {
    res.status(400).json({ error: 'Kata kunci terlalu panjang.' });
    return;
  }

  try {
    const results = await searchYouTubeVideos(q, 6);
    res.json({ results });
  } catch (err) {
    console.error('[YouTube Search Error]', err);
    if (err instanceof YouTubeValidationError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(502).json({ error: 'Gagal mencari video YouTube. Coba lagi atau tempel link langsung.' });
  }
});

sessionsRouter.post('/queue/preview', async (req, res) => {
  const parsed = urlSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Link tidak valid' });
    return;
  }

  const videoId = extractYouTubeVideoId(parsed.data.url);
  if (!videoId) {
    res.status(400).json({
      error: 'Link YouTube tidak dikenali. Gunakan link dari youtube.com atau youtu.be.',
    });
    return;
  }

  try {
    const meta = await fetchYouTubeMetadata(videoId);
    res.json({ metadata: meta });
  } catch (err) {
    if (err instanceof YouTubeValidationError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(500).json({ error: 'Gagal memeriksa video YouTube.' });
  }
});

sessionsRouter.post('/queue', async (req, res) => {
  const parsed = urlSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Link tidak valid' });
    return;
  }

  const videoId = extractYouTubeVideoId(parsed.data.url);
  if (!videoId) {
    res.status(400).json({
      error: 'Link YouTube tidak dikenali. Gunakan link dari youtube.com atau youtu.be.',
    });
    return;
  }

  try {
    const meta = await fetchYouTubeMetadata(videoId, {
      title: parsed.data.title,
      channelName: parsed.data.channelName,
      durationSec: parsed.data.durationSec ?? null,
    });
    const item = roomManager.addSongToActiveSession(req.user!, meta);
    res.status(201).json({ item });
  } catch (err) {
    if (err instanceof YouTubeValidationError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    const statusCode = (err as Error & { statusCode?: number }).statusCode || 400;
    const message =
      (err as Error).message.includes('UNIQUE constraint failed')
        ? 'Lagu ini sudah pernah dimasukkan di sesi ini.'
        : (err as Error).message;
    res.status(statusCode).json({ error: message });
  }
});

sessionsRouter.delete('/queue/:id', (req, res) => {
  try {
    roomManager.deleteQueueItem(req.user!, String(req.params.id));
    res.json({ ok: true });
  } catch (err) {
    const statusCode = (err as Error & { statusCode?: number }).statusCode || 400;
    res.status(statusCode).json({ error: (err as Error).message });
  }
});

const reorderSchema = z.object({
  orderedIds: z.array(z.string().min(1)).min(1),
});

sessionsRouter.patch('/queue/reorder', requireRole('ADMIN', 'HOST'), (req, res) => {
  const parsed = reorderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Daftar urutan tidak valid.' });
    return;
  }

  try {
    roomManager.reorderQueue(parsed.data.orderedIds);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// === Host / DJ Playback Controls ===
sessionsRouter.post('/playback/play', requireRole('ADMIN', 'HOST'), (_req, res) => {
  try {
    const snapshot = roomManager.startOrResumePlayback();
    res.json(snapshot);
  } catch (err) {
    const statusCode = (err as Error & { statusCode?: number }).statusCode || 400;
    res.status(statusCode).json({ error: (err as Error).message });
  }
});

sessionsRouter.post('/playback/pause', requireRole('ADMIN', 'HOST'), (_req, res) => {
  res.json(roomManager.pausePlayback());
});

sessionsRouter.post('/playback/skip', requireRole('ADMIN', 'HOST'), (_req, res) => {
  res.json(roomManager.skipToNext('SKIPPED'));
});

const seekSchema = z.object({
  positionSec: z.number().min(0),
});

sessionsRouter.post('/playback/seek', requireRole('ADMIN', 'HOST'), (req, res) => {
  const parsed = seekSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Posisi waktu tidak valid.' });
    return;
  }
  res.json(roomManager.seekPlayback(parsed.data.positionSec));
});

sessionsRouter.post('/playback/play-item/:id', requireRole('ADMIN', 'HOST'), (req, res) => {
  try {
    const snapshot = roomManager.playSpecificItem(String(req.params.id));
    res.json(snapshot);
  } catch (err) {
    const statusCode = (err as Error & { statusCode?: number }).statusCode || 400;
    res.status(statusCode).json({ error: (err as Error).message });
  }
});

// === Vote-to-Skip (Any Authenticated Listener) ===
sessionsRouter.post('/playback/vote-skip', (req, res) => {
  try {
    const result = roomManager.toggleSkipVote(req.user!);
    res.json(result);
  } catch (err) {
    const statusCode = (err as Error & { statusCode?: number }).statusCode || 400;
    res.status(statusCode).json({ error: (err as Error).message });
  }
});

// === GIPHY Trending & Search Proxy (Cached + SFW) ===
sessionsRouter.get('/chat/gifs', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
  try {
    const items = await fetchGiphyGifs(q);
    res.json({ items });
  } catch (err) {
    if (err instanceof GiphyServiceError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(502).json({ error: 'Gagal memuat GIF.' });
  }
});

// === Chat Image Upload & Authenticated Serving ===
const uploadsDir = path.join(path.dirname(config.databasePath), 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const chatImageSchema = z.object({
  dataUrl: z.string().min(10),
});

sessionsRouter.post('/chat/image', (req, res) => {
  const parsed = chatImageSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Gambar tidak valid.' });
    return;
  }

  const match = parsed.data.dataUrl.match(
    /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/
  );
  if (!match) {
    res.status(400).json({ error: 'Format gambar harus PNG, JPG, WebP, atau GIF.' });
    return;
  }

  const ext = MIME_TO_EXT[match[1].toLowerCase()];
  if (!ext) {
    res.status(400).json({ error: 'Format gambar tidak didukung.' });
    return;
  }

  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length === 0 || buffer.length > 5 * 1024 * 1024) {
    res.status(413).json({ error: 'Ukuran gambar maksimal 5 MB.' });
    return;
  }

  const filename = `${crypto.randomUUID()}.${ext}`;
  fs.writeFileSync(path.join(uploadsDir, filename), buffer);

  res.status(201).json({ imageUrl: `/api/uploads/${filename}` });
});

sessionsRouter.get('/uploads/:filename', (req, res) => {
  const filename = String(req.params.filename);
  if (!/^[a-f0-9-]+\.(png|jpg|jpeg|webp|gif)$/.test(filename)) {
    res.status(400).json({ error: 'Nama file tidak valid.' });
    return;
  }

  const fullPath = path.join(uploadsDir, filename);
  if (!fs.existsSync(fullPath)) {
    res.status(404).json({ error: 'Gambar tidak ditemukan.' });
    return;
  }

  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.sendFile(fullPath);
});
