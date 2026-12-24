import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { eq } from 'drizzle-orm';
import { config } from '../config.js';
import { db } from '../db/index.js';
import { users, type UserRole, type UserStatus } from '../db/schema.js';

export const AUTH_COOKIE_NAME = 'sumet_token';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  status: UserStatus;
  activatedAt: number | null;
  createdAt: number;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export function sanitizeUser(row: typeof users.$inferSelect): AuthUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    status: row.status,
    activatedAt: row.activatedAt,
    createdAt: row.createdAt,
  };
}

export function signAuthToken(userId: string): string {
  return jwt.sign({ sub: userId }, config.jwtSecret, { expiresIn: '30d' });
}

export function setAuthCookie(res: Response, token: string): void {
  const isHttps = config.isProd && config.appUrl.startsWith('https://');
  res.cookie(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttps,
    path: '/',
    maxAge: 30 * 24 * 60 * 60 * 1000,
  });
}

export function clearAuthCookie(res: Response): void {
  const isHttps = config.isProd && config.appUrl.startsWith('https://');
  res.clearCookie(AUTH_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttps,
    path: '/',
  });
}

export function verifyTokenAndGetUser(token?: string): AuthUser | null {
  if (!token) return null;
  try {
    const payload = jwt.verify(token, config.jwtSecret) as { sub?: string };
    if (!payload?.sub) return null;

    const row = db
      .select()
      .from(users)
      .where(eq(users.id, payload.sub))
      .get();

    if (!row || row.status !== 'ACTIVE') return null;
    return sanitizeUser(row);
  } catch {
    return null;
  }
}

export function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = decodeURIComponent(part.slice(idx + 1).trim());
    result[key] = value;
  }
  return result;
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = req.cookies?.[AUTH_COOKIE_NAME] as string | undefined;
  const user = verifyTokenAndGetUser(token);
  if (!user) {
    res.status(401).json({ error: 'Silakan login terlebih dahulu.' });
    return;
  }
  req.user = user;
  next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Silakan login terlebih dahulu.' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: 'Kamu tidak punya izin untuk aksi ini.' });
      return;
    }
    next();
  };
}
