import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import { db, getSetting } from '../db/index.js';
import { users } from '../db/schema.js';
import {
  clearAuthCookie,
  requireAuth,
  sanitizeUser,
  setAuthCookie,
  signAuthToken,
} from '../middleware/auth.js';

export const authRouter = Router();

// Office-friendly rate limiter: keyed by IP + email so many colleagues behind
// the same office NAT don't block each other, while brute-force per account is prevented.
const authAttemptLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 25,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    return `${req.ip || 'unknown'}:${email}`;
  },
  message: { error: 'Terlalu banyak percobaan. Coba lagi beberapa menit lagi.' },
});

const activateSchema = z.object({
  email: z.string().trim().email('Format email tidak valid'),
  name: z.string().trim().min(2, 'Nickname minimal 2 karakter').max(60).optional(),
  password: z.string().min(6, 'Password minimal 6 karakter').max(100),
});

const loginSchema = z.object({
  email: z.string().trim().email('Format email tidak valid'),
  password: z.string().min(1, 'Password wajib diisi'),
});

const updateProfileSchema = z.object({
  name: z.string().trim().min(2, 'Nama minimal 2 karakter').max(60).optional(),
  currentPassword: z.string().optional(),
  newPassword: z.string().min(6, 'Password baru minimal 6 karakter').max(100).optional(),
});

authRouter.post('/activate', authAttemptLimiter, async (req, res) => {
  const parsed = activateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Input tidak valid' });
    return;
  }

  const registrationEnabled = getSetting('registration_enabled', 'true') === 'true';
  if (!registrationEnabled) {
    res.status(403).json({
      error: 'Aktivasi akun baru sedang ditutup oleh Admin.',
    });
    return;
  }

  const normalizedEmail = parsed.data.email.toLowerCase();
  const existing = db
    .select()
    .from(users)
    .where(eq(users.email, normalizedEmail))
    .get();

  if (!existing) {
    res.status(404).json({
      error: 'Email kamu belum terdaftar di whitelist karyawan. Hubungi Admin.',
    });
    return;
  }

  if (existing.status === 'DISABLED') {
    res.status(403).json({ error: 'Akun ini sedang dinonaktifkan oleh Admin.' });
    return;
  }

  if (existing.status === 'ACTIVE') {
    res.status(409).json({
      code: 'ALREADY_ACTIVE',
      error: 'Akun ini sudah aktif sebelumnya. Silakan masuk di tab Login.',
    });
    return;
  }

  const passwordHash = await bcrypt.hash(parsed.data.password, 10);
  const finalName = parsed.data.name?.trim() || existing.name;
  const now = Date.now();

  db.update(users)
    .set({
      name: finalName,
      passwordHash,
      status: 'ACTIVE',
      activatedAt: now,
    })
    .where(eq(users.id, existing.id))
    .run();

  const updated = db.select().from(users).where(eq(users.id, existing.id)).get()!;
  const token = signAuthToken(updated.id);
  setAuthCookie(res, token);

  res.status(200).json({ user: sanitizeUser(updated) });
});

authRouter.post('/login', authAttemptLimiter, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Input tidak valid' });
    return;
  }

  const normalizedEmail = parsed.data.email.toLowerCase();
  const user = db
    .select()
    .from(users)
    .where(eq(users.email, normalizedEmail))
    .get();

  if (!user) {
    res.status(401).json({ error: 'Email atau password salah.' });
    return;
  }

  if (user.status === 'UNCLAIMED') {
    res.status(403).json({
      code: 'NEEDS_ACTIVATION',
      error: 'Akun belum diaktivasi. Pindah ke tab Aktivasi dulu.',
    });
    return;
  }

  if (user.status === 'DISABLED') {
    res.status(403).json({ error: 'Akun ini sedang dinonaktifkan oleh Admin.' });
    return;
  }

  if (!user.passwordHash) {
    res.status(401).json({ error: 'Akun perlu diaktivasi ulang. Hubungi Admin.' });
    return;
  }

  const ok = await bcrypt.compare(parsed.data.password, user.passwordHash);
  if (!ok) {
    res.status(401).json({ error: 'Email atau password salah.' });
    return;
  }

  const token = signAuthToken(user.id);
  setAuthCookie(res, token);

  res.json({ user: sanitizeUser(user) });
});

authRouter.post('/logout', (_req, res) => {
  clearAuthCookie(res);
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

authRouter.patch('/profile', requireAuth, async (req, res) => {
  const parsed = updateProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Input tidak valid' });
    return;
  }

  const current = db.select().from(users).where(eq(users.id, req.user!.id)).get();
  if (!current) {
    res.status(404).json({ error: 'User tidak ditemukan.' });
    return;
  }

  const updates: Partial<typeof users.$inferInsert> = {};

  if (parsed.data.name) {
    updates.name = parsed.data.name;
  }

  if (parsed.data.newPassword) {
    if (!parsed.data.currentPassword || !current.passwordHash) {
      res.status(400).json({ error: 'Masukkan password saat ini untuk mengganti password.' });
      return;
    }
    const match = await bcrypt.compare(parsed.data.currentPassword, current.passwordHash);
    if (!match) {
      res.status(400).json({ error: 'Password saat ini tidak cocok.' });
      return;
    }
    updates.passwordHash = await bcrypt.hash(parsed.data.newPassword, 10);
  }

  if (Object.keys(updates).length > 0) {
    db.update(users).set(updates).where(eq(users.id, current.id)).run();
  }

  const updated = db.select().from(users).where(eq(users.id, current.id)).get()!;
  res.json({ user: sanitizeUser(updated) });
});
