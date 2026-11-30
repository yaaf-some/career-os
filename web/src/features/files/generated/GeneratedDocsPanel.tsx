import { useRouter } from '@tanstack/react-router';
import { ExternalLink, FileText, Mail } from 'lucide-react';
import { useState, type MouseEvent } from 'react';
import { describeAiError } from '@/api/client';
import { Badge, Button, Input, Monogram, Notice, PaperSheet, Skeleton } from '@/components/ui';
import { useGoogleAccountEmail } from '@/features/settings/connections/api';
import { withGoogleAccount } from '@/features/settings/connections/google';
import { useFilesIndexQuery, type FilesDoc, type FilesJob } from '../api';
import { safeHttpUrl } from '@/lib/untrusted/safeHttpUrl';

const PAGE_SIZE = 8;

const KIND_LABELS: Record<FilesDoc['kind'], string> = {
  resume_doc: 'Resume',
  cover_doc: 'Cover letter',
  jd_doc: 'Job description',
  resume_pdf: 'Resume PDF',
};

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
      ...job.versions.flatMap((v) => [v.label ?? '', v.resume.title, v.cover_letter.title]),
      ...job.loose_docs.map((d) => d.title),
    ]
      .join(' ')
      .toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

function DocLink({ doc, email, name }: { doc: FilesDoc; email: string | null; name: string }) {
  const Icon = doc.kind === 'cover_doc' ? Mail : FileText;
  const label = KIND_LABELS[doc.kind] ?? 'Document';
  // Only web links: a stored address is never trusted to be one.
  if (!safeHttpUrl(doc.url, { httpsOnly: true })) {
    return <span className="text-xs text-[var(--wp-muted)]">{label}: no link saved</span>;
  }
  return (
    <a
      href={withGoogleAccount(doc.url, email)}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Open ${label.toLowerCase()}, ${name}`}
      title={doc.title}
      className="tap-control inline-flex min-h-10 items-center gap-1.5 rounded-[10px] bg-[var(--wp-accent-soft)] px-3 text-xs font-medium text-[var(--wp-accent)]"
    >
      <Icon className="h-3.5 w-3.5" />
      {label}
      <ExternalLink className="h-3 w-3" />
    </a>
  );
}

function JobDocs({ job, email }: { job: FilesJob; email: string | null }) {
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
            <span className="block truncate text-sm font-medium text-[var(--wp-ink)]">
              {job.title}
            </span>
            <span className="block truncate text-xs text-[var(--wp-muted)]">
              {job.company} · {day(job.latest_at)}
            </span>
          </span>
          {job.archived ? <Badge variant="neutral">Archived</Badge> : null}
        </a>

        {job.versions.length > 0 ? (
          <ul className="space-y-2">
            {job.versions.map((version) => {
              const name = `${job.title} at ${job.company}, version ${version.number}`;
              return (
                <li
                  key={version.run_id}
                  className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--wp-hairline)] pt-2"
                >
                  <span className="min-w-0 break-words text-xs text-[var(--wp-secondary)]">
                    <span className="font-semibold">v{version.number}</span>
                    {version.label ? ` · ${version.label}` : ''} · {day(version.created_at)}
                  </span>
                  <span className="flex flex-wrap gap-1.5">
                    <DocLink doc={version.resume} email={email} name={name} />
                    <DocLink doc={version.cover_letter} email={email} name={name} />
                  </span>
                </li>
              );
            })}
          </ul>
        ) : null}

        {job.loose_docs.length > 0 ? (
          <details className="border-t border-[var(--wp-hairline)] pt-2 text-xs">
            <summary className="cursor-pointer py-1 font-medium text-[var(--wp-warn)]">
              {job.loose_docs.length} not part of any version
            </summary>
            <p className="py-1 text-[var(--wp-muted)]">
              Usually left by a run that did not finish. Check one before you use it. You can remove
              it from the list on the job&apos;s Documents tab.
            </p>
            <ul className="space-y-1.5">
              {job.loose_docs.map((doc) => (
                <li key={doc.artifact_id} className="flex flex-wrap items-center gap-2">
                  <DocLink doc={doc} email={email} name={`${doc.title}, not part of a version`} />
                  <span className="min-w-0 break-words text-[var(--wp-secondary)]">
                    {doc.title}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </PaperSheet>
    </li>
  );
}

/** Resumes and cover letters Career OS has created, grouped by job. */
export function GeneratedDocsPanel() {
  const query = useFilesIndexQuery();
  const email = useGoogleAccountEmail();
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const jobs = query.data?.jobs ?? [];
  const matches = matchJobs(jobs, search);
  const versions = jobs.reduce((sum, job) => sum + job.versions.length, 0);

  return (
    <section className="space-y-2" data-testid="generated-docs">
      <div className="flex items-center justify-between gap-2 px-1 text-xs font-medium text-[var(--wp-muted)]">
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
        <PaperSheet className="px-4 py-4 text-sm text-[var(--wp-secondary)]">
          Nothing yet. Open a job and use its Documents tab to make a tailored resume and cover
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
            placeholder="Search by company, role or file name"
          />
          {matches.length === 0 ? (
            <p className="px-1 py-3 text-sm text-[var(--wp-muted)]">No documents match.</p>
          ) : (
            <ul className="space-y-2">
              {matches.slice(0, limit).map((job) => (
                <JobDocs key={job.job_id} job={job} email={email} />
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
