import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type {
  EnrichedChatMessage,
  FloatingReaction,
  MentionUser,
  OnlineUser,
  RoomSnapshot,
  SkipVoteState,
  ToastNotice,
} from '../types';

export function useRoom(mode: 'room' | 'tv' = 'room') {
  const [snapshot, setSnapshot] = useState<RoomSnapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [reactions, setReactions] = useState<FloatingReaction[]>([]);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);
  const socketRef = useRef<Socket | null>(null);

  const pushToast = useCallback((level: ToastNotice['level'], message: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, level, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    const socket = io({
      withCredentials: true,
      query: { mode },
      transports: ['websocket', 'polling'],
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
    });
    socketRef.current = socket;

    const calibrateClock = () => {
      const t0 = Date.now();
      socket.emit(
        'sync:ping',
        { clientTimeMs: t0 },
        (res?: { serverTimeMs: number; clientTimeMs: number }) => {
          if (!res) return;
          const t1 = Date.now();
          const rtt = t1 - t0;
          const estimatedServerNow = res.serverTimeMs + rtt / 2;
          setClockOffsetMs(estimatedServerNow - t1);
        }
      );
    };

    socket.on('connect', () => {
      setConnected(true);
      calibrateClock();
    });

    socket.on('disconnect', () => {
      setConnected(false);
    });

    socket.on('room:state', (state: RoomSnapshot) => {
      setSnapshot(state);
    });

    socket.on(
      'room:presence',
      (payload: {
        onlineUsers: OnlineUser[];
        mentionUsers?: MentionUser[];
        skipVotes?: SkipVoteState;
      }) => {
        setSnapshot((prev) =>
          prev
            ? {
                ...prev,
                onlineUsers: payload.onlineUsers,
                mentionUsers: payload.mentionUsers ?? prev.mentionUsers,
                skipVotes: payload.skipVotes ?? prev.skipVotes,
              }
            : prev
        );
      }
    );

    socket.on('chat:message', (msg: EnrichedChatMessage) => {
      setSnapshot((prev) => {
        if (!prev || !prev.session || prev.session.id !== msg.sessionId) return prev;
        if (prev.chat.some((c) => c.id === msg.id)) return prev;
        return {
          ...prev,
          chat: [...prev.chat.slice(-99), msg],
        };
      });
    });

    socket.on(
      'room:reaction',
      (payload: { id: string; emoji: string; userId: string; userName: string; at: number }) => {
        const leftPercent = 12 + Math.floor(Math.random() * 76);
        const entry: FloatingReaction = { ...payload, leftPercent };
        setReactions((prev) => [...prev.slice(-24), entry]);
        setTimeout(() => {
          setReactions((prev) => prev.filter((r) => r.id !== entry.id));
        }, 2900);
      }
    );

    socket.on(
      'room:toast',
      (payload: { level: ToastNotice['level']; message: string }) => {
        pushToast(payload.level, payload.message);
      }
    );

    const pingInterval = setInterval(() => {
      if (socket.connected) calibrateClock();
    }, 60_000);

    return () => {
      clearInterval(pingInterval);
      socket.disconnect();
      socketRef.current = null;
    };
  }, [mode, pushToast]);

  const sendChat = useCallback(
    (message: string, imageUrl?: string | null, replyToId?: string | null) => {
      socketRef.current?.emit('chat:send', {
        message,
        imageUrl: imageUrl || null,
        replyToId: replyToId || null,
      });
    },
    []
  );

  const sendReaction = useCallback((emoji: string) => {
    socketRef.current?.emit('reaction:send', { emoji });
  }, []);

  const reportTrackMeta = useCallback((itemId: string, durationSec?: number, title?: string) => {
    socketRef.current?.emit('player:reportMeta', { itemId, durationSec, title });
  }, []);

  const reportTrackEnded = useCallback((itemId: string) => {
    socketRef.current?.emit('player:ended', { itemId });
  }, []);

  const reportEmbedError = useCallback((itemId: string, errorCode: number) => {
    socketRef.current?.emit('player:error', { itemId, errorCode });
  }, []);

  return {
    snapshot,
    connected,
    clockOffsetMs,
    reactions,
    toasts,
    pushToast,
    dismissToast,
    sendChat,
    sendReaction,
    reportTrackMeta,
    reportTrackEnded,
    reportEmbedError,
  };
}
