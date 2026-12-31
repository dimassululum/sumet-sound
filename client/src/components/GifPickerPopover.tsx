import { useEffect, useRef, useState } from 'react';
import { Loader2, Search, X } from 'lucide-react';
import { api } from '../lib/api';
import type { GiphyGifItem } from '../types';

interface GifPickerPopoverProps {
  open: boolean;
  onClose: () => void;
  onSelect: (gif: GiphyGifItem) => void;
}

export function GifPickerPopover({ open, onClose, onSelect }: GifPickerPopoverProps) {
  const [query, setQuery] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [items, setItems] = useState<GiphyGifItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const loadGifs = async (q: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.room.searchGifs(q);
      setItems(res.items);
      setActiveQuery(q.trim());
    } catch (err) {
      setItems([]);
      setError(err instanceof Error ? err.message : 'Gagal memuat GIF.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    if (items.length === 0 && !error) {
      void loadGifs('');
    }
    requestAnimationFrame(() => inputRef.current?.focus());

    const onMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const triggerSearch = () => {
    void loadGifs(query);
  };

  return (
    <div
      ref={containerRef}
      className="absolute left-0 bottom-full mb-2 z-50 w-[320px] max-w-[calc(100vw-3rem)] rounded-2xl bg-surface border border-ink/10 shadow-2xl p-2.5 select-none"
    >
      {/* Search Bar (runs on Enter or Search click to keep quota lean) */}
      <div className="flex items-center gap-1.5 rounded-xl bg-paper border border-ink/[0.09] px-2.5 py-1.5 mb-2">
        <Search className="w-3.5 h-3.5 text-faint shrink-0" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              e.stopPropagation();
              triggerSearch();
            }
          }}
          placeholder="Cari GIF lalu Enter..."
          className="flex-1 min-w-0 bg-transparent text-xs text-ink placeholder:text-faint focus:outline-none"
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery('');
              void loadGifs('');
            }}
            className="p-0.5 text-faint hover:text-ink"
            title="Kembali ke Trending"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
        <button
          type="button"
          onClick={triggerSearch}
          disabled={loading}
          className="rounded-lg bg-ink hover:bg-ink/85 disabled:opacity-40 px-2 py-1 text-[10px] font-bold text-white transition shrink-0"
        >
          Cari
        </button>
      </div>

      {/* Results Grid */}
      <div className="h-[240px] overflow-y-auto pr-0.5">
        {loading ? (
          <div className="h-full flex items-center justify-center text-muted">
            <Loader2 className="w-5 h-5 animate-spin text-vermilion" />
          </div>
        ) : error ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4 gap-2">
            <p className="text-xs text-vermilion font-medium">{error}</p>
            <button
              type="button"
              onClick={() => void loadGifs(activeQuery)}
              className="rounded-lg bg-paper hover:bg-subtle px-3 py-1 text-[11px] font-semibold text-ink"
            >
              Coba lagi
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="h-full flex items-center justify-center text-xs text-muted">
            GIF tidak ditemukan
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-1.5">
            {items.map((gif) => (
              <button
                key={gif.id}
                type="button"
                onClick={() => {
                  onSelect(gif);
                  onClose();
                }}
                className="group relative aspect-[4/3] w-full overflow-hidden rounded-xl bg-paper border border-ink/[0.06] hover:border-ink/25 transition focus:outline-none"
                title={gif.title}
              >
                <img
                  src={gif.previewUrl}
                  alt={gif.title}
                  loading="lazy"
                  className="w-full h-full object-cover group-hover:scale-105 transition duration-200"
                />
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Subtle GIPHY attribution */}
      <div className="pt-2 mt-1.5 border-t border-ink/[0.06] flex items-center justify-between text-[10px] text-faint">
        <span>{activeQuery ? `Hasil "${activeQuery}"` : 'Trending'}</span>
        <span className="font-semibold tracking-wide">Powered by GIPHY</span>
      </div>
    </div>
  );
}
