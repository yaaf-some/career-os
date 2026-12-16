import { useEffect, useState } from 'react';
import { type Application, type Job, useCvTemplates, useFacts, useTemplates, useUsage } from '@/api/api';
import { CoverNotePage } from '../CoverNoteSettings';
import { CvSettingsPage } from '../CvSettings';
import { Boards, Extraction, ScanNow, UsageToday } from '../YouControls';
import { FactsPage } from '../YouFacts';
import { InkedPage } from './InkedPage';
import {
  furthest,
  type HarbourBuildingId,
  logbookOf,
  STAGES,
  shoreCounts,
  stationStatus,
  tideOf,
} from './scene';

const META: Record<HarbourBuildingId, { title: string; kicker: string }> = {
  lighthouse: { title: 'Lighthouse', kicker: 'Boards, scan, keys & allowance' },
  boathouse: { title: 'Boathouse', kicker: 'Facts & letter templates' },
  office: { title: 'Harbour office', kicker: 'Replies & search milestones' },
};

/**
 * Interactive Harbour paper sheets (`W5 #450`):
 * - Lighthouse: daily key check (`ADR-046`) shown first, today's AI allowance, unread extraction,
 *   add-a-job, scan & job boards, and the 8-week posting chart.
 * - Boathouse: kept facts, CV template, and cover note template.
 * - Harbour office: unopened/recent replies + 4 search stakes (`Sent`, `Replied`, `Call`, `Offer`).
 */
export function HarbourSheet({
  building,
  onClose,
  onAdd,
  onOpenJob,
  unread,
  entries,
  jobs,
  jobsTotal,
  now,
  bottle,
  bottleRead,
  onBottleSeen,
}: {
  building: HarbourBuildingId | null;
  onClose: () => void;
  onAdd: () => void;
  onOpenJob: (jobId: string) => void;
  unread: number;
  entries: readonly Application[];
  jobs: readonly Job[];
  jobsTotal: number;
  now: Date;
  bottle: Application | null;
  bottleRead: boolean;
  onBottleSeen: () => void;
}) {
  if (!building) return null;
  const meta = META[building];
  return (
    <InkedPage key={building} title={meta.title} kicker={meta.kicker} onClose={onClose}>
      <button type="button" className="w-page-back" onClick={onClose}>
        Back to Harbour
      </button>
      {building === 'lighthouse' && (
        <LighthouseBody
          unread={unread}
          jobs={jobs}
          jobsTotal={jobsTotal}
          now={now}
          onAdd={() => {
            onClose();
            onAdd();
          }}
        />
      )}
      {building === 'boathouse' && <BoathouseBody />}
      {building === 'office' && (
        <OfficeBody
          entries={entries}
          bottle={bottle}
          bottleRead={bottleRead}
          onBottleSeen={onBottleSeen}
          onOpenJob={(jobId) => {
            onClose();
            onOpenJob(jobId);
          }}
        />
      )}
    </InkedPage>
  );
}

