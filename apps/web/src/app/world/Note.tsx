import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type PointerEvent, useEffect, useId, useRef, useState } from 'react';
import { api, type Job, useFit, WRITE_KEYS } from '@/api/api';
import { ApiError } from '@/api/request';
import { GhostFinger } from './Ghost';
import { useHints } from './hints';
import { fitLine, noteFacts } from './scene';

/** How far (px) a note is pushed or pulled before it is kept or let go, or swiped aside to hang back. */
export const NOTE_DECIDE = 90;

export type NoteMove = 'keep' | 'letgo' | 'hang' | 'stay';

/**
 * What a released touch means for a note: pushed up keeps it, pulled down lets it go, swiped
 * sideways hangs it back, and anything less lets it settle where it was.
 */
export function noteMove(dx: number, dy: number): NoteMove {
  if (Math.abs(dx) > NOTE_DECIDE && Math.abs(dx) > Math.abs(dy)) return 'hang';
  if (dy <= -NOTE_DECIDE) return 'keep';
  if (dy >= NOTE_DECIDE) return 'letgo';
  return 'stay';
}

const messageOf = (err: unknown) =>
  err instanceof Error && err.message ? err.message : 'That did not save. Try again.';

/**
 * The opening you reeled in, a wet note held close in the foreground with the world dimmed behind it.
 * Push it up to keep it (into the logbook), pull it down to let it go (it sinks), tap the water around it
 * or swipe it aside to hang it back as it was. The camera cannot move while it is in your hands: the note
 * is a modal dialog, so the world behind is inert. Keep, let go and hang back also have plain controls
 * for the keyboard and VoiceOver, so no gesture is ever required.
 */
export function WetNote({
  job,
  stowOnly = false,
  catchOccurrence,
  onCatchConflict,
  onDecided,
  onClose,
  onRead,
}: {
  job: Job | null;
  stowOnly?: boolean;
  catchOccurrence?: string;
  onCatchConflict?: () => void;
  onDecided: (job: Job, fate: 'hold' | 'back') => void;
  onClose: () => void;
  onRead: (job: Job) => void;
}) {
  return job ? (
    <NoteDialog
      key={catchOccurrence ?? job.id}
      job={job}
      stowOnly={stowOnly}
      catchOccurrence={catchOccurrence}
      onCatchConflict={onCatchConflict}
      onDecided={onDecided}
      onClose={onClose}
      onRead={onRead}
    />
  ) : null;
}

