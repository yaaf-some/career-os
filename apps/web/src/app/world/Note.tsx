import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type PointerEvent, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { api, type Job, useFit, WRITE_KEYS } from '@/api/api';
import { ApiError } from '@/api/request';
import { angleWords, FolioFindings, findingsStatus, folioAngle, WetFindings } from '../Brief';
import { catchAuthority, ownsCatchAuthority } from './catchAuthority';
import { GhostFinger } from './Ghost';
import { useHints } from './hints';
import { fitLine } from './scene';
import {
  FOLIO_HEIGHT,
  FOLIO_WIDTH,
  type FolioProjectionSignal,
  paperTransform,
} from './stage/engine/folioProjection';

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
  canStow = false,
  catchOccurrence,
  haulInspection = false,
  folioSignal,
  haulOutcome = false,
  onCatchConflict,
  onHeldAcknowledged,
  onDecided,
  onClose,
  onRead,
}: {
  job: Job | null;
  canStow?: boolean;
  catchOccurrence?: string;
  haulInspection?: boolean;
  folioSignal?: FolioProjectionSignal;
  haulOutcome?: boolean;
  onCatchConflict?: () => void;
  onHeldAcknowledged?: (job: Job, occurrence: string, fate: 'hold' | 'back') => void;
  onDecided: (job: Job, fate: 'hold' | 'back') => void;
  onClose: () => void;
  onRead: (job: Job) => void;
}) {
  return job ? (
    <NoteDialog
      key={catchOccurrence ?? job.id}
      job={job}
      canStow={canStow}
      catchOccurrence={catchOccurrence}
      haulInspection={haulInspection}
      folioSignal={folioSignal}
      haulOutcome={haulOutcome}
      onCatchConflict={onCatchConflict}
      onHeldAcknowledged={onHeldAcknowledged}
      onDecided={onDecided}
      onClose={onClose}
      onRead={onRead}
    />
  ) : null;
}

