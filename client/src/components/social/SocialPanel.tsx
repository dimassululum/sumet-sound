import { useEffect, useMemo, useRef, useState } from 'react';
import { ImagePlus, Loader2, MessageSquare, Reply, Send, Smile, X } from 'lucide-react';
import type { EnrichedChatMessage, MentionUser } from '../../types';
import { api } from '../../lib/api';
import { formatClockTime, getInitials } from '../../lib/format';
import { EmojiPickerPopover } from '../EmojiPickerPopover';
import { GifPickerPopover } from '../GifPickerPopover';

interface LiveChatPanelProps {
  messages: EnrichedChatMessage[];
  currentUserId: string;
  currentUserName: string;
  mentionUsers: MentionUser[];
  onSend: (msg: string, imageUrl?: string | null, replyToId?: string | null) => void;
  onNotify?: (level: 'info' | 'warning' | 'success' | 'error', msg: string) => void;
  disabled?: boolean;
}

const ALLOWED_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function prepareImageDataUrl(file: File): Promise<string> {
  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    throw new Error('Format gambar harus PNG, JPG, WebP, atau GIF.');
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error('Ukuran file terlalu besar (maks 10 MB).');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Gagal membaca gambar.'));
    };
    reader.onerror = () => reject(new Error('Gagal membaca gambar.'));
    reader.readAsDataURL(file);
  });

  if (file.type === 'image/gif' || file.size <= 700 * 1024) {
    return rawDataUrl;
  }

  return new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1600;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const scale = maxDim / Math.max(width, height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(rawDataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      const compressed = canvas.toDataURL('image/webp', 0.84);
      resolve(
        compressed.startsWith('data:image/webp') ? compressed : canvas.toDataURL('image/jpeg', 0.85)
      );
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });
}

function findActiveMention(
  text: string,
  cursorPos: number
): { start: number; query: string } | null {
  const before = text.slice(0, cursorPos);
  const atIndex = before.lastIndexOf('@');
  if (atIndex === -1) return null;
  // Require start of string or whitespace before '@'
  if (atIndex > 0 && !/\s/.test(before[atIndex - 1])) return null;
  const query = before.slice(atIndex + 1);
  if (query.length > 30 || /\n/.test(query)) return null;
  return { start: atIndex, query };
}

