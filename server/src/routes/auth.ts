import crypto from 'node:crypto';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import { config } from '../config.js';
import { db, getSetting, sqlite } from '../db/index.js';
import { passwordResetTokens, users } from '../db/schema.js';
import {
  clearAuthCookie,
  requireAuth,
  sanitizeUser,
  setAuthCookie,
  signAuthToken,
} from '../middleware/auth.js';
import { EmailDeliveryError, sendPasswordResetOtpEmail } from '../services/emailService.js';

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

const forgotPasswordSchema = z.object({
  email: z.string().trim().email('Format email tidak valid'),
});

const resetPasswordSchema = z.object({
  email: z.string().trim().email('Format email tidak valid'),
  code: z
    .string()
    .transform((v) => v.replace(/[\s-]+/g, ''))
    .refine((v) => /^\d{6}$/.test(v), 'Kode OTP harus 6 digit angka'),
  newPassword: z.string().min(6, 'Password baru minimal 6 karakter').max(100),
});

const OTP_TTL_MS = 15 * 60 * 1000;
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;

function hashOtpCode(userId: string, code: string): string {
  return crypto
    .createHmac('sha256', config.jwtSecret)
    .update(`${userId}:${code}`)
    .digest('hex');
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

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

authRouter.post('/forgot-password', authAttemptLimiter, async (req, res) => {
  const parsed = forgotPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Email tidak valid.' });
    return;
  }

  const normalizedEmail = parsed.data.email.toLowerCase();
  const user = db.select().from(users).where(eq(users.email, normalizedEmail)).get();

  // Generic success response when email is not registered (prevents email enumeration)
  if (!user) {
    res.json({
      ok: true,
      message: 'Jika email terdaftar dan aktif, kode OTP 6 digit telah dikirim ke inbox kamu.',
    });
    return;
  }

  if (user.status === 'UNCLAIMED') {
    res.status(403).json({
      code: 'NEEDS_ACTIVATION',
      error: 'Akun ini belum diaktivasi. Pindah ke tab Aktivasi untuk langsung buat password.',
    });
    return;
  }

  if (user.status === 'DISABLED') {
    res.status(403).json({ error: 'Akun ini sedang dinonaktifkan oleh Admin.' });
    return;
  }

  const now = Date.now();
  const latestToken = db
    .select()
    .from(passwordResetTokens)
    .where(and(eq(passwordResetTokens.userId, user.id), isNull(passwordResetTokens.usedAt)))
    .orderBy(desc(passwordResetTokens.createdAt))
    .get();

  if (latestToken && now - latestToken.createdAt < OTP_RESEND_COOLDOWN_MS) {
    const waitSec = Math.ceil((OTP_RESEND_COOLDOWN_MS - (now - latestToken.createdAt)) / 1000);
    res.status(429).json({
      error: `Tunggu ${waitSec} detik sebelum kirim ulang kode OTP.`,
      retryAfterSec: waitSec,
    });
    return;
  }

  const otp = crypto.randomInt(100000, 1000000).toString();
  const tokenId = crypto.randomUUID();
  const codeHash = hashOtpCode(user.id, otp);

  const tx = sqlite.transaction(() => {
    // Invalidate previous active tokens for this user
    sqlite
      .prepare('UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL')
      .run(now, user.id);

    sqlite
      .prepare(
        `INSERT INTO password_reset_tokens (id, user_id, code_hash, expires_at, attempts, used_at, created_at)
         VALUES (?, ?, ?, ?, 0, NULL, ?)`
      )
      .run(tokenId, user.id, codeHash, now + OTP_TTL_MS, now);
  });
  tx();

  try {
    await sendPasswordResetOtpEmail({ to: user.email, name: user.name, otp });
  } catch (err) {
    // Remove token if email failed to send so cooldown isn't stuck
    db.delete(passwordResetTokens).where(eq(passwordResetTokens.id, tokenId)).run();
    if (err instanceof EmailDeliveryError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    res.status(502).json({ error: 'Gagal mengirim email OTP.' });
    return;
  }

  res.json({
    ok: true,
    message: 'Kode OTP 6 digit telah dikirim ke email kamu. Cek Inbox atau folder Junk/Spam.',
  });
});

authRouter.post('/reset-password', authAttemptLimiter, async (req, res) => {
  const parsed = resetPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Input tidak valid.' });
    return;
  }

  const normalizedEmail = parsed.data.email.toLowerCase();
  const user = db.select().from(users).where(eq(users.email, normalizedEmail)).get();
  if (!user || user.status !== 'ACTIVE') {
    res.status(400).json({ error: 'Kode OTP tidak valid atau sudah kedaluwarsa.' });
    return;
  }

  const now = Date.now();
  const tokenRow = db
    .select()
    .from(passwordResetTokens)
    .where(
      and(
        eq(passwordResetTokens.userId, user.id),
        isNull(passwordResetTokens.usedAt),
        gt(passwordResetTokens.expiresAt, now)
      )
    )
    .orderBy(desc(passwordResetTokens.createdAt))
    .get();

  if (!tokenRow) {
    res.status(400).json({
      error: 'Kode OTP tidak valid atau sudah kedaluwarsa. Minta kode OTP baru.',
    });
    return;
  }

  if (tokenRow.attempts >= OTP_MAX_ATTEMPTS) {
    db.update(passwordResetTokens)
      .set({ usedAt: now })
      .where(eq(passwordResetTokens.id, tokenRow.id))
      .run();
    res.status(429).json({
      error: 'Terlalu banyak percobaan kode salah. Minta kode OTP baru.',
    });
    return;
  }

  const candidateHash = hashOtpCode(user.id, parsed.data.code);
  if (!timingSafeHexEqual(candidateHash, tokenRow.codeHash)) {
    const nextAttempts = tokenRow.attempts + 1;
    const remaining = OTP_MAX_ATTEMPTS - nextAttempts;
    db.update(passwordResetTokens)
      .set({
        attempts: nextAttempts,
        ...(remaining <= 0 ? { usedAt: now } : {}),
      })
      .where(eq(passwordResetTokens.id, tokenRow.id))
      .run();

    res.status(400).json({
      error:
        remaining > 0
          ? `Kode OTP salah. Sisa percobaan: ${remaining}x.`
          : 'Terlalu banyak percobaan kode salah. Minta kode OTP baru.',
    });
    return;
  }

  const passwordHash = await bcrypt.hash(parsed.data.newPassword, 10);
  const tx = sqlite.transaction(() => {
    sqlite
      .prepare('UPDATE password_reset_tokens SET used_at = ? WHERE id = ?')
      .run(now, tokenRow.id);
    sqlite
      .prepare('UPDATE users SET password_hash = ? WHERE id = ?')
      .run(passwordHash, user.id);
  });
  tx();

  const updated = db.select().from(users).where(eq(users.id, user.id)).get()!;
  const authToken = signAuthToken(updated.id);
  setAuthCookie(res, authToken);

  res.json({ user: sanitizeUser(updated) });
});
