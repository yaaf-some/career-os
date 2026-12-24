import './inventory.css';

/** One thing aboard. Jobs fill it today; the demo mode's catches can fill the same shelves later. */
export interface Item {
  id: string;
  name: string;
  from: string;
  /** How good a find it is; it picks the shelf and the paper. Never shown as a number. */
  rank: 0 | 1 | 2;
}

const SHELVES = [
  { rank: 2, label: 'Strong' },
  { rank: 1, label: 'Good' },
  { rank: 0, label: 'Worth a look' },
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
        <h2 className="w-page-title" tabIndex={-1}>
          Inventory
        </h2>
        <button type="button" className="iron w-page-back" aria-label="Close the inventory" onClick={onClose}>
          Close
        </button>
      </div>
      {items.length === 0 && <p className="w-crate w-crate-empty">{emptyMessage}</p>}
      {SHELVES.map(({ rank, label }) => {
        const shelf = items.filter((item) => item.rank === rank);
        if (shelf.length === 0) return null;
        return (
          <section key={rank} className="w-crate" aria-label={label}>
            <h3 className="w-shelf">{label}</h3>
            <ul className="w-slots">
              {shelf.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="w-page-line w-item"
                    data-rank={item.rank}
                    onClick={() => onOpen(item.id)}
                  >
                    <span className="w-page-role">{item.name}</span>
                    <span className="w-page-org">{item.from}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </>
  );
}
