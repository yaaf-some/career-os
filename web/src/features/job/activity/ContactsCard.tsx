import { Link2, Mail, Phone, UserPlus, Users } from 'lucide-react';
import { useState, type FormEvent, type InputHTMLAttributes } from 'react';
import type { JobDetail } from '@/api/types';
import { Button, Input, Monogram, Notice, Textarea } from '@/components/ui';
import {
  errorText,
  useContactMutation,
  useContactSearchQuery,
  useJobContactsQuery,
  type Contact,
  type ContactInput,
} from './api';
import { mailtoHref, telHref, webUrl } from './format';
import { LoadFailure, OutsideLink, Section } from './parts';
import { useDebounced } from './useDebounced';

type TextField = Exclude<keyof ContactInput, 'notes'>;

const FIELDS: {
  id: TextField;
  label: string;
  max: number;
  props?: InputHTMLAttributes<HTMLInputElement>;
}[] = [
  { id: 'name', label: 'Name', max: 200, props: { autoCapitalize: 'words' } },
  { id: 'role', label: 'Role', max: 200 },
  { id: 'company', label: 'Company', max: 200 },
  { id: 'email', label: 'Email', max: 320, props: { type: 'email', autoCapitalize: 'none' } },
  { id: 'phone', label: 'Phone', max: 50, props: { type: 'tel' } },
  {
    id: 'profileUrl',
    label: 'Profile link',
    max: 2048,
    props: { type: 'text', inputMode: 'url', autoCapitalize: 'none', placeholder: 'https://' },
  },
];

function toInput(contact: Contact): ContactInput {
  return {
    name: contact.name,
    role: contact.role ?? '',
    company: contact.company ?? '',
    email: contact.email ?? '',
    phone: contact.phone ?? '',
    profileUrl: contact.profileUrl ?? '',
    notes: contact.notes ?? '',
  };
}

