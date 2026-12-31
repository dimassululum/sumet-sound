import { useEffect, useRef, useState } from 'react';

export interface EmojiCategory {
  id: string;
  label: string;
  emojis: string[];
}

export const EMOJI_CATEGORIES: EmojiCategory[] = [
  {
    id: 'music',
    label: 'Musik',
    emojis: [
      '🔥', '🎸', '🎵', '🎶', '🎧', '🎤', '🥁', '🎹',
      '🎺', '🎷', '🎻', '🔊', '📻', '💃', '🕺', '⚡',
      '✨', '💥', '🌟', '🪩', '🎙️', '🎼', '🎚️', '🎛️',
    ],
  },
  {
    id: 'mood',
    label: 'Ekspresi',
    emojis: [
      '😂', '🤣', '❤️', '🧡', '💛', '💚', '💙', '💜',
      '🖤', '🤍', '😍', '🥰', '🤩', '🥳', '😎', '🤓',
      '🤯', '😱', '😭', '😢', '🥺', '🥹', '😤', '😡',
      '🤬', '😮‍💨', '😴', '🥱', '🫠', '🫡', '🤔', '🤨',
      '😏', '😬', '🫣', '🤭', '🤫', '🥴', '😵‍💫', '🤒',
    ],
  },
  {
    id: 'meme',
    label: 'Kocak',
    emojis: [
      '💀', '☠️', '🤡', '💩', '🗿', '👻', '👽', '🤖',
      '🐸', '🐒', '🦆', '🐐', '🐍', '🦖', '💅', '🍿',
      '🚩', '🧠', '🪦', '🆘', '👀', '👁️', '🙃', '🔥',
    ],
  },
  {
    id: 'gesture',
    label: 'Gestur',
    emojis: [
      '👏', '🙌', '🫶', '👍', '👎', '👌', '✌️', '🤞',
      '🤟', '🤘', '🤙', '💪', '🙏', '🤝', '👊', '💯',
      '🚀', '👑', '🏆', '🥇', '🎯', '🎉', '🎊', '🎈',
    ],
  },
  {
    id: 'office',
    label: 'Kantor',
    emojis: [
      '☕', '🧋', '🍵', '🍺', '🍻', '🥂', '🍕', '🍔',
      '🍟', '🍜', '🍗', '🍩', '🍰', '💻', '⌨️', '🔋',
      '🔌', '🛌', '🏃', '💸', '📈', '📉', '✅', '❌',
    ],
  },
];

const ALL_EMOJIS = Array.from(new Set(EMOJI_CATEGORIES.flatMap((c) => c.emojis)));

interface EmojiPickerPopoverProps {
  open: boolean;
  onClose: () => void;
  onSelect: (emoji: string) => void;
  closeOnSelect?: boolean;
  placement?: 'top' | 'bottom';
  align?: 'left' | 'right';
}

export function EmojiPickerPopover({
  open,
  onClose,
  onSelect,
  closeOnSelect = false,
  placement = 'top',
  align = 'left',
}: EmojiPickerPopoverProps) {
  const [tab, setTab] = useState<string>('all');
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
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
  }, [open, onClose]);

  if (!open) return null;

  const list =
    tab === 'all'
      ? ALL_EMOJIS
      : EMOJI_CATEGORIES.find((c) => c.id === tab)?.emojis || ALL_EMOJIS;

  const positionClass = `${placement === 'top' ? 'bottom-full mb-2' : 'top-full mt-2'} ${
    align === 'right' ? 'right-0' : 'left-0'
  }`;

  return (
    <div
      ref={containerRef}
      className={`absolute ${positionClass} z-50 w-[304px] rounded-2xl bg-surface border border-ink/10 shadow-2xl p-2.5 select-none`}
    >
      {/* Category Filter Strip */}
      <div className="flex items-center gap-1 pb-2 mb-2 border-b border-ink/[0.07] overflow-x-auto">
        <button
          type="button"
          onClick={() => setTab('all')}
          className={`rounded-lg px-2 py-1 text-[11px] font-semibold shrink-0 transition focus:outline-none ${
            tab === 'all' ? 'bg-ink text-white' : 'text-muted hover:text-ink hover:bg-paper'
          }`}
        >
          Semua
        </button>
        {EMOJI_CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => setTab(cat.id)}
            className={`rounded-lg px-2 py-1 text-[11px] font-semibold shrink-0 transition focus:outline-none ${
              tab === cat.id ? 'bg-ink text-white' : 'text-muted hover:text-ink hover:bg-paper'
            }`}
          >
            {cat.label}
          </button>
        ))}
      </div>

      {/* Emoji Grid */}
      <div className="grid grid-cols-8 gap-0.5 max-h-[212px] overflow-y-auto pr-0.5">
        {list.map((emoji) => (
          <button
            key={`${tab}-${emoji}`}
            type="button"
            onClick={() => {
              onSelect(emoji);
              if (closeOnSelect) onClose();
            }}
            className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-paper active:scale-90 text-lg transition focus:outline-none"
          >
            {emoji}
          </button>
        ))}
      </div>
    </div>
  );
}
