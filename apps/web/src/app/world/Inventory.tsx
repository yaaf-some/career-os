import './inventory.css';

/**
 * One thing aboard. Jobs fill the ledger today; demo mode's catches (salvage, sea creatures,
 * messages in bottles) can fill the same aged watercolour pages later.
 */
export interface Item {
  id: string;
  name: string;
  from: string;
  /** How good a find it is; it picks the page, emblem and pin. Never shown as a number. */
  rank: 0 | 1 | 2;
}

const SHELVES = [
  { rank: 2, label: 'Strong', note: 'worth keeping close' },
  { rank: 1, label: 'Good', note: 'set aside to look over' },
  { rank: 0, label: 'Worth a look', note: 'tucked in the corner' },
] as const;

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
  return (
    <>
      <div className="w-locker-head">
        <div className="w-locker-titles">
          <h2 className="w-page-title" tabIndex={-1}>
            Inventory
          </h2>
          <p className="w-locker-sub">notes &amp; finds kept aboard</p>
        </div>
        <button type="button" className="w-page-back" aria-label="Close the inventory" onClick={onClose}>
          Close
        </button>
      </div>
      {items.length === 0 ? (
        <div className="w-crate w-crate-empty">
          <span className="w-empty-art" aria-hidden="true" />
          <p className="w-empty-msg">{emptyMessage}</p>
          <p className="w-empty-sub">room here for salvage, bottles &amp; catches yet to come</p>
        </div>
      ) : (
        <div className="w-inventory-spread">
          {SHELVES.map(({ rank, label, note }) => {
            const shelf = items.filter((item) => item.rank === rank);
            if (shelf.length === 0) return null;
            return (
              <section key={rank} className="w-crate" data-rank={rank} aria-label={label}>
                <div className="w-shelf-head">
                  <span className="w-shelf-art" aria-hidden="true" />
                  <div className="w-shelf-titles">
                    <h3 className="w-shelf">{label}</h3>
                    <p className="w-shelf-note">{note}</p>
                  </div>
                </div>
                <svg
                  className="w-shelf-rule"
                  viewBox="0 0 360 10"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <path d="M6 5 Q86 2, 180 5 T354 6" />
                </svg>
                <ul className="w-slots">
                  {shelf.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        className="w-page-line w-item"
                        data-rank={item.rank}
                        onClick={() => onOpen(item.id)}
                      >
                        <span className="w-page-role">
                          {item.rank === 2 && (
                            <svg
                              className="w-item-ring"
                              viewBox="0 0 180 72"
                              preserveAspectRatio="none"
                              aria-hidden="true"
                            >
                              <path
                                vectorEffect="non-scaling-stroke"
                                d="M22 12 C54 2, 132 2, 162 12 C179 22, 179 50, 160 61 C130 70, 50 70, 20 60 C2 50, 2 22, 24 11 C54 2, 130 6, 164 15"
                              />
                            </svg>
                          )}
                          <span className="w-role-text">{item.name}</span>
                        </span>
                        <span className="w-page-org">{item.from}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                {shelf.length < 3 && (
                  <p className="w-shelf-room" aria-hidden="true">
                    space left on this page
                  </p>
                )}
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}
