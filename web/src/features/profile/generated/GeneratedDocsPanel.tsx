import { useRouter } from '@tanstack/react-router';
import { FileText, Mail, Printer } from 'lucide-react';
import { useState, type MouseEvent } from 'react';
import { describeAiError } from '@/api/client';
import {
  Badge,
  Button,
  Input,
  Monogram,
  Notice,
  PaperSheet,
  Skeleton,
  usePrintDocument,
} from '@/components/ui';
import { useFilesIndexQuery, type FilesJob, type FilesVersion } from '../api';

const PAGE_SIZE = 8;

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

/** Keeps jobs where every search word appears in the job or one of its documents. */
export function matchJobs(jobs: FilesJob[], query: string): FilesJob[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return jobs;
  return jobs.filter((job) => {
    const text = [
      job.company,
      job.title,
      ...job.versions.flatMap((v) => [
        v.label ?? '',
        v.resume_title,
        v.cover_letter_title,
      ]),
    ]
      .join(' ')
      .toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

function JobDocs({
  job,
  onPrint,
}: {
  job: FilesJob;
  onPrint: (title: string, markdown: string) => void;
}) {
  const router = useRouter({ warn: false });
  const openDocuments = (e: MouseEvent) => {
    if (!router || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    void router.navigate({
      to: '/jobs/$jobId',
      params: { jobId: job.job_id },
      search: { tab: 'documents' },
    });
  };

  return (
    <li>
      <PaperSheet className="space-y-3 p-4">
        <a
          href={`/jobs/${encodeURIComponent(job.job_id)}?tab=documents`}
          onClick={openDocuments}
          className="tap-control flex items-center gap-3"
        >
          <Monogram company={job.company} size="sm" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-primary">
              {job.title}
            </span>
            <span className="block truncate text-xs text-muted">
              {job.company} · {day(job.latest_at)}
            </span>
          </span>
          {job.archived ? <Badge variant="neutral">Archived</Badge> : null}
        </a>

        {job.versions.length > 0 ? (
          <ul className="divide-y divide-hairline">
            {job.versions.map((version: FilesVersion) => (
              <li
                key={version.run_id}
                className="flex flex-wrap items-center justify-between gap-2 py-2"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-secondary">
                    <span className="font-medium text-primary">v{version.number}</span>
                    {version.label ? <span>· {version.label}</span> : null}
                    <span>· {day(version.updated_at ?? version.created_at)}</span>
                    {version.has_resume_edits || version.has_cover_letter_edits ? (
                      <Badge variant="success">Edited</Badge>
                    ) : null}
                    {version.grounding_flags.length > 0 ? (
                      <Badge variant="warning">Review flagged</Badge>
                    ) : null}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="tonal"
                    aria-label={`Print resume for ${job.company} v${version.number}`}
                    onClick={() => onPrint(version.resume_title, version.resume_markdown)}
                  >
                    <FileText className="h-4 w-4" aria-hidden="true" />
                    <Printer className="h-4 w-4" aria-hidden="true" />
                    <span>Resume PDF</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="tonal"
                    aria-label={`Print cover letter for ${job.company} v${version.number}`}
                    onClick={() =>
                      onPrint(version.cover_letter_title, version.cover_letter_markdown)
                    }
                  >
                    <Mail className="h-4 w-4" aria-hidden="true" />
                    <Printer className="h-4 w-4" aria-hidden="true" />
                    <span>Cover letter PDF</span>
                  </Button>
                  <a
                    href={`/jobs/${encodeURIComponent(job.job_id)}?tab=documents`}
                    onClick={openDocuments}
                    className="tap-control px-2 text-xs font-medium text-accent-strong hover:underline"
                  >
                    Edit in job
                  </a>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </PaperSheet>
    </li>
  );
}

/** Resumes and cover letters saved per job, ready to print or open in the live editor. */
export function GeneratedDocsPanel() {
  const query = useFilesIndexQuery();
  const { printDocument, printPortal } = usePrintDocument();
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const jobs = query.data?.jobs ?? [];
  const matches = matchJobs(jobs, search);
  const versions = jobs.reduce((sum, job) => sum + job.versions.length, 0);

  return (
    <section className="space-y-2" data-testid="generated-docs">
      {printPortal}
      <div className="flex items-center justify-between gap-2 px-1 text-xs font-medium text-muted">
        <h2>Resumes and cover letters</h2>
        {jobs.length > 0 ? (
          <span>
            {versions} {versions === 1 ? 'version' : 'versions'} · {jobs.length}{' '}
            {jobs.length === 1 ? 'job' : 'jobs'}
          </span>
        ) : null}
      </div>

      {query.isError ? (
        <Notice tone="danger">
          Your documents could not be loaded: {describeAiError(query.error)}
        </Notice>
      ) : query.isLoading ? (
        <Skeleton className="h-32 w-full" />
      ) : jobs.length === 0 ? (
        <PaperSheet className="px-4 py-4 text-sm text-secondary">
          Nothing yet. Open a job and use its Documents tab to tailor or draft a resume and cover
          letter.
        </PaperSheet>
      ) : (
        <>
          <Input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setLimit(PAGE_SIZE);
            }}
            aria-label="Search generated documents"
            placeholder="Search by company, role or version name"
          />
          {matches.length === 0 ? (
            <p className="px-1 py-3 text-sm text-muted">No documents match.</p>
          ) : (
            <ul className="space-y-2">
              {matches.slice(0, limit).map((job) => (
                <JobDocs key={job.job_id} job={job} onPrint={printDocument} />
              ))}
            </ul>
          )}
          {matches.length > limit ? (
            <Button variant="ghost" size="sm" onClick={() => setLimit(limit + PAGE_SIZE)}>
              Show more ({matches.length - limit} left)
            </Button>
          ) : null}
        </>
      )}
    </section>
  );
}
