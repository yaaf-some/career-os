import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, MailPlus } from 'lucide-react';
import { useState } from 'react';
import { ApiError } from '@/api/core';
import { queryKeys, useSaveEmailDraftMutation } from '@/api/queries';
import type { JobDetail } from '@/api/types';
import { Badge, Button, Input, Notice, Textarea, useToast } from '@/components/ui';
import { errorText, useJobContactsQuery } from './api';
import { GMAIL_DRAFTS_URL } from './format';
import { OutsideLink, Section } from './parts';

/** The API keeps the text before it calls Google, so only these failures lose nothing. */
function wasKeptHere(err: unknown): boolean {
  return err instanceof ApiError && ![0, 400, 404].includes(err.status);
}

export function EmailDraftCard({ job }: { job: JobDetail }) {
  const save = useSaveEmailDraftMutation();
  const contacts = useJobContactsQuery(job.id);
  const qc = useQueryClient();
  const { showToast } = useToast();

  // Seeded once per mount (the page keys tabs by job), so a background refetch
  // never discards unsaved edits.
  const [to, setTo] = useState(job.gmailDraft?.to ?? '');
  const [subject, setSubject] = useState(job.gmailDraft?.subject ?? `Application: ${job.title}`);
  const [body, setBody] = useState(
    job.gmailDraft?.body ??
      `Hello ${job.company} team,\n\nI am writing to follow up regarding the ${job.title} role.\n\nBest regards,`,
  );
  // The confirmation covers the text as it was ticked: any edit clears it.
  const [reviewed, setReviewed] = useState(false);
  const edit = (set: (value: string) => void) => (value: string) => {
    set(value);
    setReviewed(false);
    save.reset();
  };

  const stored = job.gmailDraft;
  const unchanged =
    stored !== null && stored.to === to.trim() && stored.subject === subject && stored.body === body;
  const inGmail = unchanged && stored.confirmed;
  const addresses = (contacts.data ?? []).filter((c) => c.email);

  const submit = (confirmed: boolean) =>
    save.mutate(
      { id: job.id, payload: { to, subject, body, confirmed } },
      {
        onSuccess: () =>
          showToast({
            tone: 'success',
            message: confirmed ? 'Saved to Gmail Drafts' : 'Saved draft here',
          }),
        // The text may be saved even though Google failed.
        onError: () => void qc.invalidateQueries({ queryKey: queryKeys.jobs }),
      },
    );

  return (
    <Section
      id="activity-draft"
      title="Email draft"
      icon={MailPlus}
      color="var(--hue-7)"
      trailing={
        <Badge variant={inGmail ? 'success' : 'warning'}>
          {inGmail ? 'In Gmail Drafts' : unchanged ? 'Draft here only' : 'Not saved yet'}
        </Badge>
      }
    >
      <div className="space-y-2.5 text-sm">
        <label className="block space-y-1">
          <span className="text-xs text-[var(--wp-muted)]">To</span>
          <Input
            type="email"
            className="min-h-11"
            autoCapitalize="none"
            value={to}
            onChange={(e) => edit(setTo)(e.target.value)}
          />
        </label>
        {addresses.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {addresses.map((contact) => (
              <Button
                key={contact.id}
                size="sm"
                className="min-h-10 max-w-full"
                aria-label={`Write to ${contact.name}`}
                onClick={() => edit(setTo)(contact.email ?? '')}
              >
                <span className="truncate">To {contact.name}</span>
              </Button>
            ))}
          </div>
        ) : null}
        <label className="block space-y-1">
          <span className="text-xs text-[var(--wp-muted)]">Subject</span>
          <Input
            type="text"
            className="min-h-11"
            value={subject}
            onChange={(e) => edit(setSubject)(e.target.value)}
          />
        </label>
        <label className="block space-y-1">
          <span className="text-xs text-[var(--wp-muted)]">Body</span>
          <Textarea rows={7} value={body} onChange={(e) => edit(setBody)(e.target.value)} />
        </label>
        <label className="flex min-h-10 items-start gap-2.5 text-xs text-[var(--wp-secondary)]">
          <input
            type="checkbox"
            checked={reviewed}
            onChange={(e) => setReviewed(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--wp-accent)]"
          />
          <span>
            I have reviewed the recipient, subject and claims. Career OS only saves it to Gmail
            Drafts; you send it from Gmail.
          </span>
        </label>
        {!job.inPipeline ? (
          <p className="text-xs text-[var(--wp-muted)]">
            Saving a draft also adds this job to your pipeline as Saved.
          </p>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-2">
        <Button className="min-h-11" disabled={save.isPending} onClick={() => submit(false)}>
          Save draft here
        </Button>
        <Button
          variant="primary"
          className="min-h-11"
          disabled={!reviewed || !to.trim() || save.isPending}
          onClick={() => submit(true)}
        >
          <CheckCircle2 className="h-4 w-4" />
          <span>Save to Gmail Drafts (you send it)</span>
        </Button>
        {inGmail ? <OutsideLink href={GMAIL_DRAFTS_URL}>Open Gmail drafts</OutsideLink> : null}
      </div>

      {save.isError ? (
        <Notice tone="danger">
          {errorText(save.error)}
          {wasKeptHere(save.error) ? ' Your draft text is saved here.' : ''}
        </Notice>
      ) : null}
    </Section>
  );
}
