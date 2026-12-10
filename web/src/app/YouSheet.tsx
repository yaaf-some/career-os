import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { request } from '@/api/request';
import { ACCENTS } from './accents';
import { useShell } from './context';
import { CoverNotePage, CoverNoteSection } from './CoverNoteSettings';
import { CvSettingsPage, CvSettingsSection } from './CvSettings';
import { FactsPage, FactsSection } from './YouFacts';
import { Sheet } from './Sheet';
import { YouControls } from './YouControls';

type Page = 'you' | 'facts' | 'cover' | 'cv';

const TITLE: Record<Page, string> = { you: 'You', facts: 'Your facts', cover: 'Cover note', cv: 'Tailored CV' };

/**
 * Settings for the owner: the accent, your facts and the cover note (each an inner page, so the
 * sheet stays one at a time), then the manual controls (scan, extraction, job boards, usage).
 */
export function YouSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { accent, setAccent } = useShell();
  const [page, setPage] = useState<Page>('you');
  const factsButton = useRef<HTMLButtonElement>(null);
  const coverButton = useRef<HTMLButtonElement>(null);
  const cvButton = useRef<HTMLButtonElement>(null);
  const returning = useRef<Page | null>(null);

  // The sheet unmounts its body when it closes, so the next open starts on the You page.
  useEffect(() => {
    if (!open) setPage('you');
  }, [open]);

  // Back from an inner page returns focus to the button that opened it.
  useEffect(() => {
    if (page === 'you' && returning.current) {
      const from = returning.current;
      returning.current = null;
      (from === 'cover' ? coverButton : from === 'cv' ? cvButton : factsButton).current?.focus({ preventScroll: true });
    }
  }, [page]);

  const back = (from: Page) => () => {
    returning.current = from;
    setPage('you');
  };

  return (
    <Sheet open={open} onClose={onClose} title={TITLE[page]}>
      {page === 'facts' ? (
        <FactsPage onBack={back('facts')} />
      ) : page === 'cover' ? (
        <CoverNotePage onBack={back('cover')} />
      ) : page === 'cv' ? (
        <CvSettingsPage onBack={back('cv')} />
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
          <CoverNoteSection buttonRef={coverButton} onOpen={() => setPage('cover')} />
          <CvSettingsSection buttonRef={cvButton} onOpen={() => setPage('cv')} />
          <YouControls />
          <BuildLine />
        </>
      )}
    </Sheet>
  );
}

/** The commit this app is running, so the owner can see which build the phone has. */
function BuildLine() {
  const { data } = useQuery({
    queryKey: ['version'],
    queryFn: () => request<{ commit: string; environment: string }>('/api/version'),
    staleTime: Infinity,
  });
  if (!data) return null;
  return (
    <p className="build-line" title={data.commit}>
      Build {data.commit === 'unknown' ? 'unknown' : data.commit.slice(0, 7)}
    </p>
  );
}