function NoteDialog({
  job,
  stowOnly = false,
  catchOccurrence,
  onCatchConflict,
  onDecided,
  onClose,
  onRead,
}: {
  job: Job;
  stowOnly?: boolean;
  catchOccurrence?: string;
  onCatchConflict?: () => void;
  onDecided: (job: Job, fate: 'hold' | 'back') => void;
  onClose: () => void;
  onRead: (job: Job) => void;
}) {
  const client = useQueryClient();
  const fit = useFit(job.id);
  const facts = noteFacts(fit.data);
  const dialog = useRef<HTMLDialogElement>(null);
  const note = useRef<HTMLDivElement>(null);
  const grab = useRef<{ x: number; y: number } | null>(null);
  const titleId = useId();
  const [leaving, setLeaving] = useState<'up' | 'down' | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The first note shows its gesture once, ever: a ghost finger, or two small arrows with Reduce Motion.
  const hints = useHints();
  const [ghosted, setGhosted] = useState(false);
  const [still] = useState(
    () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  const hint = !stowOnly && hints.ready && hints.show('note') && !ghosted;

  useEffect(() => {
    const el = dialog.current;
    if (!el || el.open) return;
    // jsdom, and anything without the dialog methods, falls back to the attribute.
    if (typeof el.showModal === 'function') el.showModal();
    else el.setAttribute('open', '');
    el.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
  }, []);

  const decide = useMutation({
    mutationFn: (action: 'shortlist' | 'skip') =>
      catchOccurrence ? api.resolveCatch(job.id, catchOccurrence, action) : api.triage(job.id, action),
    onMutate: () => setError(null),
    onSuccess: (data, action) => {
      if ('ids' in data && 'catches' in data)
        client.setQueryData(['catch-box'], { ids: data.ids, catches: data.catches });
      hints.done('note');
      onDecided(job, action === 'shortlist' ? 'hold' : 'back');
      for (const key of WRITE_KEYS) void client.invalidateQueries({ queryKey: [...key] });
    },
    onError: async (err) => {
      setLeaving(null);
      if (catchOccurrence && err instanceof ApiError && err.status === 409) {
        await Promise.all(WRITE_KEYS.map((key) => client.invalidateQueries({ queryKey: [...key] })));
        onCatchConflict?.();
        onClose();
      } else setError(messageOf(err));
    },
  });

  const stow = useMutation({
    mutationFn: () => api.stowCatch(job.id),
    onMutate: () => setError(null),
    onSuccess: (data) => {
      client.setQueryData(['catch-box'], data);
      onClose();
    },
    onError: (err) => {
      setError(messageOf(err));
      void client.invalidateQueries({ queryKey: ['catch-box'] });
    },
  });

  const keep = () => {
    if (decide.isPending) return;
    setLeaving('up');
    decide.mutate('shortlist');
  };
  const letGo = () => {
    if (decide.isPending) return;
    setLeaving('down');
    decide.mutate('skip');
  };
  const hangBack = () => {
    if (decide.isPending || stow.isPending) return;
    hints.done('note');
    onClose();
  };

  const place = (dx: number, dy: number) => {
    const el = note.current;
    if (!el) return;
    el.style.transform = `translate3d(${dx}px, ${dy}px, 0) rotate(${dx / 36}deg)`;
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (stowOnly || (e.target as HTMLElement).closest('button') || decide.isPending) return;
    grab.current = { x: e.clientX, y: e.clientY };
    note.current?.setAttribute('data-drag', '');
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const g = grab.current;
    if (g) place(e.clientX - g.x, e.clientY - g.y);
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    const g = grab.current;
    grab.current = null;
    note.current?.removeAttribute('data-drag');
    if (!g) return;
    const what = noteMove(e.clientX - g.x, e.clientY - g.y);
    // A kept or let-go note leaves from where it was let go; anything less settles back.
    if (what === 'keep') keep();
    else if (what === 'letgo') letGo();
    else if (what === 'hang') hangBack();
    else note.current?.style.removeProperty('transform');
  };

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes it (onCancel) and the controls inside are real buttons; this click only catches a tap on the water around the note.
    <dialog
      ref={dialog}
      className="w-note-veil"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        hangBack();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) hangBack();
      }}
    >
      {hint && !still && (
        <GhostFinger
          gesture="note"
          onDone={() => {
            setGhosted(true);
            hints.done('note');
          }}
        />
      )}
      {hint && still && (
        <>
          <p className="w-note-way up" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
              <path d="M12 20 V5 M5 12 L12 5 L19 12" />
            </svg>
            Keep
          </p>
          <p className="w-note-way down" aria-hidden="true">
            Let go
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
              <path d="M12 4 V19 M5 12 L12 19 L19 12" />
            </svg>
          </p>
        </>
      )}
      <div
        ref={note}
        className="w-note"
        data-leaving={leaving ?? undefined}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => {
          grab.current = null;
          note.current?.removeAttribute('data-drag');
          note.current?.style.removeProperty('transform');
        }}
      >
        <span className="w-drip a" aria-hidden="true" />
        <span className="w-drip b" aria-hidden="true" />
        <span className="w-drip c" aria-hidden="true" />
        {!stowOnly && (
          <button type="button" className="w-note-corner" onClick={() => onRead(job)}>
            <span className="vh">Read the posting</span>
          </button>
        )}
        <h2 id={titleId} className="w-note-role" tabIndex={-1}>
          {job.title}
        </h2>
        <p className="w-note-org">{job.company}</p>
        <p className="w-note-fit">{fitLine(job.matchScore, fit.data)}</p>
        {!stowOnly && facts.length > 0 && (
          <ul className="w-note-facts">
            {facts.map((f) => (
              <li key={f.skill}>{f.skill}</li>
            ))}
          </ul>
        )}
        {stowOnly && (
          <div className="w-page-acts">
            <button
              type="button"
              className="w-page-act seal"
              disabled={stow.isPending}
              onClick={() => stow.mutate()}
            >
              Stow aboard
            </button>
            <button type="button" className="w-page-act" disabled={stow.isPending} onClick={hangBack}>
              Release
            </button>
          </div>
        )}
        {error && (
          <p className="w-note-err" role="alert">
            {error}
          </p>
        )}
      </div>
      {!stowOnly && (
        <div className="vh-row">
          <button type="button" className="vh" onClick={keep} disabled={decide.isPending}>
            Keep it in the logbook
          </button>
          <button type="button" className="vh" onClick={letGo} disabled={decide.isPending}>
            Let it go
          </button>
          <button type="button" className="vh" onClick={hangBack} disabled={decide.isPending}>
            Hang it back
          </button>
        </div>
      )}
    </dialog>
  );
}
