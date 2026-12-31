import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import {
  AUTH_COOKIE_NAME,
  parseCookieHeader,
  verifyTokenAndGetUser,
  type AuthUser,
} from '../middleware/auth.js';
import { roomManager } from '../services/roomManager.js';

export function setupSocketServer(httpServer: HttpServer): Server {
  const io = new Server(httpServer, {
    cors: {
      origin: true,
      credentials: true,
    },
    pingInterval: 20000,
    pingTimeout: 15000,
  });

  io.use((socket, next) => {
    const cookies = parseCookieHeader(socket.handshake.headers.cookie);
    const token = cookies[AUTH_COOKIE_NAME];
    const user = verifyTokenAndGetUser(token);
    if (!user) {
      next(new Error('UNAUTHORIZED'));
      return;
    }
    socket.data.user = user;
    next();
  });

  roomManager.attachIO(io);

  io.on('connection', (socket) => {
    const user = socket.data.user as AuthUser;
    const isTvMode = socket.handshake.query.mode === 'tv';

    let lastChatAt = 0;
    let lastReactionAt = 0;

    roomManager.addPresence({
      socketId: socket.id,
      userId: user.id,
      name: user.name,
      role: user.role,
      isTvMode,
    });

    // Send immediate authoritative snapshot on connect
    socket.emit('room:state', roomManager.getRoomSnapshot());

    socket.on(
      'sync:ping',
      (
        payload: { clientTimeMs?: number } | undefined,
        callback?: (res: { serverTimeMs: number; clientTimeMs: number }) => void
      ) => {
        if (typeof callback === 'function') {
          callback({
            serverTimeMs: Date.now(),
            clientTimeMs: Number(payload?.clientTimeMs || Date.now()),
          });
        }
      }
    );

    socket.on(
      'chat:send',
      (
        payload:
          | { message?: string; imageUrl?: string | null; replyToId?: string | null }
          | undefined
      ) => {
        const now = Date.now();
        if (now - lastChatAt < 350) return;
        lastChatAt = now;
        if (typeof payload?.message === 'string' || typeof payload?.imageUrl === 'string') {
          roomManager.addChatMessage(
            user,
            payload?.message || '',
            payload?.imageUrl || null,
            payload?.replyToId || null
          );
        }
      }
    );

    socket.on('reaction:send', (payload: { emoji?: string } | undefined) => {
      const now = Date.now();
      if (now - lastReactionAt < 200) return;
      lastReactionAt = now;
      if (typeof payload?.emoji === 'string') {
        roomManager.sendReaction(user, payload.emoji);
      }
    });

    socket.on(
      'player:reportMeta',
      (payload: { itemId?: string; durationSec?: number; title?: string } | undefined) => {
        if (typeof payload?.itemId === 'string') {
          roomManager.reportTrackMetadata(payload.itemId, payload.durationSec, payload.title);
        }
      }
    );

    socket.on('player:ended', (payload: { itemId?: string } | undefined) => {
      if (typeof payload?.itemId === 'string') {
        roomManager.reportTrackEnded(user, payload.itemId);
      }
    });

    socket.on(
      'player:error',
      (payload: { itemId?: string; errorCode?: number } | undefined) => {
        if (typeof payload?.itemId === 'string' && typeof payload?.errorCode === 'number') {
          roomManager.reportEmbedError(user, payload.itemId, payload.errorCode);
        }
      }
    );

    socket.on('disconnect', () => {
      roomManager.removePresence(socket.id);
    });
  });

  return io;
}
