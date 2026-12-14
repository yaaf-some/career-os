import type { Job } from '@/api/api';
import { tagLines } from './scene';

/**
 * What is written on a paper tag: the role, then the company, where it is and when it was found.
 * The same words are the tag's accessible name, so nothing is repeated for the ear.
 */
export function TagText({ job }: { job: Job }) {
  const { company, where, found } = tagLines(job, new Date());
  return (
    <>
      <span className="w-float-role">{job.title}</span>
      {company && <span className="w-float-org">{company}</span>}
      {where && <span className="w-float-meta">{where}</span>}
      {found && <span className="w-float-meta">{found}</span>}
    </>
  );
}
