/** The board: one column per application stage. */
import { useQueryClient } from '@tanstack/react-query';
import { GripVertical } from 'lucide-react';
import { useCallback, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTrackerQuery, useUpdateTrackerMutation } from '@/api/queries';
import type { GmailThreadStatus, PipelineStage, TrackerEntry } from '@/api/types';
import { Button, Empty, Monogram, Notice, ScoreRing, Skeleton, useToast } from '@/components/ui';
import { cn } from '@/lib/cn';
import { STAGES, stageStyle, tint } from '@/lib/stages';
import { refreshJobData, useStageMove, type StageMove } from './api';
import { useBoardDrag } from './useBoardDrag';

const GMAIL_DOT: Record<GmailThreadStatus, { dot: string; label: string } | null> = {
  reply_received: { dot: 'bg-[var(--wp-good)]', label: 'Reply received' },
  awaiting_reply: { dot: 'bg-[var(--wp-accent)]', label: 'Awaiting reply' },
  draft_ready: { dot: 'bg-[var(--wp-accent)]', label: 'Draft ready' },
  none: null,
};

const FIELD =
  'h-9 min-w-0 rounded-[9px] border border-[var(--wp-hairline)] bg-[var(--wp-canvas)] px-2 text-xs text-[var(--wp-ink)] disabled:opacity-50';

