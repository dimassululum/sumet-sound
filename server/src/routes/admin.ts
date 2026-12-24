import crypto from 'node:crypto';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { desc, eq } from 'drizzle-orm';
import { config } from '../config.js';
import { db, getSetting, setSetting, sqlite } from '../db/index.js';
import { users, type UserRole } from '../db/schema.js';
import { requireAuth, requireRole, sanitizeUser } from '../middleware/auth.js';

export const adminRouter = Router();

adminRouter.use(requireAuth, requireRole('ADMIN'));

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function deriveNameFromEmail(email: string): string {
  const local = email.split('@')[0] || 'Karyawan';
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ')
    .slice(0, 60);
}

/**
 * Supports:
 * - Plain emails per line: budi@kantor.com
 * - CSV / TSV: "Budi Santoso, budi@kantor.com" or "budi@kantor.com, Budi Santoso"
 * - Microsoft Outlook paste: "Budi Santoso <budi@kantor.com>; Siti Rahma <siti@kantor.com>"
 */
export function parseEmployeeEntries(rawText: string): {
  valid: Array<{ email: string; name: string }>;
  invalid: string[];
} {
  const seen = new Set<string>();
  const valid: Array<{ email: string; name: string }> = [];
  const invalid: string[] = [];

  // Split by newlines or semicolons (Outlook uses `;` between recipients)
  const chunks = rawText
    .split(/[\r\n;]+/)
    .map((line) => line.trim())
    .filter(Boolean);

  for (const chunk of chunks) {
    // Skip CSV header rows like "name,email" or "email,nama"
    if (/^(nama|name|email)[,\t ]+(nama|name|email)$/i.test(chunk)) {
      continue;
    }

    // 1. Outlook / RFC format: "Display Name <user@domain.com>"
    const angleMatch = chunk.match(/^(.*?)<\s*([^\s<>@]+@[^\s<>@]+\.[^\s<>@]+)\s*>$/);
    if (angleMatch) {
      const rawName = angleMatch[1].replace(/^["']|["']$/g, '').trim();
      const email = angleMatch[2].trim().toLowerCase();
      if (!seen.has(email)) {
        seen.add(email);
        valid.push({
          email,
          name: rawName || deriveNameFromEmail(email),
        });
      }
      continue;
    }

    // 2. Comma or Tab separated (CSV/Excel paste)
    if (chunk.includes(',') || chunk.includes('\t')) {
      const parts = chunk
        .split(/[,\t]/)
        .map((p) => p.replace(/^["']|["']$/g, '').trim())
        .filter(Boolean);

      const emailPart = parts.find((p) => EMAIL_REGEX.test(p));
      if (emailPart) {
        const email = emailPart.toLowerCase();
        const namePart = parts.find((p) => p !== emailPart && !EMAIL_REGEX.test(p));
        if (!seen.has(email)) {
          seen.add(email);
          valid.push({
            email,
            name: (namePart || deriveNameFromEmail(email)).slice(0, 60),
          });
        }
        continue;
      }
    }

    // 3. Single email token
    const cleaned = chunk.replace(/^["']|["']$/g, '').trim().toLowerCase();
    if (EMAIL_REGEX.test(cleaned)) {
      if (!seen.has(cleaned)) {
        seen.add(cleaned);
        valid.push({ email: cleaned, name: deriveNameFromEmail(cleaned) });
      }
    } else {
      invalid.push(chunk);
    }
  }

  return { valid, invalid };
}

function generateReadablePassword(): string {
  // Excludes ambiguous characters: 0, O, 1, l, I
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(10);
  let out = '';
  for (let i = 0; i < 10; i++) {
    if (i === 4 || i === 8) out += '-';
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

adminRouter.get('/settings', (_req, res) => {
  res.json({
    officeJoinCode: getSetting('office_join_code', config.defaultJoinCode),
    registrationEnabled: getSetting('registration_enabled', 'true') === 'true',
    appUrl: config.appUrl,
  });
});

const updateSettingsSchema = z.object({
  officeJoinCode: z
    .string()
    .trim()
    .min(3, 'Kode Kantor minimal 3 karakter')
    .max(40, 'Kode Kantor maksimal 40 karakter')
    .optional(),
  registrationEnabled: z.boolean().optional(),
});

adminRouter.patch('/settings', (req, res) => {
  const parsed = updateSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Input tidak valid' });
    return;
  }

  if (parsed.data.officeJoinCode !== undefined) {
    setSetting('office_join_code', parsed.data.officeJoinCode);
  }
  if (parsed.data.registrationEnabled !== undefined) {
    setSetting('registration_enabled', parsed.data.registrationEnabled ? 'true' : 'false');
  }

  res.json({
    officeJoinCode: getSetting('office_join_code', config.defaultJoinCode),
    registrationEnabled: getSetting('registration_enabled', 'true') === 'true',
    appUrl: config.appUrl,
  });
});

adminRouter.get('/users', (_req, res) => {
  const rows = db.select().from(users).orderBy(desc(users.createdAt)).all();
  const list = rows.map(sanitizeUser);
  const stats = {
    total: list.length,
    active: list.filter((u) => u.status === 'ACTIVE').length,
    unclaimed: list.filter((u) => u.status === 'UNCLAIMED').length,
    disabled: list.filter((u) => u.status === 'DISABLED').length,
    hosts: list.filter((u) => u.role === 'HOST' || u.role === 'ADMIN').length,
  };
  res.json({ users: list, stats });
});

const importSchema = z.object({
  rawText: z.string().min(1, 'Daftar email tidak boleh kosong'),
});

adminRouter.post('/users/import', (req, res) => {
  const parsed = importSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Input tidak valid' });
    return;
  }

  const { valid, invalid } = parseEmployeeEntries(parsed.data.rawText);
  if (valid.length === 0) {
    res.status(400).json({
      error: 'Tidak ada alamat email valid yang ditemukan.',
      invalid,
    });
    return;
  }

  const added: Array<{ email: string; name: string }> = [];
  const skippedExisting: string[] = [];
  const now = Date.now();

  const checkStmt = sqlite.prepare('SELECT id FROM users WHERE email = ?');
  const insertStmt = sqlite.prepare(`
    INSERT INTO users (id, email, name, password_hash, role, status, activated_at, created_at)
    VALUES (?, ?, ?, NULL, 'MEMBER', 'UNCLAIMED', NULL, ?)
  `);

  const tx = sqlite.transaction(() => {
    for (const entry of valid) {
      const exists = checkStmt.get(entry.email);
      if (exists) {
        skippedExisting.push(entry.email);
      } else {
        insertStmt.run(crypto.randomUUID(), entry.email, entry.name, now);
        added.push(entry);
      }
    }
  });
  tx();

  res.status(201).json({
    addedCount: added.length,
    skippedCount: skippedExisting.length,
    invalidCount: invalid.length,
    added,
    skippedExisting,
    invalid,
  });
});

const roleSchema = z.object({
  role: z.enum(['ADMIN', 'HOST', 'MEMBER']),
});

adminRouter.patch('/users/:id/role', (req, res) => {
  const parsed = roleSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Role tidak valid.' });
    return;
  }

  const target = db.select().from(users).where(eq(users.id, String(req.params.id))).get();
  if (!target) {
    res.status(404).json({ error: 'Karyawan tidak ditemukan.' });
    return;
  }

  const newRole: UserRole = parsed.data.role;
  if (target.role === 'ADMIN' && newRole !== 'ADMIN') {
    const adminCount = sqlite
      .prepare("SELECT COUNT(*) as count FROM users WHERE role = 'ADMIN' AND status = 'ACTIVE'")
      .get() as { count: number };
    if (adminCount.count <= 1) {
      res.status(400).json({ error: 'Minimal harus ada 1 Admin aktif di sistem.' });
      return;
    }
  }

  db.update(users).set({ role: newRole }).where(eq(users.id, target.id)).run();
  const updated = db.select().from(users).where(eq(users.id, target.id)).get()!;
  res.json({ user: sanitizeUser(updated) });
});

const statusSchema = z.object({
  status: z.enum(['ACTIVE', 'UNCLAIMED', 'DISABLED']).optional(),
  disabled: z.boolean().optional(),
});

adminRouter.patch('/users/:id/status', async (req, res) => {
  const parsed = statusSchema.safeParse(req.body);
  if (!parsed.success || (!parsed.data.status && parsed.data.disabled === undefined)) {
    res.status(400).json({ error: 'Status tidak valid.' });
    return;
  }

  const target = db.select().from(users).where(eq(users.id, String(req.params.id))).get();
  if (!target) {
    res.status(404).json({ error: 'Karyawan tidak ditemukan.' });
    return;
  }

  const requestedStatus =
    parsed.data.status ??
    (parsed.data.disabled ? 'DISABLED' : target.passwordHash ? 'ACTIVE' : 'UNCLAIMED');

  if (target.id === req.user!.id && requestedStatus !== 'ACTIVE') {
    res.status(400).json({ error: 'Tidak bisa mengubah status akun sendiri.' });
    return;
  }

  if (target.role === 'ADMIN' && target.status === 'ACTIVE' && requestedStatus !== 'ACTIVE') {
    const adminCount = sqlite
      .prepare("SELECT COUNT(*) as count FROM users WHERE role = 'ADMIN' AND status = 'ACTIVE'")
      .get() as { count: number };
    if (adminCount.count <= 1) {
      res.status(400).json({ error: 'Minimal harus ada 1 Admin aktif di sistem.' });
      return;
    }
  }

  if (requestedStatus === 'UNCLAIMED') {
    db.update(users)
      .set({
        status: 'UNCLAIMED',
        passwordHash: null,
        activatedAt: null,
      })
      .where(eq(users.id, target.id))
      .run();
    const updated = db.select().from(users).where(eq(users.id, target.id)).get()!;
    res.json({ user: sanitizeUser(updated) });
    return;
  }

  if (requestedStatus === 'ACTIVE' && !target.passwordHash) {
    const temporaryPassword = generateReadablePassword();
    const passwordHash = await bcrypt.hash(temporaryPassword, 10);
    db.update(users)
      .set({
        status: 'ACTIVE',
        passwordHash,
        activatedAt: Date.now(),
      })
      .where(eq(users.id, target.id))
      .run();
    const updated = db.select().from(users).where(eq(users.id, target.id)).get()!;
    res.json({ user: sanitizeUser(updated), temporaryPassword });
    return;
  }

  db.update(users).set({ status: requestedStatus }).where(eq(users.id, target.id)).run();
  const updated = db.select().from(users).where(eq(users.id, target.id)).get()!;
  res.json({ user: sanitizeUser(updated) });
});

const resetSchema = z.object({
  mode: z.enum(['unclaim', 'temp_password']),
});

adminRouter.post('/users/:id/reset', async (req, res) => {
  const parsed = resetSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Mode reset tidak valid.' });
    return;
  }

  const target = db.select().from(users).where(eq(users.id, String(req.params.id))).get();
  if (!target) {
    res.status(404).json({ error: 'Karyawan tidak ditemukan.' });
    return;
  }

  if (target.id === req.user!.id) {
    res.status(400).json({ error: 'Gunakan menu profil untuk mengubah password sendiri.' });
    return;
  }

  if (parsed.data.mode === 'unclaim') {
    db.update(users)
      .set({
        passwordHash: null,
        status: 'UNCLAIMED',
        activatedAt: null,
      })
      .where(eq(users.id, target.id))
      .run();

    const updated = db.select().from(users).where(eq(users.id, target.id)).get()!;
    res.json({ user: sanitizeUser(updated), mode: 'unclaim' });
    return;
  }

  const temporaryPassword = generateReadablePassword();
  const passwordHash = await bcrypt.hash(temporaryPassword, 10);
  db.update(users)
    .set({
      passwordHash,
      status: 'ACTIVE',
      activatedAt: target.activatedAt || Date.now(),
    })
    .where(eq(users.id, target.id))
    .run();

  const updated = db.select().from(users).where(eq(users.id, target.id)).get()!;
  res.json({
    user: sanitizeUser(updated),
    mode: 'temp_password',
    temporaryPassword,
  });
});

adminRouter.delete('/users/:id', (req, res) => {
  const target = db.select().from(users).where(eq(users.id, String(req.params.id))).get();
  if (!target) {
    res.status(404).json({ error: 'Karyawan tidak ditemukan.' });
    return;
  }

  if (target.id === req.user!.id) {
    res.status(400).json({ error: 'Tidak bisa menghapus akun sendiri.' });
    return;
  }

  try {
    db.delete(users).where(eq(users.id, target.id)).run();
    res.json({ ok: true });
  } catch {
    res.status(409).json({
      error:
        'Akun sudah punya riwayat sesi/lagu sehingga tidak bisa dihapus permanen. Gunakan tombol Nonaktifkan.',
    });
  }
});
