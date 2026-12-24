import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { config } from './config.js';
import { initDatabase } from './db/index.js';
import { authRouter } from './routes/auth.js';
import { adminRouter } from './routes/admin.js';
import { sessionsRouter } from './routes/sessions.js';
import { setupSocketServer } from './socket/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

initDatabase();

const app = express();
app.set('trust proxy', 1);

app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  })
);

if (!config.isProd) {
  app.use(
    cors({
      origin: true,
      credentials: true,
    })
  );
}

app.use(cookieParser());
app.use(express.json({ limit: '8mb' }));

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    app: 'Sumet Sound',
    time: Date.now(),
  });
});

app.use('/api/auth', authRouter);
app.use('/api/admin', adminRouter);
app.use('/api', sessionsRouter);

// Serve built React frontend if available
const clientDistDir = path.resolve(__dirname, '../../client/dist');
if (fs.existsSync(clientDistDir)) {
  app.use(express.static(clientDistDir));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) {
      next();
      return;
    }
    res.sendFile(path.join(clientDistDir, 'index.html'));
  });
}

const httpServer = http.createServer(app);
setupSocketServer(httpServer);

httpServer.listen(config.port, '0.0.0.0', () => {
  console.log(
    `[Sumet Sound] Server listening on http://localhost:${config.port} (${config.nodeEnv})`
  );
});