function ContactForm({
  initial,
  label,
  submitLabel,
  pending,
  onSubmit,
  onCancel,
}: {
  initial: ContactInput;
  label: string;
  submitLabel: string;
  pending: boolean;
  onSubmit: (input: ContactInput) => void;
  onCancel: () => void;
}) {
  const [form, setForm] = useState(initial);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (form.name.trim() && !pending) onSubmit(form);
  };
  return (
    // The server checks every field and explains what is wrong.
    <form
      noValidate
      onSubmit={submit}
      aria-label={label}
      className="space-y-2.5 rounded-[12px] border border-[var(--wp-hairline)] bg-[var(--wp-canvas)] p-3"
    >
      <div className="grid gap-2.5 sm:grid-cols-2">
        {FIELDS.map((field) => (
          <label key={field.id} className="block min-w-0 space-y-1">
            <span className="text-xs text-[var(--wp-muted)]">{field.label}</span>
            <Input
              {...field.props}
              className="min-h-11"
              maxLength={field.max}
              value={form[field.id]}
              onChange={(e) => setForm({ ...form, [field.id]: e.target.value })}
            />
          </label>
        ))}
      </div>
      <label className="block space-y-1">
        <span className="text-xs text-[var(--wp-muted)]">About them</span>
        <Textarea
          rows={2}
          maxLength={5000}
          value={form.notes}
          onChange={(e) => setForm({ ...form, notes: e.target.value })}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant="primary"
          className="min-h-11"
          disabled={!form.name.trim() || pending}
        >
          {pending ? 'Saving…' : submitLabel}
        </Button>
        <Button variant="ghost" className="min-h-11" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

const CONTACT_LINK =
  'tap-control inline-flex min-h-10 min-w-0 max-w-full items-center gap-1.5 rounded-[10px] border border-[var(--wp-hairline)] bg-[var(--wp-surface)] px-3 text-xs font-medium text-[var(--wp-ink)] hover:bg-[var(--wp-raised)]';

type Mode = 'view' | 'edit' | 'remove' | 'delete';

function ContactItem({ jobId, contact }: { jobId: string; contact: Contact }) {
  const mutation = useContactMutation(jobId);
  const [mode, setMode] = useState<Mode>('view');
  const others = contact.jobs.filter((j) => j.id !== jobId);
  const profile = webUrl(contact.profileUrl);
  const choose = (next: Mode) => {
    mutation.reset();
    setMode(next);
  };

  return (
    <li className="space-y-2 rounded-[14px] border border-[var(--wp-hairline)] p-3">
      {mode === 'edit' ? (
        <ContactForm
          label={`Edit ${contact.name}`}
          initial={toInput(contact)}
          submitLabel="Save contact"
          pending={mutation.isPending}
          onCancel={() => choose('view')}
          onSubmit={(input) =>
            mutation.mutate(
              { type: 'edit', id: contact.id, input },
              { onSuccess: () => setMode('view') },
            )
          }
        />
      ) : (
        <>
          <div className="flex items-start gap-3">
            <Monogram company={contact.name} />
            <div className="min-w-0 flex-1">
              <p className="break-words text-sm font-semibold text-[var(--wp-ink)]">
                {contact.name}
              </p>
              <p className="break-words text-xs text-[var(--wp-secondary)]">
                {[contact.role, contact.company].filter(Boolean).join(' · ')}
              </p>
              {others.length > 0 ? (
                <p className="break-words text-xs text-[var(--wp-muted)]">
                  Also on {others.map((j) => `${j.company} (${j.title})`).join(', ')}
                </p>
              ) : null}
            </div>
          </div>
          {contact.notes ? (
            <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-[var(--wp-secondary)]">
              {contact.notes}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {contact.email ? (
              <a className={CONTACT_LINK} href={mailtoHref(contact.email)}>
                <Mail aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{contact.email}</span>
              </a>
            ) : null}
            {contact.phone ? (
              <a className={CONTACT_LINK} href={telHref(contact.phone)}>
                <Phone aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{contact.phone}</span>
              </a>
            ) : null}
            {profile ? (
              <OutsideLink href={profile} label={`Profile of ${contact.name}`}>
                Profile
              </OutsideLink>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {mode === 'view' ? (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  className="min-h-10 !px-2"
                  aria-label={`Edit ${contact.name}`}
                  onClick={() => choose('edit')}
                >
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="min-h-10 !px-2"
                  aria-label={`Remove ${contact.name} from this job`}
                  onClick={() => choose('remove')}
                >
                  Remove from job
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="min-h-10 !px-2"
                  aria-label={`Delete ${contact.name}`}
                  onClick={() => choose('delete')}
                >
                  Delete
                </Button>
              </>
            ) : (
              <>
                <p className="w-full text-xs text-[var(--wp-secondary)]">
                  {mode === 'remove'
                    ? 'The contact is kept; you can add them to a job again.'
                    : others.length > 0
                      ? `This also removes them from ${others.length} other ${others.length === 1 ? 'job' : 'jobs'}. It can’t be undone.`
                      : 'This can’t be undone.'}
                </p>
                <Button
                  size="sm"
                  variant="danger"
                  className="min-h-10"
                  disabled={mutation.isPending}
                  onClick={() =>
                    mutation.mutate({
                      type: mode === 'remove' ? 'detach' : 'delete',
                      id: contact.id,
                    })
                  }
                >
                  {mode === 'remove' ? 'Remove' : 'Delete for good'}
                </Button>
                <Button size="sm" variant="ghost" className="min-h-10" onClick={() => choose('view')}>
                  Keep
                </Button>
              </>
            )}
          </div>
        </>
      )}
      {mutation.isError ? <Notice tone="danger">{errorText(mutation.error)}</Notice> : null}
    </li>
  );
}

function ExistingContacts({ jobId, onDone }: { jobId: string; onDone: () => void }) {
  const [search, setSearch] = useState('');
  const query = useContactSearchQuery(jobId, useDebounced(search.trim()));
  const mutation = useContactMutation(jobId);
  const found = query.data ?? [];

  return (
    <div className="space-y-2 rounded-[12px] border border-[var(--wp-hairline)] bg-[var(--wp-canvas)] p-3">
      <Input
        aria-label="Search saved contacts"
        className="min-h-11"
        placeholder="Search by name, company or email"
        maxLength={200}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {query.isError ? (
        <LoadFailure
          what="saved contacts"
          error={query.error}
          retry={() => void query.refetch()}
        />
      ) : null}
      {query.data && found.length === 0 ? (
        <p className="text-xs text-[var(--wp-muted)]">
          {search.trim() ? 'No saved contact matches.' : 'No other saved contacts yet.'}
        </p>
      ) : null}
      <ul className="max-h-72 space-y-1 overflow-y-auto">
        {found.map((contact) => (
          <li key={contact.id} className="flex items-center gap-2">
            <Monogram company={contact.name} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm text-[var(--wp-ink)]">{contact.name}</p>
              <p className="truncate text-xs text-[var(--wp-muted)]">
                {[contact.role, contact.company, contact.email].filter(Boolean).join(' · ')}
              </p>
            </div>
            <Button
              size="sm"
              className="min-h-10 shrink-0"
              aria-label={`Add ${contact.name} to this job`}
              disabled={mutation.isPending}
              onClick={() =>
                mutation.mutate({ type: 'attach', id: contact.id }, { onSuccess: onDone })
              }
            >
              Add
            </Button>
          </li>
        ))}
      </ul>
      {mutation.isError ? <Notice tone="danger">{errorText(mutation.error)}</Notice> : null}
      <Button variant="ghost" className="min-h-11" onClick={onDone}>
        Close
      </Button>
    </div>
  );
}

export function ContactsCard({ job }: { job: JobDetail }) {
  const query = useJobContactsQuery(job.id);
  const mutation = useContactMutation(job.id);
  const [open, setOpen] = useState<'new' | 'existing' | null>(null);
  const contacts = query.data ?? [];

  return (
    <Section id="activity-contacts" title="Contacts" icon={Users} color="var(--hue-4)">
      {query.isError && !query.data ? (
        <LoadFailure what="contacts" error={query.error} retry={() => void query.refetch()} />
      ) : null}
      {query.data && contacts.length === 0 ? (
        <p className="text-xs text-[var(--wp-muted)]">
          No one yet. Add the recruiter, hiring manager or the person who referred you.
        </p>
      ) : null}
      {contacts.length > 0 ? (
        <ul aria-label="Job contacts" className="space-y-2">
          {contacts.map((contact) => (
            <ContactItem key={contact.id} jobId={job.id} contact={contact} />
          ))}
        </ul>
      ) : null}
      {open === 'new' ? (
        <ContactForm
          label="New contact"
          initial={{
            name: '',
            role: '',
            company: job.company,
            email: '',
            phone: '',
            profileUrl: '',
            notes: '',
          }}
          submitLabel="Add contact"
          pending={mutation.isPending}
          onCancel={() => setOpen(null)}
          onSubmit={(input) =>
            mutation.mutate({ type: 'create', input }, { onSuccess: () => setOpen(null) })
          }
        />
      ) : null}
      {open === 'existing' ? (
        <ExistingContacts jobId={job.id} onDone={() => setOpen(null)} />
      ) : null}
      {open === null ? (
        <div className="flex flex-wrap gap-2">
          <Button
            className="min-h-11"
            onClick={() => {
              mutation.reset();
              setOpen('new');
            }}
          >
            <UserPlus className="h-4 w-4" />
            <span>New contact</span>
          </Button>
          <Button variant="ghost" className="min-h-11" onClick={() => setOpen('existing')}>
            <Link2 className="h-4 w-4" />
            <span>Add a saved contact</span>
          </Button>
        </div>
      ) : null}
      {mutation.isError ? <Notice tone="danger">{errorText(mutation.error)}</Notice> : null}
    </Section>
  );
}