function LighthouseBody({
  unread,
  jobs,
  jobsTotal,
  now,
  onAdd,
}: {
  unread: number;
  jobs: readonly Job[];
  jobsTotal: number;
  now: Date;
  onAdd: () => void;
}) {
  const usage = useUsage();
  const keys = usage.data?.credentials;
  const tide = tideOf(jobs, jobsTotal, now);
  const max = Math.max(...tide.weeks, tide.usual ?? 0, 1) * 1.15;
  const weekNow = tide.weeks[tide.weeks.length - 1];
  const usualY = tide.usual === null ? null : 76 - (tide.usual / max) * 76;

  return (
    <div className="w-harbour-body">
      {/* Daily key check (`ADR-046`) sits first on the Lighthouse page, ahead of allowance. */}
      {keys && keys.lines.length > 0 && (
        <section className="w-page-edge" aria-labelledby="wl-lh-keys">
          <h3 id="wl-lh-keys" className="w-page-h">
            Keys need attention
          </h3>
          <ul className="yc-rows">
            {keys.lines.map((line) => (
              <li key={line} className="yc-row">
                <span className="yc-s" role="status">
                  {line}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="w-page-sub">
        {unread === 0
          ? 'Every posting has been read.'
          : `${unread} ${unread === 1 ? 'posting is' : 'postings are'} not read yet.`}
      </p>

      <div className="w-log-links">
        <button type="button" className="w-page-act" onClick={onAdd}>
          Add a job you found
        </button>
      </div>

      <ScanNow />
      <Extraction />
      <Boards />
      <UsageToday />

      <section className="sec yc" aria-labelledby="wl-lh-chart">
        <h3 id="wl-lh-chart">Weekly postings</h3>
        <div className="w-tide-card">
          <span className="w-tide-kicker">Tide almanac · new postings</span>
          <svg
            viewBox="0 0 318 106"
            role="img"
            aria-label={`New postings each week for ${tide.weeks.length} weeks: ${tide.weeks.join(', ')}. This week, ${weekNow}.`}
          >
            {tide.weeks.map((v, i) => {
              const h = Math.max(2, (v / max) * 76);
              return (
                <rect
                  key={`wk-${tide.weeks.length - i}`}
                  x={6 + i * 39}
                  y={76 - h}
                  width={24}
                  height={h}
                  rx={3}
                  className={i === tide.weeks.length - 1 ? 'w-tide-bar now' : 'w-tide-bar'}
                />
              );
            })}
            {usualY !== null && (
              <>
                <line x1={0} y1={usualY} x2={318} y2={usualY} className="w-tide-usual" />
                <text x={318} y={Math.max(11, usualY - 5)} textAnchor="end" className="w-tide-label">
                  usual week
                </text>
              </>
            )}
            <text x={6} y={94} className="w-tide-label">
              {tide.weeks.length} weeks ago
            </text>
            <text x={318} y={94} textAnchor="end" className="w-tide-label now">
              This week, {weekNow}
            </text>
          </svg>
        </div>
      </section>
    </div>
  );
}

function BoathouseBody() {
  const [room, setRoom] = useState<'hub' | 'facts' | 'cv' | 'cover'>('hub');
  const facts = useFacts();
  const cvTemplates = useCvTemplates();
  const templates = useTemplates();

  if (room === 'facts') return <FactsPage onBack={() => setRoom('hub')} />;
  if (room === 'cv') return <CvSettingsPage onBack={() => setRoom('hub')} />;
  if (room === 'cover') return <CoverNotePage onBack={() => setRoom('hub')} />;

  const statusData = {
    facts: facts.data,
    cvTemplates: cvTemplates.data,
    templates: templates.data,
    accentLabel: 'Amber',
  };

  return (
    <div className="w-harbour-body">
      <p className="w-page-sub">Your own facts and the frames used for letters and tailored CVs.</p>
      <ul className="w-log-jobs">
        <li>
          <button type="button" className="w-log-job" onClick={() => setRoom('facts')}>
            <span>Your facts</span>
            <span className="w-log-job-org">{stationStatus('facts', statusData)}</span>
          </button>
        </li>
        <li>
          <button type="button" className="w-log-job" onClick={() => setRoom('cv')}>
            <span>CV template</span>
            <span className="w-log-job-org">{stationStatus('cv', statusData)}</span>
          </button>
        </li>
        <li>
          <button type="button" className="w-log-job" onClick={() => setRoom('cover')}>
            <span>Cover note template</span>
            <span className="w-log-job-org">{stationStatus('cover', statusData)}</span>
          </button>
        </li>
      </ul>
    </div>
  );
}

function OfficeBody({
  entries,
  bottle,
  bottleRead,
  onBottleSeen,
  onOpenJob,
}: {
  entries: readonly Application[];
  bottle: Application | null;
  bottleRead: boolean;
  onBottleSeen: () => void;
  onOpenJob: (jobId: string) => void;
}) {
  useEffect(() => {
    if (bottle && !bottleRead) onBottleSeen();
  }, [bottle, bottleRead, onBottleSeen]);

  const counts = shoreCounts(entries);
  const far = furthest(counts);
  const replies = logbookOf(entries).filter(
    (e) => e.stage === 'recruiter' || e.stage === 'interviewing' || e.stage === 'offer',
  );

  return (
    <div className="w-harbour-body">
      <section className="w-page-sec" aria-labelledby="wl-off-replies">
        <h3 id="wl-off-replies" className="w-page-h">
          Replies
        </h3>
        {replies.length === 0 ? (
          <p className="w-page-sub">No replies logged yet. When an application hears back, it lands here.</p>
        ) : (
          <ul className="w-log-jobs">
            {replies.map((app) => (
              <li key={app.applicationId}>
                <button type="button" className="w-log-job" onClick={() => onOpenJob(app.jobId)}>
                  <span>{app.title}</span>
                  <span className="w-log-job-org">
                    {app.company} · {app.stage === 'recruiter' ? 'Replied' : app.stage}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="w-page-sec" aria-labelledby="wl-off-stakes">
        <h3 id="wl-off-stakes" className="w-page-h">
          Milestones
        </h3>
        <ol className="w-shore-stakes">
          {STAGES.map((label, i) => (
            <li key={label} className="w-shore-stake" data-reached={i <= far ? 'true' : undefined}>
              <span className="w-shore-stake-name">{label}</span>
              <span className="w-shore-stake-num">{counts[i] ?? 0}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
