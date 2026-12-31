import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load root .env first, then server/.env if present
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../.env') });

export const config = {
  port: Number(process.env.PORT || 3001),
  nodeEnv: process.env.NODE_ENV || 'development',
  isProd: process.env.NODE_ENV === 'production',
  appUrl: process.env.APP_URL || 'http://localhost:5173',
  jwtSecret: process.env.JWT_SECRET || 'sumet-sound-dev-secret-change-in-prod',
  databasePath: path.resolve(
    __dirname,
    '../../',
    process.env.DATABASE_PATH || './data/sumetsound.db'
  ),
  adminSeed: {
    email: (process.env.ADMIN_EMAIL || 'admin@sumetsound.local').trim().toLowerCase(),
    name: (process.env.ADMIN_NAME || 'Admin Sumet').trim(),
    password: process.env.ADMIN_PASSWORD || 'ChangeMe123!',
  },
  defaultJoinCode: (process.env.DEFAULT_JOIN_CODE || 'SUMET-2026').trim(),
  youtubeApiKey: (process.env.YOUTUBE_API_KEY || '').trim(),
  resendApiKey: (process.env.RESEND_API_KEY || '').trim(),
  resendFrom: (process.env.RESEND_FROM || 'Sumet Sound <noreply@dimass.web.id>').trim(),
  giphyApiKey: (process.env.GIPHY_API_KEY || '').trim(),
};
