import { useReach, type ReachSkill } from '@/api/api';
import { countWord } from './briefing';

/** How a skill tag reads in a sentence. Tags are lowercase keys (`ci-cd`, `go`); most read as they are. */
const NAMES: Readonly<Record<string, string>> = {
  aws: 'AWS',
  gcp: 'GCP',
  azure: 'Azure',
  go: 'Go',
  'ci-cd': 'CI/CD',
  iac: 'infrastructure as code',
  'customer-facing': 'customer-facing work (demos, proofs of concept, presentations)',
  kubernetes: 'Kubernetes',
  terraform: 'Terraform',
  python: 'Python',
};

const skillName = (tag: string): string => NAMES[tag] ?? tag.replace(/-/g, ' ');

const jobsWord = (n: number) => (n === 1 ? 'job' : 'jobs');

/** The one sentence on top: the best skill and what it would do. */
function reachLead(best: ReachSkill, floor: number): string {
  if (best.opens > 0) {
    return `Project work in ${skillName(best.skill)} would bring ${countWord(best.opens)} more ${jobsWord(best.opens)} over ${floor}.`;
  }
  const name = skillName(best.skill);
  return `No single skill brings a job over ${floor} yet. ${name.charAt(0).toUpperCase()}${name.slice(1)} raises the most matches.`;
}

const round = (n: number) => Math.round(n);

/**
 * "One skill away": the counterfactual on your own scoring. For each skill your facts do not cover
 * yet, how many open jobs would clear the match floor if you had project work in it. Read-only:
 * nothing here changes a fact or a score. Hidden until the profile is loaded and a skill would lift a job.
 */
export function OneSkillAway() {
  const reach = useReach();
  if (!reach.data?.profileLoaded) return null;
  const [best] = reach.data.skills;
  if (!best) return null;
  const { floor } = reach.data;
  return (
    <section className="group reach" aria-label="One skill away">
      <h2>
        <span>One skill away</span>
      </h2>
      <p className="sub">{reachLead(best, floor)}</p>
      <ul className="reach-list">
        {reach.data.skills.map((s) => (
          <li key={s.skill}>
            <details className="fold">
              <summary>
                <span className="reach-name">{skillName(s.skill)}</span>
                <span className="n">
                  {s.opens > 0 ? `opens ${s.opens}` : `raises ${s.lifts}`}
                  {s.coverage === 'stretch' ? ', lab only today' : ''}
                </span>
              </summary>
              <ul className="rows">
                {s.jobs.map((j) => (
                  <li key={j.id} className="reach-job">
                    <span className="r-main">
                      <span className="r-t">{j.title}</span>
                      {j.company && <span className="r-s">{j.company}</span>}
                    </span>
                    <span className={j.from < floor && j.to >= floor ? 'r-match up' : 'r-match'}>
                      <span className="vh">match </span>
                      {round(j.from)} to {round(j.to)}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}
