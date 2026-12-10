import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, WRITE_KEYS } from '@/api/api';
import { readPlan, savePlan, skillName, type Anchor } from './anchors';
import { countWord } from './briefing';

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const jobsWord = (n: number) => (n === 1 ? 'job' : 'jobs');

/** One wave, drawn twice as wide as the screen so it can drift without an edge showing. */
const WAVE = (() => {
  let d = 'M0 12';
  for (let x = 0; x < 800; x += 50) d += ` Q${x + 25} ${x % 100 ? 18 : 6} ${x + 50} 12`;
  return d;
})();

/** The owner's line: the match floor, drawn as the water's surface with its number on the right. */
export function Waterline({ floor }: { floor: number }) {
  return (
    <div className="waterline" role="separator" aria-label={`Your line: a ${floor} match`}>
      <svg viewBox="0 0 800 24" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        <path d={WAVE} />
      </svg>
      <span className="wl-tag" aria-hidden="true">
        {floor}
      </span>
    </div>
  );
}

function mustLine(a: Anchor): string {
  const n = a.jobs.length;
  if (a.musts === 0) return n === 1 ? 'The posting lists it as a nice-to-have.' : 'They list it as a nice-to-have.';
  if (a.musts === n) return n === 1 ? 'The posting calls it a must.' : 'All of them call it a must.';
  return `${cap(countWord(a.musts))} of them call it a must.`;
}

type Said = { kind: 'idle' } | { kind: 'proof' } | { kind: 'plan' } | { kind: 'unplan' } | { kind: 'confirm' } | { kind: 'sinking' } | { kind: 'sunk' } | { kind: 'error'; message: string };

/**
 * One anchor: the ask that holds jobs under the line, and three honest answers. Nothing here
 * changes a score: proof goes into the facts, a plan stays on this device, and sinking passes on
 * the jobs (the same Pass as the row sheet, after a confirm).
 */
function AnchorCard({ anchor }: { anchor: Anchor }) {
  const client = useQueryClient();
  const [said, setSaid] = useState<Said>({ kind: 'idle' });
  const [planned, setPlanned] = useState(() => readPlan().includes(anchor.skill));
  const name = skillName(anchor.skill);
  const n = anchor.jobs.length;

  const togglePlan = () => {
    const plan = readPlan().filter((s) => s !== anchor.skill);
    if (!planned) plan.push(anchor.skill);
    savePlan(plan);
    setPlanned(!planned);
    setSaid({ kind: planned ? 'unplan' : 'plan' });
  };

  const sink = async () => {
    setSaid({ kind: 'sinking' });
    try {
      await Promise.all(anchor.jobs.map((j) => api.triage(j.id, 'skip')));
      setSaid({ kind: 'sunk' });
      await Promise.all([...WRITE_KEYS, ['reach']].map((queryKey) => client.invalidateQueries({ queryKey: [...queryKey] })));
    } catch (err) {
      setSaid({ kind: 'error', message: err instanceof Error && err.message ? err.message : 'try again' });
    }
  };

  const message: Record<Said['kind'], string> = {
    idle: 'Nothing moves until you choose what is true.',
    proof: `Add ${name} to your facts with a link to the proof, like a repo or a service you ran. Once it is in, ${n === 1 ? 'this job rises' : 'these jobs rise'} on ${n === 1 ? 'its' : 'their'} own.`,
    plan: `${cap(name)} is on your plan. The ${jobsWord(n)} stay where ${n === 1 ? 'it is' : 'they are'} until there is proof.`,
    unplan: `${cap(name)} is off your plan.`,
    confirm: `Pass on ${n === 1 ? 'this job' : `these ${countWord(n)} jobs`}? ${n === 1 ? 'It goes' : 'They go'} to the seabed, and you can put ${n === 1 ? 'it' : 'them'} back from there.`,
    sinking: `Passing on ${n === 1 ? 'it' : 'them'}.`,
    sunk: `Passed. ${n === 1 ? 'It sank' : 'They sank'} to the seabed.`,
    error: '',
  };

  return (
    <section className="anchor" aria-label={`Held under by ${name}`}>
      <p className="anchor-lead">
        <b>{cap(name)}</b> holds {countWord(n)} {jobsWord(n)} under your line. {mustLine(anchor)}
      </p>
      <ul className="anchor-jobs">
        {anchor.jobs.map((j) => (
          <li key={j.id}>
            <span className="r-t">{j.title}</span>
            {j.company && <span className="r-s">{j.company}</span>}
          </li>
        ))}
      </ul>
      <div className="chain" aria-hidden="true" />
      <p className="anchor-said" role="status">
        {said.kind === 'error' ? `Could not pass on them: ${said.message}.` : message[said.kind]}
      </p>
      {said.kind === 'confirm' ? (
        <div className="anchor-choices">
          <button type="button" className="btn sm" onClick={() => void sink()}>
            Let {n === 1 ? 'it' : 'them'} sink
          </button>
          <button type="button" className="btn sm" onClick={() => setSaid({ kind: 'idle' })}>
            Keep {n === 1 ? 'it' : 'them'}
          </button>
        </div>
      ) : said.kind === 'sunk' || said.kind === 'sinking' ? null : (
        <div className="anchor-choices">
          <button type="button" className="btn sm go" onClick={() => setSaid({ kind: 'proof' })}>
            I have proof
          </button>
          <button type="button" className="btn sm" aria-pressed={planned} onClick={togglePlan}>
            {planned ? 'On my plan' : "I'll work on it"}
          </button>
          <button type="button" className="btn sm" onClick={() => setSaid({ kind: 'confirm' })}>
            Let {n === 1 ? 'it' : 'them'} sink
          </button>
        </div>
      )}
    </section>
  );
}

/** The shallows' anchors, most jobs held first. At most three, so the list stays a glance. */
export function AnchorList({ anchors }: { anchors: Anchor[] }) {
  if (anchors.length === 0) return null;
  return (
    <div className="anchors">
      {anchors.slice(0, 3).map((a) => (
        <AnchorCard key={a.skill} anchor={a} />
      ))}
    </div>
  );
}
