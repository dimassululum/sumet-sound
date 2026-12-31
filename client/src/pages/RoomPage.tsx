import { Disc3, Loader2, Plus } from 'lucide-react';
import type { AuthUser, RoomSnapshot } from '../types';
import { QueuePanel } from '../components/queue/QueuePanel';
import { LiveChatPanel } from '../components/social/SocialPanel';

interface RoomPageProps {
  snapshot: RoomSnapshot | null;
  user: AuthUser;
  isHost: boolean;
  isMiniPlayer: boolean;
  onOpenCreateSession: () => void;
  onNotify: (level: 'info' | 'warning' | 'success' | 'error', msg: string) => void;
  onSendChat: (msg: string, imageUrl?: string | null, replyToId?: string | null) => void;
}

export function RoomPage({
  snapshot,
  user,
  isHost,
  isMiniPlayer,
  onOpenCreateSession,
  onNotify,
  onSendChat,
}: RoomPageProps) {
  const session = snapshot?.session || null;
  const queue = snapshot?.queue || [];
  const chat = snapshot?.chat || [];
  const myUsedQuota = snapshot?.userQuotaCounts[user.id] || 0;

  return (
    <div
      className={`mx-auto max-w-6xl px-4 sm:px-6 ${
        session ? 'pt-5' : 'pt-4 sm:pt-6'
      } ${isMiniPlayer ? 'pb-28' : 'pb-10'}`}
    >
      {!snapshot ? (
        <div className="flex h-[65vh] flex-col items-center justify-center gap-3 text-muted">
          <Loader2 className="w-6 h-6 animate-spin text-vermilion" />
          <p className="text-xs font-medium">Menghubungkan ke Sumet Sound...</p>
        </div>
      ) : !session ? (
        <div className="mx-auto max-w-sm my-20 text-center space-y-4">
          <Disc3 className="w-8 h-8 text-muted mx-auto" />
          <h2 className="text-lg font-extrabold tracking-tight text-ink">Belum ada sesi aktif</h2>
          {isHost && (
            <button
              type="button"
              onClick={onOpenCreateSession}
              className="inline-flex items-center gap-1.5 rounded-full bg-ink hover:bg-ink/85 px-5 py-2.5 text-xs font-bold text-white transition"
            >
              <Plus className="w-4 h-4" />
              Buka Sesi Baru
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
          <QueuePanel
            session={session}
            queue={queue}
            currentUser={user}
            usedQuota={myUsedQuota}
            onNotify={onNotify}
          />

          <LiveChatPanel
            messages={chat}
            currentUserId={user.id}
            currentUserName={user.name}
            mentionUsers={snapshot?.mentionUsers || []}
            onSend={onSendChat}
            onNotify={onNotify}
            disabled={!session}
          />
        </div>
      )}
    </div>
  );
}