function Card({
  entry,
  moving,
  dragging,
  onOpen,
  onMove,
  onDragStart,
}: {
  entry: TrackerEntry;
  moving: boolean;
  dragging: boolean;
  onOpen: () => void;
  onMove: (stage: PipelineStage) => void;
  onDragStart: (e: React.PointerEvent<HTMLElement>) => void;
}) {
  const followUp = useUpdateTrackerMutation();
  const qc = useQueryClient();
  const { showToast } = useToast();
  const gmail = GMAIL_DOT[entry.gmailStatus];
  const name = `${entry.title} at ${entry.company}`;

  return (
    <li
      className={cn(
        'paper-sheet space-y-2 rounded-[14px] p-2.5',
        (dragging || moving) && 'opacity-55',
      )}
      aria-busy={moving}
      data-testid="board-card"
    >
      <div className="flex items-start gap-1">
        <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 gap-2 text-left">
          <Monogram company={entry.company} size="sm" />
          <span className="min-w-0 flex-1">
            <span className="line-clamp-2 text-sm font-semibold text-[var(--wp-ink)]">
              {entry.title}
            </span>
            <span className="block truncate text-xs text-[var(--wp-muted)]">{entry.company}</span>
          </span>
          <ScoreRing score={entry.matchScore} size={30} />
        </button>
        {/* Pointer only: the stage menu below does the same for everyone else. */}
        <span
          aria-hidden="true"
          title="Drag to another stage"
          data-testid="drag-handle"
          onPointerDown={moving ? undefined : onDragStart}
          onContextMenu={(e) => e.preventDefault()}
          className="-mr-1.5 flex h-11 w-9 shrink-0 cursor-grab touch-none select-none items-center justify-center text-[var(--wp-muted)] [-webkit-touch-callout:none]"
        >
          <GripVertical className="h-4 w-4" />
        </span>
      </div>
      {gmail || entry.threadSubject ? (
        <div className="flex items-center gap-1.5 text-xs text-[var(--wp-secondary)]">
          {gmail ? (
            <>
              <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', gmail.dot)} aria-hidden="true" />
              <span className="shrink-0">{gmail.label}</span>
            </>
          ) : null}
          {entry.threadSubject ? <span className="truncate">{entry.threadSubject}</span> : null}
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-1.5">
        <select
          aria-label={`Change stage for ${name}`}
          value={entry.stage}
          disabled={moving}
          onChange={(e) => onMove(e.target.value as PipelineStage)}
          className={FIELD}
        >
          {STAGES.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
        <input
          type="date"
          aria-label={`Follow-up date for ${name}`}
          value={entry.nextFollowUpAt?.slice(0, 10) ?? ''}
          disabled={followUp.isPending}
          onChange={(e) =>
            followUp.mutate(
              {
                jobId: entry.jobId,
                nextFollowUpAt: e.target.value
                  ? new Date(`${e.target.value}T14:00:00Z`).toISOString()
                  : null,
              },
              {
                onSuccess: () => {
                  // The list sorts by follow-up date.
                  refreshJobData(qc);
                  showToast({
                    message: e.target.value
                      ? `Follow-up set for ${entry.company}`
                      : `Cleared follow-up for ${entry.company}`,
                  });
                },
                onError: (err) =>
                  showToast({
                    tone: 'danger',
                    message: `Follow-up not saved: ${err.message}`,
                  }),
              },
            )
          }
          className={cn(FIELD, 'font-mono-meta')}
        />
      </div>
    </li>
  );
}

export function TrackerView({
  onSelectRole,
  embedded = false,
  include,
  stage,
}: {
  onSelectRole: (jobId: string) => void;
  /** Inside the Jobs page, which already has the title. */
  embedded?: boolean;
  /** Narrows the cards to the jobs matching the page's filters. */
  include?: (jobId: string) => boolean;
  /** Shows one column's cards; the other columns stay as drop targets. */
  stage?: PipelineStage;
}) {
  const trackerQuery = useTrackerQuery();
  const { showToast } = useToast();
  const [failure, setFailure] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  const onFailure = useCallback((move: StageMove, error: Error) => {
    setFailure(
      `The move to ${stageStyle(move.to).label} failed: ${error.message} The card is back in ${stageStyle(move.from).label}.`,
    );
  }, []);
  const { move, moving } = useStageMove(onFailure);

  const moveEntry = useCallback(
    (entry: TrackerEntry, to: PipelineStage) => {
      setFailure(null);
      void move({ jobId: entry.jobId, from: entry.stage, to }, () =>
        showToast({
          tone: 'success',
          message: `Moved ${entry.company} to ${stageStyle(to).label}`,
        }),
      );
    },
    [move, showToast],
  );
  const { drag, start } = useBoardDrag(scroller, moveEntry);

  const entries = useMemo(() => trackerQuery.data?.entries ?? [], [trackerQuery.data]);
  const shown = useMemo(
    () =>
      entries.filter(
        (e) => (!include || include(e.jobId)) && (!stage || e.stage === stage),
      ),
    [entries, include, stage],
  );

  return (
    <div className="min-w-0 space-y-3" data-testid="tracker-view">
      {embedded ? null : <h1 className="font-serif-title text-3xl">Board</h1>}
      {failure ? (
        <Notice tone="danger">
          <div className="flex items-center justify-between gap-3">
            <span>{failure}</span>
            <Button size="sm" variant="ghost" onClick={() => setFailure(null)}>
              Dismiss
            </Button>
          </div>
        </Notice>
      ) : null}

      {trackerQuery.isLoading ? (
        <Skeleton className="h-72 w-full rounded-[16px]" />
      ) : trackerQuery.isError ? (
        <Empty
          title="Could not load the board"
          description={trackerQuery.error.message}
          action={<Button onClick={() => void trackerQuery.refetch()}>Try again</Button>}
        />
      ) : entries.length === 0 ? (
        <Empty
          title="Nothing in your pipeline yet"
          description="Save roles in Triage or from the list to start tracking them."
        />
      ) : (
        <>
          <p className="text-xs text-[var(--wp-muted)]">
            {shown.length} of {entries.length} applications. Drag a card by its handle, or use its
            stage menu.
          </p>
          <div
            ref={scroller}
            className="flex items-start gap-3 overflow-x-auto overscroll-x-contain pb-3"
            data-testid="board-scroller"
          >
            {STAGES.map((column) => {
              const cards = shown.filter((e) => e.stage === column.id);
              const over = drag?.over === column.id;
              return (
                <section
                  key={column.id}
                  aria-label={`${column.label} column`}
                  data-drop-stage={column.id}
                  className="w-[264px] shrink-0 rounded-[16px] border-2 p-2"
                  style={{
                    backgroundColor: tint(column.color, over ? 22 : 8),
                    borderColor: over ? column.color : 'transparent',
                  }}
                >
                  <h2 className="flex items-center justify-between gap-2 px-1 pb-2 text-sm font-semibold">
                    <span className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: column.color }}
                        aria-hidden="true"
                      />
                      {column.label}
                    </span>
                    <span className="font-mono-meta text-xs text-[var(--wp-muted)]">
                      {cards.length}
                    </span>
                  </h2>
                  {cards.length ? (
                    <ul className="space-y-2">
                      {cards.map((entry) => (
                        <Card
                          key={entry.jobId}
                          entry={entry}
                          moving={moving.has(entry.jobId)}
                          dragging={drag?.entry.jobId === entry.jobId}
                          onOpen={() => onSelectRole(entry.jobId)}
                          onMove={(to) => moveEntry(entry, to)}
                          onDragStart={(e) => start(entry, e)}
                        />
                      ))}
                    </ul>
                  ) : (
                    <p className="rounded-[12px] border border-dashed border-[var(--wp-hairline)] px-2 py-6 text-center text-xs text-[var(--wp-muted)]">
                      No cards
                    </p>
                  )}
                </section>
              );
            })}
          </div>
        </>
      )}

      {drag
        ? createPortal(
            <>
              {/* Every stage within reach, even when its column is off screen. */}
              <div
                data-drop-dock=""
                data-testid="drop-dock"
                aria-hidden="true"
                className="paper-floating fixed inset-x-2 bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] z-50 mx-auto grid max-w-xl select-none grid-cols-3 gap-1.5 rounded-[16px] p-2 md:bottom-4"
              >
                {STAGES.map((s) => (
                  <div
                    key={s.id}
                    data-drop-stage={s.id}
                    className="flex min-h-12 items-center justify-center rounded-[10px] border-2 px-1 text-center text-xs font-semibold"
                    style={{
                      backgroundColor: tint(s.color, drag.over === s.id ? 34 : 12),
                      borderColor: drag.over === s.id ? s.color : 'transparent',
                    }}
                  >
                    {s.label}
                  </div>
                ))}
              </div>
              <div
                aria-hidden="true"
                className="paper-floating pointer-events-none fixed left-0 top-0 z-[60] max-w-[220px] truncate rounded-[12px] px-3 py-2 text-xs font-semibold"
                style={{
                  transform: `translate(${drag.x - 24}px, ${drag.y - 56}px) rotate(-2deg)`,
                }}
              >
                {drag.entry.title}
              </div>
            </>,
            document.body,
          )
        : null}
    </div>
  );
}
