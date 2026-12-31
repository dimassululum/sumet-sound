export type UserRole = 'ADMIN' | 'HOST' | 'MEMBER';
export type UserStatus = 'UNCLAIMED' | 'ACTIVE' | 'DISABLED';
export type SessionStatus = 'OPEN' | 'LOCKED' | 'CLOSED';
export type PlaybackStatus = 'IDLE' | 'PLAYING' | 'PAUSED';
export type QueueItemStatus =
  | 'QUEUED'
  | 'PLAYING'
  | 'PLAYED'
  | 'SKIPPED'
  | 'ERROR_UNEMBEDDABLE';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  status: UserStatus;
  activatedAt: number | null;
  createdAt: number;
}

export interface EnrichedQueueItem {
  id: string;
  sessionId: string;
  requestedBy: string;
  requestedByName: string;
  youtubeVideoId: string;
  youtubeUrl: string;
  title: string;
  channelName: string;
  thumbnailUrl: string;
  durationSec: number | null;
  position: number;
  status: QueueItemStatus;
  errorReason: string | null;
  createdAt: number;
}

export interface ChatReplyPreview {
  id: string;
  userName: string;
  message: string;
  hasImage: boolean;
}

export interface EnrichedChatMessage {
  id: string;
  sessionId: string;
  userId: string;
  userName: string;
  userRole: UserRole;
  message: string;
  imageUrl: string | null;
  replyTo: ChatReplyPreview | null;
  createdAt: number;
}

export interface OnlineUser {
  userId: string;
  name: string;
  role: UserRole;
  connections: number;
  hasTv: boolean;
}

export interface MentionUser {
  userId: string;
  name: string;
  role: UserRole;
  online: boolean;
}

export interface SkipVoteState {
  itemId: string | null;
  count: number;
  required: number;
  voterIds: string[];
}

export interface ActiveSession {
  id: string;
  title: string;
  status: SessionStatus;
  maxSongsPerUser: number;
  createdBy: string;
  createdByName: string;
  currentItemId: string | null;
  playbackStatus: PlaybackStatus;
  playbackStartedAtMs: number | null;
  playbackPausedAtSec: number;
  createdAt: number;
  closedAt: number | null;
}

export interface RoomSnapshot {
  serverTimeMs: number;
  session: ActiveSession | null;
  queue: EnrichedQueueItem[];
  chat: EnrichedChatMessage[];
  onlineUsers: OnlineUser[];
  mentionUsers: MentionUser[];
  skipVotes: SkipVoteState;
  userQuotaCounts: Record<string, number>;
}

export interface FloatingReaction {
  id: string;
  emoji: string;
  userId: string;
  userName: string;
  at: number;
  leftPercent: number;
}

export interface ToastNotice {
  id: string;
  level: 'info' | 'warning' | 'success' | 'error';
  message: string;
}

export interface AdminSettings {
  officeJoinCode: string;
  registrationEnabled: boolean;
  appUrl: string;
}

export interface AdminUsersResponse {
  users: AuthUser[];
  stats: {
    total: number;
    active: number;
    unclaimed: number;
    disabled: number;
    hosts: number;
  };
}

export interface SessionHistorySummary {
  id: string;
  title: string;
  status: SessionStatus;
  maxSongsPerUser: number;
  createdAt: number;
  closedAt: number | null;
  createdByName: string;
  totalSongs: number;
  playedSongs: number;
}

export interface YouTubePreviewMeta {
  videoId: string;
  canonicalUrl: string;
  title: string;
  channelName: string;
  thumbnailUrl: string;
  durationSec: number | null;
}

export interface YouTubeSearchResult {
  videoId: string;
  canonicalUrl: string;
  title: string;
  channelName: string;
  thumbnailUrl: string;
  durationText: string;
  durationSec: number | null;
}

export interface GiphyGifItem {
  id: string;
  title: string;
  previewUrl: string;
  url: string;
  width: number;
  height: number;
}