function NoteDialog({
  job,
  canStow = false,
  catchOccurrence,
  haulInspection = false,
  folioSignal,
  haulOutcome = false,
  onCatchConflict,
  onHeldAcknowledged,
  onDecided,
  onClose,
  onRead,
}: {
  job: Job;
  canStow?: boolean;
  catchOccurrence?: string;
  haulInspection?: boolean;
  folioSignal?: FolioProjectionSignal;
  haulOutcome?: boolean;
  onCatchConflict?: () => void;
  onHeldAcknowledged?: (job: Job, occurrence: string, fate: 'hold' | 'back') => void;
  onDecided: (job: Job, fate: 'hold' | 'back') => void;
  onClose: () => void;
  onRead: (job: Job) => void;
}) {
  const client = useQueryClient();
  const fit = useFit(job.id);
  const currentFit = fit.isFetching || fit.isError ? undefined : fit.data;

  const dialog = useRef<HTMLDialogElement>(null);
  const note = useRef<HTMLDivElement>(null);
  const inkRegion = useRef<HTMLElement>(null);
  const keepAnchor = useRef<HTMLButtonElement>(null),
    releaseAnchor = useRef<HTMLButtonElement>(null),
    returnAnchor = useRef<HTMLButtonElement>(null);
  const useFolio = haulInspection && !!folioSignal;
  const grab = useRef<{ x: number; y: number; pointer: number } | null>(null);
  const writing = useRef(false);
  const titleId = useId();
  const stowRequest = useRef<string | null>(null);
  const [generation, setGeneration] = useState<number | null>(null);
  const [intentError, setIntentError] = useState(false);
  // Capture once for this opened note, before enabling the optional write. Never
  // refresh the generation on retry: a different decision belongs to a new catch.
  useEffect(() => {
    if (!canStow) return;
    let alive = true;
    void api.catchIntent(job.id).then(
      ({ generation }) => {
        if (alive) setGeneration(generation);
      },
      () => {
        if (alive) setIntentError(true);
      },
    );
    return () => {
      alive = false;
    };
  }, [canStow, job.id]);
  const [leaving, setLeaving] = useState<'up' | 'down' | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The first note shows its gesture once, ever: a ghost finger, or two small arrows with Reduce Motion.
  const hints = useHints();
  const [ghosted, setGhosted] = useState(false);
  const [still] = useState(
    () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  const hint = !catchOccurrence && hints.ready && hints.show('note') && !ghosted;

  useEffect(() => {
    const el = dialog.current;
    if (!el || el.open) return;
    // jsdom, and anything without the dialog methods, falls back to the attribute.
    if (typeof el.showModal === 'function') el.showModal();
    else el.setAttribute('open', '');
    el.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
  }, []);

  useLayoutEffect(() => {
    if (!useFolio || !folioSignal) return;
    return folioSignal.subscribe((p) => {
      const el = dialog.current,
        paper = note.current;
      if (!el || !paper) return;
      const transform = p ? paperTransform(p.paper) : null;
      if (!p || !transform) {
        delete el.dataset.folioReady;
        return;
      }
      paper.style.transform = transform;
      if (import.meta.env.VITE_HAUL_TEST === 'true') el.dataset.folioCorners = JSON.stringify(p.paper);
      for (const [ref, point] of [
        [keepAnchor, p.keep],
        [releaseAnchor, p.release],
        [returnAnchor, p.putBack],
      ] as const) {
        if (ref.current) {
          ref.current.style.left = point.x + 'px';
          ref.current.style.top = point.y + 'px';
        }
      }
      el.dataset.folioReady = 'true';
    });
  }, [useFolio, folioSignal]);

  const decide = useMutation({
    mutationFn: async (action: 'shortlist' | 'skip') =>
      catchOccurrence
        ? { kind: 'held' as const, data: await api.resolveCatch(job.id, catchOccurrence, action) }
        : { kind: 'direct' as const, data: await api.triage(job.id, action) },
    onMutate: () => {
      setError(null);
      return catchAuthority(client);
    },
    onSuccess: (result, action, authority) => {
      if (result.kind === 'held') {
        const data = result.data;
        const current = ownsCatchAuthority(client, authority);
        const conflict =
          !current || data.currentStatus !== data.status || data.catches.some((c) => c.jobId === job.id);
        if (!conflict && catchOccurrence)
          onHeldAcknowledged?.(job, catchOccurrence, action === 'shortlist' ? 'hold' : 'back');
        if (current) client.setQueryData(['catch-box'], { ids: data.ids, catches: data.catches });
        if (conflict) {
          for (const key of WRITE_KEYS) void client.invalidateQueries({ queryKey: [...key] });
          onCatchConflict?.();
          onClose();
          return;
        }
      }
      hints.done('note');
      onDecided(job, action === 'shortlist' ? 'hold' : 'back');
      for (const key of WRITE_KEYS) void client.invalidateQueries({ queryKey: [...key] });
    },
    onError: (err) => {
      writing.current = false;
      setLeaving(null);
      if (catchOccurrence && err instanceof ApiError && err.status === 409) {
        for (const key of WRITE_KEYS) void client.invalidateQueries({ queryKey: [...key] });
        onCatchConflict?.();
        onClose();
        return;
      }
      setError(messageOf(err));
    },
  });

  const stow = useMutation({
    mutationFn: () => {
      stowRequest.current ??= crypto.randomUUID();
      if (generation === null) throw new Error('Could not check the haul.');
      return api.stowCatch(job.id, stowRequest.current, generation);
    },
    onMutate: () => {
      setError(null);
      return catchAuthority(client);
    },
    onSuccess: (data, _variables, authority) => {
      if (!ownsCatchAuthority(client, authority)) {
        for (const key of WRITE_KEYS) void client.invalidateQueries({ queryKey: [...key] });
        onCatchConflict?.();
        onClose();
        return;
      }
      client.setQueryData(['catch-box'], data);
      hints.done('note');
      onClose();
      void client.invalidateQueries({ queryKey: ['catch-box'] });
    },
    onError: (err) => {
      if (
        err instanceof ApiError &&
        (err.code === 'CATCH_GENERATION_CHANGED' || err.code === 'CATCH_NOT_HELD')
      ) {
        for (const key of WRITE_KEYS) void client.invalidateQueries({ queryKey: [...key] });
        onCatchConflict?.();
        onClose();
        return;
      }
      setError(messageOf(err));
      void client.invalidateQueries({ queryKey: ['catch-box'] });
    },
  });
  const pending = decide.isPending || stow.isPending || haulOutcome;
  const keep = () => {
    if (pending || writing.current) return;
    writing.current = true;
    if (!useFolio) setLeaving('up');
    decide.mutate('shortlist');
  };
  const letGo = () => {
    if (pending || writing.current) return;
    writing.current = true;
    if (!useFolio) setLeaving('down');
    decide.mutate('skip');
  };
  const hangBack = () => {
    if (pending || writing.current) return;
    hints.done('note');
    onClose();
  };

  const place = (dx: number, dy: number) => {
    const el = note.current;
    if (!el) return;
    el.style.transform = `translate3d(${dx}px, ${dy}px, 0) rotate(${dx / 36}deg)`;
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (
      catchOccurrence ||
      (e.target as HTMLElement).closest('button') ||
      pending ||
      writing.current ||
      grab.current
    )
      return;
    grab.current = { x: e.clientX, y: e.clientY, pointer: e.pointerId };
    note.current?.setAttribute('data-drag', '');
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const g = grab.current;
    if (g?.pointer === e.pointerId) place(e.clientX - g.x, e.clientY - g.y);
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    const g = grab.current;
    if (g?.pointer !== e.pointerId) return;
    grab.current = null;
    note.current?.removeAttribute('data-drag');
    const what = noteMove(e.clientX - g.x, e.clientY - g.y);
    // A kept or let-go note leaves from where it was let go; anything less settles back.
    if (what === 'keep') keep();
    else if (what === 'letgo') letGo();
    else if (what === 'hang') hangBack();
    else note.current?.style.removeProperty('transform');
  };

  if (useFolio)
    return (
      <dialog
        ref={dialog}
        className="w-note-veil w-folio-veil"
        aria-labelledby={titleId}
        onKeyDown={(event) => {
          const region = inkRegion.current;
          if (!region || region.scrollHeight <= region.clientHeight) return;
          const distance =
            event.key === 'PageDown'
              ? region.clientHeight * 0.8
              : event.key === 'PageUp'
                ? -region.clientHeight * 0.8
                : event.key === 'ArrowDown'
                  ? 42
                  : event.key === 'ArrowUp'
                    ? -42
                    : 0;
          if (!distance) return;
          event.preventDefault();
          region.scrollTop += distance;
        }}
        onCancel={(e) => {
          e.preventDefault();
          hangBack();
        }}
      >
        <div ref={note} className="w-note w-folio-paper" style={{ width: FOLIO_WIDTH, height: FOLIO_HEIGHT }}>
          <h2 id={titleId} className="w-note-role" tabIndex={-1}>
            {job.title}
          </h2>
          <p className="w-note-org">{job.company}</p>
          <p className="w-note-fit">
            {fit.isFetching
              ? 'Checking the posting…'
              : fit.isError
                ? 'Could not recheck fit.'
                : fitLine(job.matchScore, currentFit)}
          </p>
          {currentFit?.brief?.findings?.jobId === job.id && findingsStatus(currentFit.brief.findings) && (
            <p role="status" className="w-folio-status">
              {findingsStatus(currentFit.brief.findings)}
            </p>
          )}
          <section ref={inkRegion} className="w-folio-ink" aria-label="Verified evidence">
            <FolioFindings report={currentFit?.brief?.findings} jobId={job.id} />
            {currentFit?.brief?.findings?.jobId === job.id && (
              <p className="w-folio-angle">{folioAngle(currentFit.brief)}</p>
            )}
          </section>
          <button
            type="button"
            className="w-folio-read"
            aria-label="Read the posting"
            disabled={pending}
            onClick={() => {
              if (!writing.current) onRead(job);
            }}
          >
            Read posting
          </button>
          {error && (
            <p className="w-folio-err" role="alert">
              {error}
            </p>
          )}
          {decide.isPending && (
            <p className="w-folio-status" role="status">
              Saving…
            </p>
          )}
        </div>
        <button
          ref={keepAnchor}
          type="button"
          className="w-folio-action keep"
          disabled={pending}
          onClick={keep}
          aria-label="Keep it in the logbook"
        >
          Keep
        </button>
        <button
          ref={releaseAnchor}
          type="button"
          className="w-folio-action release"
          disabled={pending}
          onClick={letGo}
          aria-label="Let it go"
        >
          Let go
        </button>
        <button
          ref={returnAnchor}
          type="button"
          className="w-folio-action return"
          disabled={pending}
          onClick={hangBack}
        >
          Put back
        </button>
        <button type="button" className="vh" disabled={pending} onClick={hangBack}>
          Close the haul note
        </button>
      </dialog>
    );

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes it (onCancel) and the controls inside are real buttons; this click only catches a tap on the water around the note.
    <dialog
      ref={dialog}
      className={haulInspection ? 'w-note-veil w-haul-inspection' : 'w-note-veil'}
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
        onPointerCancel={(e) => {
          if (grab.current?.pointer !== e.pointerId) return;
          grab.current = null;
          note.current?.removeAttribute('data-drag');
          note.current?.style.removeProperty('transform');
        }}
      >
        <span className="w-drip a" aria-hidden="true" />
        <span className="w-drip b" aria-hidden="true" />
        <span className="w-drip c" aria-hidden="true" />
        <button
          type="button"
          className="w-note-corner"
          disabled={pending}
          onClick={() => {
            if (!writing.current) onRead(job);
          }}
        >
          <span className="vh">Read the posting</span>
        </button>
        <h2 id={titleId} className="w-note-role" tabIndex={-1}>
          {job.title}
        </h2>
        <p className="w-note-org">{job.company}</p>
        <p className="w-note-fit">
          {fit.isFetching
            ? 'Checking the posting…'
            : fit.isError
              ? 'Could not recheck fit.'
              : fitLine(job.matchScore, currentFit)}
        </p>
        {catchOccurrence &&
          currentFit?.brief?.findings?.jobId === job.id &&
          findingsStatus(currentFit.brief.findings) && (
            <p className="w-note-fit" role="status">
              {findingsStatus(currentFit.brief.findings)}
            </p>
          )}
        <WetFindings report={currentFit?.brief?.findings} jobId={job.id} />
        {catchOccurrence && currentFit?.brief?.findings?.jobId === job.id && (
          <p className="w-note-fit">{angleWords(currentFit.brief)}</p>
        )}
        {(canStow || catchOccurrence) && (
          <div className="w-page-acts">
            {canStow && (
              <button
                type="button"
                className="w-page-act"
                disabled={pending || generation === null}
                onClick={() => stow.mutate()}
              >
                {stow.isPending ? 'Stowing…' : 'Stow aboard'}
              </button>
            )}
            <button type="button" className="w-page-act seal" disabled={pending} onClick={keep}>
              Keep it in the logbook
            </button>
            <button type="button" className="w-page-act" disabled={pending} onClick={letGo}>
              Let it go
            </button>
            {catchOccurrence && (
              <button type="button" className="w-page-act" disabled={pending} onClick={hangBack}>
                Put back
              </button>
            )}
          </div>
        )}
        {intentError && (
          <p className="w-note-err" role="status">
            Could not check the haul. Read or keep this role now.
          </p>
        )}
        {error && (
          <p className="w-note-err" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="vh-row">
        {!canStow && !catchOccurrence && (
          <>
            <button type="button" className="vh" onClick={keep} disabled={pending}>
              Keep it in the logbook
            </button>
            <button type="button" className="vh" onClick={letGo} disabled={pending}>
              Let it go
            </button>
          </>
        )}
        <button type="button" className="vh" onClick={hangBack} disabled={pending}>
          {catchOccurrence ? 'Close the haul note' : 'Hang it back'}
        </button>
      </div>
    </dialog>
  );
}
