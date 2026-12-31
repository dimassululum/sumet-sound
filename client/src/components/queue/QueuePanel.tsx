import { useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Link2,
  ListMusic,
  Loader2,
  Play,
  Plus,
  Search,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type {
  ActiveSession,
  AuthUser,
  EnrichedQueueItem,
  YouTubePreviewMeta,
  YouTubeSearchResult,
} from '../../types';
import { api, ApiError } from '../../lib/api';
import { formatTime } from '../../lib/format';

interface QueuePanelProps {
  session: ActiveSession;
  queue: EnrichedQueueItem[];
  currentUser: AuthUser;
  usedQuota: number;
  onNotify: (level: 'info' | 'warning' | 'success' | 'error', msg: string) => void;
}

const YOUTUBE_URL_PATTERN = /(youtu\.be\/|youtube\.com\/|music\.youtube\.com\/)/i;

async function fetchBrowserNoembed(
  rawUrl: string
): Promise<{ title?: string; channelName?: string; thumbnailUrl?: string } | null> {
  try {
    const res = await fetch(
      `https://noembed.com/embed?url=${encodeURIComponent(rawUrl.trim())}`,
      { signal: AbortSignal.timeout(4000) }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      title?: string;
      author_name?: string;
      thumbnail_url?: string;
      error?: string;
    };
    if (data.error || !data.title) return null;
    return {
      title: data.title.trim(),
      channelName: data.author_name?.trim(),
      thumbnailUrl: data.thumbnail_url,
    };
  } catch {
    return null;
  }
}

export function QueuePanel({
  session,
  queue,
  currentUser,
  usedQuota,
  onNotify,
}: QueuePanelProps) {
  const [input, setInput] = useState('');
  const [preview, setPreview] = useState<YouTubePreviewMeta | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const [searchResults, setSearchResults] = useState<YouTubeSearchResult[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [addingVideoId, setAddingVideoId] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  const isHost = currentUser.role === 'ADMIN' || currentUser.role === 'HOST';
  const maxQuota = session.maxSongsPerUser;
  const quotaFull = usedQuota >= maxQuota;
  const isLockedForMe = session.status === 'LOCKED' && !isHost;

  const isUrlInput = YOUTUBE_URL_PATTERN.test(input.trim());

  const upcoming = queue.filter((q) => q.status === 'QUEUED');
  const history = queue.filter((q) =>
    ['PLAYED', 'SKIPPED', 'ERROR_UNEMBEDDABLE'].includes(q.status)
  );
  const existingVideoIds = new Set(
    queue
      .filter((q) => ['QUEUED', 'PLAYING', 'PLAYED', 'SKIPPED'].includes(q.status))
      .map((q) => q.youtubeVideoId)
  );

  const handlePreview = async (rawUrl: string) => {
    const trimmed = rawUrl.trim();
    if (!trimmed || !YOUTUBE_URL_PATTERN.test(trimmed)) {
      setPreview(null);
      return;
    }
    setSearchResults([]);
    setPreviewLoading(true);
    setErrorMsg(null);
    try {
      const [serverRes, browserMeta] = await Promise.all([
        api.room.previewSong(trimmed),
        fetchBrowserNoembed(trimmed),
      ]);
      const meta = serverRes.metadata;
      const isGeneric = meta.title.startsWith('YouTube Video (');
      setPreview({
        ...meta,
        title: isGeneric && browserMeta?.title ? browserMeta.title : meta.title,
        channelName:
          (isGeneric || meta.channelName === 'YouTube') && browserMeta?.channelName
            ? browserMeta.channelName
            : meta.channelName,
      });
    } catch (err) {
      setPreview(null);
      if (err instanceof ApiError) setErrorMsg(err.message);
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleQuickPaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text?.trim()) {
        setInput(text.trim());
        setErrorMsg(null);
        if (YOUTUBE_URL_PATTERN.test(text.trim())) {
          void handlePreview(text.trim());
        }
      }
    } catch {
      onNotify('info', 'Tekan Command+V / Ctrl+V langsung di kolom input.');
    }
  };

  const handleSearch = async (query: string) => {
    if (query.length < 2) {
      setErrorMsg('Ketik minimal 2 karakter untuk mencari lagu.');
      return;
    }
    setPreview(null);
    setErrorMsg(null);
    setSearchLoading(true);
    try {
      const res = await api.room.searchSongs(query);
      setSearchResults(res.results);
      if (res.results.length === 0) {
        setErrorMsg('Tidak ada hasil YouTube untuk kata kunci tersebut.');
      }
    } catch (err) {
      setSearchResults([]);
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mencari lagu.');
    } finally {
      setSearchLoading(false);
    }
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || submitting || searchLoading) return;

    // Non-URL text -> Search YouTube on Enter / Click Cari!
    if (!YOUTUBE_URL_PATTERN.test(trimmed)) {
      await handleSearch(trimmed);
      return;
    }

    // URL -> Add directly to queue
    setSubmitting(true);
    setErrorMsg(null);
    try {
      let titleHint =
        preview && !preview.title.startsWith('YouTube Video (') ? preview.title : undefined;
      let channelHint =
        preview && preview.channelName && preview.channelName !== 'YouTube'
          ? preview.channelName
          : undefined;

      if (!titleHint) {
        const browserMeta = await fetchBrowserNoembed(trimmed);
        if (browserMeta?.title) titleHint = browserMeta.title;
        if (browserMeta?.channelName) channelHint = browserMeta.channelName;
      }

      const res = await api.room.addSong({
        url: trimmed,
        title: titleHint,
        channelName: channelHint,
        durationSec: preview?.durationSec ?? null,
      });
      setInput('');
      setPreview(null);
      setSearchResults([]);
      onNotify('success', `"${res.item.title}" masuk antrean.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menambahkan lagu.');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePickSearchResult = async (result: YouTubeSearchResult) => {
    if (addingVideoId || quotaFull || isLockedForMe) return;
    setAddingVideoId(result.videoId);
    setErrorMsg(null);
    try {
      const res = await api.room.addSong({
        url: result.canonicalUrl,
        title: result.title,
        channelName: result.channelName,
        durationSec: result.durationSec,
      });
      setInput('');
      setSearchResults([]);
      onNotify('success', `"${res.item.title}" masuk antrean.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menambahkan lagu.');
    } finally {
      setAddingVideoId(null);
    }
  };

  const handleDelete = async (item: EnrichedQueueItem) => {
    try {
      await api.room.deleteSong(item.id);
      onNotify('info', `"${item.title}" dihapus dari antrean.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal menghapus lagu.');
    }
  };

  const handleMove = async (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= upcoming.length) return;
    const ids = upcoming.map((i) => i.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(targetIdx, 0, moved);
    try {
      await api.room.reorderQueue(ids);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal mengubah urutan.');
    }
  };

  const handlePlayNow = async (item: EnrichedQueueItem) => {
    try {
      await api.room.playItem(item.id);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Gagal memutar lagu.');
    }
  };

  return (
    <section className="flex flex-col rounded-2xl bg-surface border border-ink/[0.08] shadow-[0_1px_3px_rgba(22,22,20,0.04)] overflow-hidden min-h-[440px] max-h-[580px]">
      {/* Header + 2-Slot Visual Jukebox Coins */}
      <div className="px-5 pt-4 pb-3.5 border-b border-ink/[0.07] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ListMusic className="w-4 h-4 text-vermilion" />
            <h3 className="text-sm font-extrabold tracking-tight text-ink">Antrean Lagu</h3>
            <span className="font-mono text-xs text-muted">({upcoming.length})</span>
          </div>

          {/* Visual Jukebox Token Slots */}
          <div
            className="flex items-center gap-2 text-xs"
            title={`Kuota: ${usedQuota}/${maxQuota} lagu`}
          >
            <div className="flex items-center gap-1">
              {Array.from({ length: maxQuota }).map((_, idx) => {
                const used = idx < usedQuota;
                return (
                  <span
                    key={idx}
                    className={`h-2 w-2 rounded-full transition ${
                      used ? 'bg-vermilion' : 'bg-ink/15'
                    }`}
                  />
                );
              })}
            </div>
            <span
              className={`font-mono text-[11px] font-semibold ${
                quotaFull ? 'text-vermilion' : 'text-muted'
              }`}
            >
              {usedQuota}/{maxQuota}
            </span>
          </div>
        </div>

        {/* Hybrid Search + URL Request Bar */}
        <form onSubmit={(e) => void handleSubmitForm(e)} className="space-y-2.5">
          <div className="flex items-center gap-1.5 rounded-xl bg-paper border border-ink/[0.09] p-1.5 focus-within:border-ink/30 focus-within:bg-surface transition">
            {isUrlInput ? (
              <Link2 className="w-4 h-4 text-vermilion ml-2 shrink-0" />
            ) : (
              <Search className="w-4 h-4 text-faint ml-2 shrink-0" />
            )}
            <input
              type="text"
              value={input}
              disabled={quotaFull || isLockedForMe || submitting}
              onChange={(e) => {
                setInput(e.target.value);
                setErrorMsg(null);
                if (!e.target.value.trim()) {
                  setPreview(null);
                  setSearchResults([]);
                }
              }}
              onPaste={(e) => {
                const pasted = e.clipboardData.getData('text');
                if (pasted && YOUTUBE_URL_PATTERN.test(pasted)) {
                  setTimeout(() => void handlePreview(pasted), 30);
                }
              }}
              onBlur={() => {
                if (input.trim() && isUrlInput && !preview) void handlePreview(input);
              }}
              placeholder={
                isLockedForMe
                  ? 'Input dikunci'
                  : quotaFull
                    ? `Kuota penuh (${maxQuota}/${maxQuota})`
                    : 'Cari lagu atau tempel link YouTube...'
              }
              className="flex-1 min-w-0 bg-transparent px-1.5 py-1 text-xs text-ink placeholder:text-faint focus:outline-none disabled:opacity-50"
            />
            {!input && !quotaFull && !isLockedForMe && (
              <button
                type="button"
                onClick={() => void handleQuickPaste()}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-muted hover:text-ink hover:bg-subtle transition shrink-0"
                title="Tempel link dari clipboard"
              >
                <ClipboardPaste className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Paste</span>
              </button>
            )}
            {input && (
              <button
                type="button"
                onClick={() => {
                  setInput('');
                  setPreview(null);
                  setSearchResults([]);
                  setErrorMsg(null);
                }}
                className="p-1 rounded-lg text-faint hover:text-ink transition shrink-0"
                title="Bersihkan"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="submit"
              disabled={!input.trim() || quotaFull || isLockedForMe || submitting || searchLoading}
              className={`inline-flex items-center gap-1 rounded-lg disabled:opacity-35 px-3 py-1.5 text-xs font-bold text-white transition shrink-0 ${
                isUrlInput
                  ? 'bg-vermilion hover:bg-vermilion-hover'
                  : 'bg-ink hover:bg-ink/85'
              }`}
            >
              {submitting || searchLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : isUrlInput ? (
                <Plus className="w-3.5 h-3.5" />
              ) : (
                <Search className="w-3.5 h-3.5" />
              )}
              <span>{isUrlInput ? 'Tambah' : 'Cari'}</span>
            </button>
          </div>

          {previewLoading && (
            <div className="flex items-center gap-2 text-xs text-muted px-1">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-vermilion" />
              Memeriksa link YouTube...
            </div>
          )}

          {preview && !previewLoading && (
            <div className="flex items-center gap-3 rounded-xl bg-paper border border-ink/[0.08] p-2">
              <img
                src={preview.thumbnailUrl}
                alt={preview.title}
                className="w-14 h-9 rounded-lg object-cover shrink-0 bg-subtle"
              />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-ink truncate">{preview.title}</p>
                <p className="text-[11px] text-muted truncate">
                  {preview.channelName}
                  {preview.durationSec ? ` · ${formatTime(preview.durationSec)}` : ''}
                </p>
              </div>
            </div>
          )}

          {/* YouTube Search Results List */}
          {searchResults.length > 0 && (
            <div className="rounded-xl bg-paper border border-ink/[0.09] overflow-hidden">
              <div className="flex items-center justify-between px-3 py-1.5 border-b border-ink/[0.07]">
                <span className="text-[11px] font-semibold text-muted">
                  Hasil YouTube ({searchResults.length})
                </span>
                <button
                  type="button"
                  onClick={() => setSearchResults([])}
                  className="text-[11px] font-semibold text-muted hover:text-ink"
                >
                  Tutup
                </button>
              </div>
              <ul className="divide-y divide-ink/[0.06] max-h-60 overflow-y-auto">
                {searchResults.map((res) => {
                  const alreadyInSession = existingVideoIds.has(res.videoId);
                  const isAdding = addingVideoId === res.videoId;
                  return (
                    <li key={res.videoId}>
                      <button
                        type="button"
                        disabled={alreadyInSession || Boolean(addingVideoId) || quotaFull}
                        onClick={() => void handlePickSearchResult(res)}
                        className="w-full flex items-center gap-2.5 px-2.5 py-2 text-left hover:bg-surface disabled:opacity-50 transition"
                      >
                        <img
                          src={res.thumbnailUrl}
                          alt={res.title}
                          className="w-14 h-9 rounded-lg object-cover shrink-0 bg-subtle"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-semibold text-ink truncate" title={res.title}>
                            {res.title}
                          </p>
                          <p className="text-[11px] text-muted truncate">
                            {res.channelName} ·{' '}
                            <span className="font-mono">{res.durationText}</span>
                          </p>
                        </div>
                        <span className="shrink-0">
                          {alreadyInSession ? (
                            <span className="text-[10px] font-semibold text-faint px-1.5">
                              Sudah ada
                            </span>
                          ) : isAdding ? (
                            <Loader2 className="w-4 h-4 animate-spin text-vermilion" />
                          ) : (
                            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-vermilion-soft text-vermilion">
                              <Plus className="w-3.5 h-3.5" />
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {errorMsg && (
            <div className="flex items-start gap-2 rounded-xl bg-vermilion-soft px-3 py-2 text-xs text-vermilion font-medium">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}
        </form>
      </div>

      {/* Scrollable Queue Rows */}
      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-3">
        {upcoming.length === 0 ? (
          <div className="flex items-center justify-center text-center py-14 px-4">
            <p className="text-xs text-muted">Belum ada antrean</p>
          </div>
        ) : (
          <ul className="space-y-1">
            {upcoming.map((item, idx) => {
              const isMine = item.requestedBy === currentUser.id;
              return (
                <li
                  key={item.id}
                  className="group flex items-center gap-3 rounded-xl px-2.5 py-2 hover:bg-paper transition"
                >
                  <span className="w-5 text-center font-mono text-xs text-faint shrink-0 tabular-nums">
                    {idx + 1}
                  </span>
                  <img
                    src={item.thumbnailUrl}
                    alt={item.title}
                    className="w-14 h-9 rounded-lg object-cover shrink-0 bg-subtle"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-semibold text-ink truncate" title={item.title}>
                      {item.title}
                    </p>
                    <p className="text-[11px] text-muted truncate">
                      <span className={isMine ? 'font-semibold text-vermilion' : ''}>
                        {isMine ? 'Kamu' : item.requestedByName}
                      </span>
                      {item.channelName ? ` · ${item.channelName}` : ''}
                    </p>
                  </div>

                  {item.durationSec && (
                    <span className="font-mono text-[11px] text-faint tabular-nums shrink-0 group-hover:hidden">
                      {formatTime(item.durationSec)}
                    </span>
                  )}

                  {/* Clean Hover-Revealed Actions */}
                  <div className="flex items-center gap-0.5 shrink-0 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition">
                    {isHost && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handlePlayNow(item)}
                          className="p-1.5 rounded-lg text-muted hover:text-ink hover:bg-subtle transition"
                          title="Putar sekarang"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => void handleMove(idx, -1)}
                          className="p-1 rounded-lg text-muted hover:text-ink hover:bg-subtle disabled:opacity-25 transition"
                          title="Naikkan"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === upcoming.length - 1}
                          onClick={() => void handleMove(idx, 1)}
                          className="p-1 rounded-lg text-muted hover:text-ink hover:bg-subtle disabled:opacity-25 transition"
                          title="Turunkan"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                    {(isHost || isMine) && (
                      <button
                        type="button"
                        onClick={() => void handleDelete(item)}
                        className="p-1.5 rounded-lg text-muted hover:text-vermilion hover:bg-vermilion-soft transition"
                        title={isMine ? 'Hapus lagu kamu (slot kembali)' : 'Hapus dari antrean'}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {/* History in Current Session */}
        {history.length > 0 && (
          <div className="pt-2 px-2 border-t border-ink/[0.06]">
            <button
              type="button"
              onClick={() => setShowHistory((s) => !s)}
              className="flex w-full items-center justify-between text-xs font-semibold text-muted hover:text-ink py-1.5 transition"
            >
              <span>Sudah diputar ({history.length})</span>
              {showHistory ? (
                <ChevronUp className="w-4 h-4" />
              ) : (
                <ChevronDown className="w-4 h-4" />
              )}
            </button>

            {showHistory && (
              <ul className="mt-1 space-y-1">
                {history.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center gap-2.5 rounded-xl px-2 py-1.5 text-xs text-muted"
                  >
                    {item.status === 'ERROR_UNEMBEDDABLE' ? (
                      <XCircle className="w-3.5 h-3.5 text-vermilion shrink-0" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5 text-faint shrink-0" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-ink/75">{item.title}</p>
                      <p className="text-[10px] text-faint truncate">
                        {item.requestedByName} ·{' '}
                        {item.status === 'ERROR_UNEMBEDDABLE'
                          ? 'Embed diblokir (kuota kembali)'
                          : item.status === 'SKIPPED'
                            ? 'Dilewati'
                            : 'Selesai'}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