export function LiveChatPanel({
  messages,
  currentUserId,
  currentUserName,
  mentionUsers,
  onSend,
  onNotify,
  disabled,
}: LiveChatPanelProps) {
  const [text, setText] = useState('');
  const [cursorPos, setCursorPos] = useState(0);
  const [mentionIdx, setMentionIdx] = useState(0);
  const [dismissedAtIndex, setDismissedAtIndex] = useState<number | null>(null);
  const [pendingImage, setPendingImage] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [gifOpen, setGifOpen] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [replyTarget, setReplyTarget] = useState<EnrichedChatMessage | null>(null);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);

  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const msgRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  useEffect(() => {
    if (!lightboxUrl) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxUrl(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [lightboxUrl]);

  // Build mention regex sorted by longest nickname first so multi-word nicknames match cleanly!
  const mentionRegex = useMemo(() => {
    const names = Array.from(
      new Set([currentUserName, ...mentionUsers.map((u) => u.name)].filter(Boolean))
    ).sort((a, b) => b.length - a.length);
    if (names.length === 0) return null;
    const pattern = names.map((n) => `@${escapeRegex(n)}`).join('|');
    return new RegExp(`(${pattern})(?=$|[\\s.,!?;:)])`, 'gi');
  }, [mentionUsers, currentUserName]);

  const activeMention = useMemo(() => {
    const found = findActiveMention(text, cursorPos);
    if (!found) return null;
    if (dismissedAtIndex !== null && found.start === dismissedAtIndex) return null;
    // Also auto-close if user finished typing a full nickname followed by a space
    if (/\s$/.test(found.query)) {
      const trimmed = found.query.trim().toLowerCase();
      if (mentionUsers.some((u) => u.name.toLowerCase() === trimmed)) {
        return null;
      }
    }
    return found;
  }, [text, cursorPos, dismissedAtIndex, mentionUsers]);

  const mentionSuggestions = useMemo(() => {
    if (!activeMention) return [];
    const q = activeMention.query.trim().toLowerCase();
    return mentionUsers
      .filter((u) => !q || u.name.toLowerCase().includes(q))
      .slice(0, 6);
  }, [activeMention, mentionUsers]);

  useEffect(() => {
    setMentionIdx(0);
  }, [activeMention?.query]);

  const insertMention = (picked: MentionUser) => {
    if (!activeMention) return;
    const before = text.slice(0, activeMention.start);
    const after = text.slice(cursorPos);
    const inserted = `@${picked.name} `;
    const nextText = `${before}${inserted}${after}`;
    const nextPos = before.length + inserted.length;
    setDismissedAtIndex(activeMention.start);
    setText(nextText);
    setCursorPos(nextPos);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(nextPos, nextPos);
    });
  };

  const attachImageFile = async (file: File) => {
    try {
      const dataUrl = await prepareImageDataUrl(file);
      setPendingImage(dataUrl);
      inputRef.current?.focus();
    } catch (err) {
      onNotify?.('error', err instanceof Error ? err.message : 'Gagal memproses gambar.');
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          void attachImageFile(file);
          return;
        }
      }
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) void attachImageFile(file);
    e.target.value = '';
  };

  const handleInsertEmoji = (emoji: string) => {
    const el = inputRef.current;
    if (!el) {
      setText((prev) => `${prev}${emoji}`);
      return;
    }
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? text.length;
    const next = text.slice(0, start) + emoji + text.slice(end);
    const pos = start + emoji.length;
    setText(next);
    setCursorPos(pos);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(pos, pos);
    });
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (mentionSuggestions.length === 0) {
      if (e.key === 'Escape' && replyTarget) {
        e.preventDefault();
        setReplyTarget(null);
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setMentionIdx((i) => (i + 1) % mentionSuggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setMentionIdx((i) => (i - 1 + mentionSuggestions.length) % mentionSuggestions.length);
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      const chosen = mentionSuggestions[mentionIdx];
      if (chosen) insertMention(chosen);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (activeMention) setDismissedAtIndex(activeMention.start);
    }
  };

  const jumpToMessage = (targetId: string) => {
    const el = msgRefs.current.get(targetId);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedMsgId(targetId);
    setTimeout(() => {
      setHighlightedMsgId((cur) => (cur === targetId ? null : cur));
    }, 1600);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (disabled || uploading) return;
    const trimmed = text.trim();
    if (!trimmed && !pendingImage) return;

    try {
      let uploadedUrl: string | null = null;
      if (pendingImage) {
        setUploading(true);
        const res = await api.room.uploadChatImage(pendingImage);
        uploadedUrl = res.imageUrl;
      }
      onSend(trimmed, uploadedUrl, replyTarget?.id || null);
      setText('');
      setCursorPos(0);
      setDismissedAtIndex(null);
      setPendingImage(null);
      setReplyTarget(null);
      setEmojiOpen(false);
    } catch (err) {
      onNotify?.('error', err instanceof Error ? err.message : 'Gagal mengirim gambar.');
    } finally {
      setUploading(false);
    }
  };

  const renderMessageText = (raw: string, isMine: boolean) => {
    if (!mentionRegex) return raw;
    const parts = raw.split(mentionRegex);
    return parts.map((part, i) => {
      if (!part) return null;
      if (part.startsWith('@') && part.length > 1 && i % 2 === 1) {
        const mentionedName = part.slice(1).toLowerCase();
        const isMeMentioned = mentionedName === currentUserName.toLowerCase();
        return (
          <span
            key={i}
            className={`inline-block rounded px-1 py-0.2 font-bold ${
              isMeMentioned
                ? 'bg-vermilion text-white'
                : isMine
                  ? 'bg-white/20 text-white'
                  : 'bg-ink/10 text-ink'
            }`}
          >
            {part}
          </span>
        );
      }
      return <span key={i}>{part}</span>;
    });
  };

  return (
    <>
      <section className="flex flex-col rounded-2xl bg-surface border border-ink/[0.08] shadow-[0_1px_3px_rgba(22,22,20,0.04)] min-h-[440px] max-h-[580px]">
        {/* Header */}
        <div className="flex items-center gap-2 px-5 py-4 border-b border-ink/[0.07]">
          <MessageSquare className="w-4 h-4 text-vermilion" />
          <h3 className="text-sm font-extrabold tracking-tight text-ink">Live Chat</h3>
        </div>

        {/* Messages Feed */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3.5">
          {messages.length === 0 ? (
            <div className="h-full flex items-center justify-center text-center py-12">
              <p className="text-xs text-muted">Belum ada pesan</p>
            </div>
          ) : (
            messages.map((msg) => {
              const isMine = msg.userId === currentUserId;
              const mentionsMe =
                !isMine &&
                Boolean(
                  msg.message &&
                    msg.message.toLowerCase().includes(`@${currentUserName.toLowerCase()}`)
                );

              const isHighlighted = highlightedMsgId === msg.id;

              return (
                <div
                  key={msg.id}
                  ref={(node) => {
                    if (node) msgRefs.current.set(msg.id, node);
                    else msgRefs.current.delete(msg.id);
                  }}
                  className={`group flex gap-2.5 rounded-xl p-1 -m-1 transition ${
                    isMine ? 'flex-row-reverse' : 'flex-row'
                  } ${isHighlighted ? 'bg-vermilion-soft/70 ring-1 ring-vermilion/30' : ''}`}
                >
                  {!isMine && (
                    <span className="mt-0.5 flex h-7 w-7 items-center justify-center rounded-full bg-subtle text-[10px] font-bold text-ink shrink-0">
                      {getInitials(msg.userName)}
                    </span>
                  )}
                  <div
                    className={`flex flex-col max-w-[82%] ${isMine ? 'items-end' : 'items-start'}`}
                  >
                    <div className="flex items-center gap-1.5 mb-1 px-0.5">
                      <span className="text-[11px] font-bold text-ink">
                        {isMine ? 'Kamu' : msg.userName}
                      </span>
                      {msg.userRole !== 'MEMBER' && (
                        <span className="rounded bg-vermilion-soft px-1.5 py-0.2 text-[9px] font-bold text-vermilion uppercase">
                          {msg.userRole === 'ADMIN' ? 'Admin' : 'DJ'}
                        </span>
                      )}
                      <span className="font-mono text-[10px] text-faint">
                        {formatClockTime(msg.createdAt)}
                      </span>
                    </div>

                    <div
                      className={`flex items-center gap-1.5 ${
                        isMine ? 'flex-row-reverse' : 'flex-row'
                      }`}
                    >
                      <div
                        className={`rounded-2xl overflow-hidden ${
                          msg.imageUrl && !msg.message && !msg.replyTo
                            ? 'bg-transparent'
                            : isMine
                              ? 'bg-ink text-white rounded-tr-sm'
                              : mentionsMe
                                ? 'bg-vermilion-soft/75 text-ink border border-vermilion/30 rounded-tl-sm'
                                : 'bg-paper text-ink border border-ink/[0.06] rounded-tl-sm'
                        }`}
                      >
                        {/* Quoted Reply Preview */}
                        {msg.replyTo && (
                          <button
                            type="button"
                            onClick={() => jumpToMessage(msg.replyTo!.id)}
                            className={`w-full text-left px-3 py-1.5 border-b transition focus:outline-none ${
                              isMine
                                ? 'bg-white/10 hover:bg-white/15 border-white/10'
                                : 'bg-ink/[0.04] hover:bg-ink/[0.07] border-ink/[0.06]'
                            }`}
                          >
                            <div
                              className={`border-l-2 pl-2 ${
                                isMine ? 'border-white/50' : 'border-vermilion'
                              }`}
                            >
                              <p
                                className={`text-[10px] font-bold truncate ${
                                  isMine ? 'text-white/90' : 'text-vermilion'
                                }`}
                              >
                                {msg.replyTo.userName}
                              </p>
                              <p
                                className={`text-[11px] truncate ${
                                  isMine ? 'text-white/70' : 'text-muted'
                                }`}
                              >
                                {msg.replyTo.message || (msg.replyTo.hasImage ? 'Gambar / GIF' : '')}
                              </p>
                            </div>
                          </button>
                        )}

                        {msg.imageUrl && (
                          <button
                            type="button"
                            onClick={() => setLightboxUrl(msg.imageUrl)}
                            className="block focus:outline-none"
                          >
                            <img
                              src={msg.imageUrl}
                              alt="Lampiran chat"
                              loading="lazy"
                              className={`max-h-56 max-w-full object-cover cursor-zoom-in ${
                                msg.message || msg.replyTo
                                  ? 'w-full'
                                  : 'rounded-2xl border border-ink/[0.08] shadow-xs'
                              }`}
                            />
                          </button>
                        )}
                        {msg.message && (
                          <p className="px-3.5 py-2 text-[13px] leading-relaxed break-words whitespace-pre-wrap">
                            {renderMessageText(msg.message, isMine)}
                          </p>
                        )}
                      </div>

                      {/* Subtle Hover Reply Action */}
                      {!disabled && (
                        <button
                          type="button"
                          onClick={() => {
                            setReplyTarget(msg);
                            inputRef.current?.focus();
                          }}
                          className="p-1.5 rounded-lg text-faint hover:text-ink hover:bg-paper sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition shrink-0"
                          title="Balas pesan ini"
                        >
                          <Reply className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
          <div ref={endRef} />
        </div>

        {/* Active Reply Preview Bar */}
        {replyTarget && (
          <div className="px-4 py-2 border-t border-ink/[0.07] bg-paper/70 flex items-center justify-between gap-2">
            <div className="border-l-2 border-vermilion pl-2.5 min-w-0 flex-1">
              <p className="text-[11px] font-bold text-vermilion truncate">
                Membalas {replyTarget.userId === currentUserId ? 'Kamu' : replyTarget.userName}
              </p>
              <p className="text-[11px] text-muted truncate">
                {replyTarget.message || (replyTarget.imageUrl ? 'Gambar / GIF' : '')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setReplyTarget(null)}
              className="p-1 rounded-lg text-faint hover:text-ink transition shrink-0"
              title="Batal balas"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Pending Pasted / Selected Image Preview */}
        {pendingImage && (
          <div className="px-4 pt-2.5 pb-1 border-t border-ink/[0.07] bg-paper/60 flex items-center gap-3">
            <div className="relative">
              <img
                src={pendingImage}
                alt="Preview lampiran"
                className="h-16 w-24 rounded-xl object-cover border border-ink/10 bg-surface"
              />
              <button
                type="button"
                onClick={() => setPendingImage(null)}
                className="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-ink text-white shadow hover:bg-vermilion transition"
                title="Hapus gambar"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
            <span className="text-[11px] font-medium text-muted">
              Gambar siap dikirim · tekan Enter
            </span>
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="px-3.5 py-3 border-t border-ink/[0.07] bg-surface rounded-b-2xl flex items-center gap-1.5 relative"
        >
          {/* @Mention Autocomplete Popover */}
          {mentionSuggestions.length > 0 && (
            <div className="absolute left-3.5 right-3.5 bottom-full mb-2 z-50 rounded-2xl bg-surface border border-ink/10 shadow-2xl p-1.5">
              {mentionSuggestions.map((u, idx) => (
                <button
                  key={u.userId}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    insertMention(u);
                  }}
                  className={`w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition ${
                    idx === mentionIdx ? 'bg-paper font-bold text-ink' : 'text-ink hover:bg-paper/60'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="relative flex h-6 w-6 items-center justify-center rounded-full bg-subtle text-[10px] font-bold text-ink shrink-0">
                      {getInitials(u.name)}
                      {u.online && (
                        <span className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-surface" />
                      )}
                    </span>
                    <span className="truncate">{u.name}</span>
                  </span>
                  {u.role !== 'MEMBER' && (
                    <span className="text-[10px] font-bold text-vermilion shrink-0">DJ</span>
                  )}
                </button>
              ))}
            </div>
          )}

          {/* Emoji Button + Pop-Up */}
          <div className="relative">
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                setGifOpen(false);
                setEmojiOpen((o) => !o);
              }}
              className={`p-2 rounded-xl transition focus:outline-none disabled:opacity-35 ${
                emojiOpen ? 'bg-ink text-white' : 'text-muted hover:text-ink hover:bg-paper'
              }`}
              title="Emoji"
            >
              <Smile className="w-4 h-4" />
            </button>

            <EmojiPickerPopover
              open={emojiOpen}
              onClose={() => setEmojiOpen(false)}
              onSelect={handleInsertEmoji}
              closeOnSelect={false}
              placement="top"
              align="left"
            />
          </div>

          {/* GIF Button + Pop-Up */}
          <div className="relative">
            <button
              type="button"
              disabled={disabled || uploading}
              onClick={() => {
                setEmojiOpen(false);
                setGifOpen((o) => !o);
              }}
              className={`px-2 py-1.5 rounded-xl font-mono text-[11px] font-extrabold tracking-tight transition focus:outline-none disabled:opacity-35 ${
                gifOpen ? 'bg-ink text-white' : 'text-muted hover:text-ink hover:bg-paper'
              }`}
              title="Cari & kirim GIF (GIPHY)"
            >
              GIF
            </button>

            <GifPickerPopover
              open={gifOpen}
              onClose={() => setGifOpen(false)}
              onSelect={(gif) => {
                onSend('', gif.url, replyTarget?.id || null);
                setReplyTarget(null);
              }}
            />
          </div>

          {/* Image Upload Button */}
          <button
            type="button"
            disabled={disabled || uploading}
            onClick={() => fileInputRef.current?.click()}
            className="p-2 rounded-xl text-muted hover:text-ink hover:bg-paper transition disabled:opacity-35 focus:outline-none"
            title="Lampirkan gambar (atau langsung Cmd+V / Ctrl+V)"
          >
            <ImagePlus className="w-4 h-4" />
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            onChange={handleFileChange}
            className="hidden"
          />

          {/* Text + Paste + @Mention Input */}
          <input
            ref={inputRef}
            type="text"
            maxLength={500}
            disabled={disabled || uploading}
            value={text}
            onChange={(e) => {
              const nextVal = e.target.value;
              const nextCur = e.target.selectionStart ?? nextVal.length;
              setText(nextVal);
              setCursorPos(nextCur);
              if (dismissedAtIndex !== null) {
                const curMention = findActiveMention(nextVal, nextCur);
                if (!curMention || curMention.start !== dismissedAtIndex) {
                  setDismissedAtIndex(null);
                }
              }
            }}
            onClick={(e) => setCursorPos(e.currentTarget.selectionStart ?? text.length)}
            onKeyUp={(e) => setCursorPos(e.currentTarget.selectionStart ?? text.length)}
            onKeyDown={handleInputKeyDown}
            onPaste={handlePaste}
            placeholder={disabled ? 'Tunggu sesi aktif...' : 'Tulis pesan, @mention, atau paste gambar...'}
            className="flex-1 min-w-0 rounded-xl bg-paper border border-ink/[0.09] px-3 py-2 text-xs text-ink placeholder:text-faint focus:bg-surface focus:border-ink/30 focus:outline-none transition"
          />

          <button
            type="submit"
            disabled={(!text.trim() && !pendingImage) || disabled || uploading}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-ink hover:bg-ink/85 disabled:opacity-30 px-3.5 text-xs font-bold text-white transition shrink-0"
          >
            {uploading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Send className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">Kirim</span>
          </button>
        </form>
      </section>

      {/* Lightbox Modal for Full-Size Image */}
      {lightboxUrl && (
        <div
          onClick={() => setLightboxUrl(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs cursor-zoom-out"
        >
          <button
            type="button"
            onClick={() => setLightboxUrl(null)}
            className="fixed top-5 right-5 flex h-9 w-9 items-center justify-center rounded-full bg-white/15 hover:bg-white/25 text-white transition"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxUrl}
            alt="Gambar penuh"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[88vh] max-w-[92vw] rounded-2xl object-contain shadow-2xl cursor-default"
          />
        </div>
      )}
    </>
  );
}
