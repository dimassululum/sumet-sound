import { useEffect, useRef, useState } from 'react';
import { ImagePlus, Loader2, MessageSquare, Send, Smile, X } from 'lucide-react';
import type { EnrichedChatMessage } from '../../types';
import { api } from '../../lib/api';
import { formatClockTime, getInitials } from '../../lib/format';
import { EmojiPickerPopover } from '../EmojiPickerPopover';

interface LiveChatPanelProps {
  messages: EnrichedChatMessage[];
  currentUserId: string;
  onSend: (msg: string, imageUrl?: string | null) => void;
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

  // Keep animated GIFs or already-small images untouched
  if (file.type === 'image/gif' || file.size <= 700 * 1024) {
    return rawDataUrl;
  }

  // Downscale large screenshots/photos cleanly via canvas for snappy office chat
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
      resolve(compressed.startsWith('data:image/webp') ? compressed : canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });
}

export function LiveChatPanel({
  messages,
  currentUserId,
  onSend,
  onNotify,
  disabled,
}: LiveChatPanelProps) {
  const [text, setText] = useState('');
  const [pendingImage, setPendingImage] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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
    setText(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + emoji.length;
      el.setSelectionRange(pos, pos);
    });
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
      onSend(trimmed, uploadedUrl);
      setText('');
      setPendingImage(null);
      setEmojiOpen(false);
    } catch (err) {
      onNotify?.('error', err instanceof Error ? err.message : 'Gagal mengirim gambar.');
    } finally {
      setUploading(false);
    }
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
              return (
                <div
                  key={msg.id}
                  className={`flex gap-2.5 ${isMine ? 'flex-row-reverse' : 'flex-row'}`}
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
                      className={`rounded-2xl overflow-hidden ${
                        msg.imageUrl && !msg.message
                          ? 'bg-transparent'
                          : isMine
                            ? 'bg-ink text-white rounded-tr-sm'
                            : 'bg-paper text-ink border border-ink/[0.06] rounded-tl-sm'
                      }`}
                    >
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
                              msg.message
                                ? 'w-full'
                                : 'rounded-2xl border border-ink/[0.08] shadow-xs'
                            }`}
                          />
                        </button>
                      )}
                      {msg.message && (
                        <p className="px-3.5 py-2 text-[13px] leading-relaxed break-words whitespace-pre-wrap">
                          {msg.message}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
          <div ref={endRef} />
        </div>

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
          {/* Emoji Button + Pop-Up */}
          <div className="relative">
            <button
              type="button"
              disabled={disabled}
              onClick={() => setEmojiOpen((o) => !o)}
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

          {/* Text + Paste Input */}
          <input
            ref={inputRef}
            type="text"
            maxLength={500}
            disabled={disabled || uploading}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onPaste={handlePaste}
            placeholder={disabled ? 'Tunggu sesi aktif...' : 'Tulis pesan atau paste gambar...'}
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
