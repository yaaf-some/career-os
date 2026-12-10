import { useEffect, useRef, useState } from 'react';
import { ACCENTS } from './accents';
import { useShell } from './context';
import { FactsPage, FactsSection } from './YouFacts';
import { Sheet } from './Sheet';
import { YouControls } from './YouControls';

type Page = 'you' | 'facts';

/**
 * Settings for the owner: the accent, your facts (an inner page, so the sheet stays one at a time),
 * then the manual controls (scan, extraction, job boards, usage).
 */
export function YouSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { accent, setAccent } = useShell();
  const [page, setPage] = useState<Page>('you');
  const factsButton = useRef<HTMLButtonElement>(null);
  const returning = useRef(false);

  // The sheet unmounts its body when it closes, so the next open starts on the You page.
  useEffect(() => {
    if (!open) setPage('you');
  }, [open]);

  // Back from the facts page returns focus to the button that opened it.
  useEffect(() => {
    if (page === 'you' && returning.current) {
      returning.current = false;
      factsButton.current?.focus({ preventScroll: true });
    }
  }, [page]);

  return (
    <Sheet open={open} onClose={onClose} title={page === 'facts' ? 'Your facts' : 'You'}>
      {page === 'facts' ? (
        <FactsPage
          onBack={() => {
            returning.current = true;
            setPage('you');
          }}
        />
      ) : (
        <>
          <div className="sec">
            <h3>Accent</h3>
            <div className="swatches" role="group" aria-label="Accent colour">
              {ACCENTS.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  className="swatch"
                  aria-pressed={a.id === accent}
                  style={{ background: `var(--c-${a.id})`, color: `var(--c-${a.id}-on)` }}
                  onClick={() => setAccent(a.id)}
                >
                  {a.label}
                </button>
              ))}
            </div>
          </div>
          <FactsSection buttonRef={factsButton} onOpen={() => setPage('facts')} />
          <YouControls />
        </>
      )}
    </Sheet>
  );
}
