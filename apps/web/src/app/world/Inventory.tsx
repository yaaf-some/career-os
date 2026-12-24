import { useRef, useState } from 'react';
import bottleAmber from './art/chest-bottle-amber.webp';
import bottleGreen from './art/chest-bottle-green.webp';
import scrollA from './art/chest-scroll-a.webp';
import scrollB from './art/chest-scroll-b.webp';
import scrollC from './art/chest-scroll-c.webp';
import seaChest from './art/sea-chest.webp';
import './inventory.css';

/**
 * One thing aboard. Jobs fill the sea chest today; demo mode's catches (salvage, sea creatures,
 * messages in bottles) can fill the same slots later.
 */
export interface Item {
  id: string;
  name: string;
  from: string;
  /** How good a find it is: 2 = wax-sealed bottle, 1 = tied scroll, 0 = weathered scroll. Never a number in UI. */
  rank: 0 | 1 | 2;
}

const PAGE_SIZE = 5;

const RANK_WORD: Record<Item['rank'], string> = {
  2: 'Strong',
  1: 'Good',
  0: 'Worth a look',
};

function spriteFor(rank: Item['rank'], index: number): string {
  if (rank === 2) return index % 2 === 0 ? bottleGreen : bottleAmber;
  if (rank === 1) return index % 2 === 0 ? scrollA : scrollB;
  return scrollC;
}

export function InventoryPage({
  items,
  emptyMessage,
  onOpen,
  onClose,
}: {
  items: readonly Item[];
  emptyMessage?: string;
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const [page, setPage] = useState(0);
  const titleRef = useRef<HTMLHeadingElement>(null);

  // Strongest first (stable sort preserves existing order inside each rank).
  const sorted = [...items].sort((a, b) => b.rank - a.rank);
  const maxPage = Math.max(0, Math.ceil(sorted.length / PAGE_SIZE) - 1);
  const current = Math.min(page, maxPage);
  const start = current * PAGE_SIZE;
  const visible = sorted.slice(start, start + PAGE_SIZE);

  const turn = (next: number) => {
    setPage(next);
    // Keep keyboard and VoiceOver focus anchored cleanly at the chest heading on page change.
    titleRef.current?.focus({ preventScroll: true });
  };

  return (
    <div className="w-chest-shell">
      <div className="w-chest-frame" data-empty={items.length === 0 ? 'true' : undefined}>
        <img className="w-chest-bg" src={seaChest} alt="" aria-hidden="true" decoding="async" />

        <div className="w-locker-head">
          <h2 ref={titleRef} className="w-page-title" tabIndex={-1}>
            Sea chest
          </h2>
          <button type="button" className="w-page-back" aria-label="Close the inventory" onClick={onClose}>
            Close
          </button>
        </div>

        {items.length === 0 ? (
          emptyMessage ? (
            <p className="w-chest-empty">{emptyMessage}</p>
          ) : null
        ) : (
          <ul className="w-chest-items" aria-label="Finds in the sea chest">
            {visible.map((item, slotIdx) => {
              const absIdx = start + slotIdx;
              const sprite = spriteFor(item.rank, absIdx);
              return (
                <li key={item.id} className="w-chest-slot" data-slot={slotIdx}>
                  <button
                    type="button"
                    className="w-page-line w-item w-chest-find"
                    data-rank={item.rank}
                    data-slot={slotIdx}
                    onClick={() => onOpen(item.id)}
                  >
                    <img
                      className="w-find-art"
                      data-sprite={
                        item.rank === 2
                          ? absIdx % 2 === 0
                            ? 'bottle-green'
                            : 'bottle-amber'
                          : item.rank === 1
                            ? absIdx % 2 === 0
                              ? 'scroll-a'
                              : 'scroll-b'
                            : 'scroll-c'
                      }
                      src={sprite}
                      alt=""
                      aria-hidden="true"
                      decoding="async"
                    />
                    <span className="w-find-tag-wrap">
                      <span className="w-find-tag">
                        <span className="w-find-hole" aria-hidden="true" />
                        <span className="w-page-role">{item.name}</span>
                      </span>
                    </span>
                    <span className="w-sr-only">
                      , {item.from}, {RANK_WORD[item.rank]}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {maxPage > 0 && (
          <nav className="w-chest-pager" aria-label="More finds in the chest">
            <button
              type="button"
              className="w-chest-turn w-chest-prev"
              aria-label="Previous finds in the chest"
              disabled={current === 0}
              onClick={() => turn(Math.max(0, current - 1))}
            >
              Back up
            </button>
            <button
              type="button"
              className="w-chest-turn w-chest-next"
              aria-label="Next finds in the chest"
              disabled={current >= maxPage}
              onClick={() => turn(Math.min(maxPage, current + 1))}
            >
              Dig deeper
            </button>
          </nav>
        )}
      </div>
    </div>
  );
}
