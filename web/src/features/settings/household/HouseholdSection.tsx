/**
 * JOB-15: the admin adds and turns off household users. Each person has their
 * own data and Google account; nobody sees anyone else's.
 */
import { ExternalLink, UserPlus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Badge, Button, Input, InsetGroup, Notice, Skeleton, useToast } from '@/components/ui';
import { ConfirmDialog } from '@/features/jobs/ConfirmDialog';
import { errorText } from '@/features/job/activity/api';
import {
  GOOGLE_AUDIENCE_URL,
  TAILSCALE_USERS_URL,
  useAddHouseholdUser,
  useHouseholdQuery,
  useSetHouseholdUserEnabled,
  type HouseholdUser,
} from './api';

const STATUS_LABEL: Record<HouseholdUser['status'], string> = {
  invited: 'Setting up',
  active: 'Active',
  disabled: 'Turned off',
};

function OutsideLink({ href, children }: { href: string; children: string }) {
  return (
    <a
      className="inline-flex items-center gap-1 underline"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
      <ExternalLink className="h-3 w-3" />
    </a>
  );
}

/** The steps the app can't check. Shown for users still setting up. */
function Checklist({ user }: { user: HouseholdUser }) {
  return (
    <ol
      className="list-decimal space-y-1 pl-5 text-xs text-[var(--wp-secondary)]"
      data-testid="household-checklist"
    >
      <li>
        Invite <span className="font-medium">{user.tailscale_login}</span> to your tailnet:{' '}
        <OutsideLink href={TAILSCALE_USERS_URL}>Tailscale users</OutsideLink>
      </li>
      <li>
        Add{' '}
        {user.google_email ? (
          <span className="font-medium">{user.google_email}</span>
        ) : (
          'their Google address'
        )}{' '}
        as a test user: <OutsideLink href={GOOGLE_AUDIENCE_URL}>Google Cloud audience</OutsideLink>
      </li>
      <li>Send them the app link. They finish setup themselves.</li>
    </ol>
  );
}

function UserRow({ user }: { user: HouseholdUser }) {
  const toggle = useSetHouseholdUserEnabled();
  const [confirming, setConfirming] = useState(false);
  const off = user.status === 'disabled';
  return (
    <li className="space-y-2 px-4 py-3" data-testid="household-user">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-medium text-[var(--wp-ink)]">
            {user.display_name}
            {user.role === 'admin' ? (
              <span className="text-[var(--wp-muted)]"> (you, admin)</span>
            ) : null}
          </div>
          <div className="truncate text-xs text-[var(--wp-muted)]">{user.tailscale_login}</div>
        </div>
        <div className="flex items-center gap-2">
          <Badge>{STATUS_LABEL[user.status]}</Badge>
          {user.role === 'admin' ? null : (
            <Button
              size="sm"
              variant={off ? 'secondary' : 'ghost'}
              disabled={toggle.isPending}
              onClick={() =>
                off ? toggle.mutate({ id: user.id, enabled: true }) : setConfirming(true)
              }
            >
              {off ? 'Turn on' : 'Turn off'}
            </Button>
          )}
        </div>
      </div>
      {user.status === 'invited' ? <Checklist user={user} /> : null}
      {toggle.isError ? <Notice tone="danger">{errorText(toggle.error)}</Notice> : null}
      <ConfirmDialog
        open={confirming}
        danger
        title={`Turn off ${user.display_name}?`}
        description="They lose access on their next click. Their data stays, and you can turn them back on."
        confirmLabel="Turn off"
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          toggle.mutate({ id: user.id, enabled: false });
        }}
      />
    </li>
  );
}

function AddUserForm() {
  const add = useAddHouseholdUser();
  const { showToast } = useToast();
  const [login, setLogin] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    add.mutate(
      { tailscale_login: login, display_name: name, google_email: email },
      {
        onSuccess: (user) => {
          setLogin('');
          setName('');
          setEmail('');
          showToast({ tone: 'success', message: `Added ${user.display_name}` });
        },
      },
    );
  };

  return (
    <form onSubmit={submit} className="space-y-2 px-4 py-3" data-testid="household-add">
      <div className="grid gap-2 sm:grid-cols-3">
        <Input
          aria-label="Name"
          placeholder="Name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
        />
        <Input
          aria-label="Tailscale login"
          placeholder="Tailscale login"
          value={login}
          onChange={(e) => setLogin(e.target.value)}
          required
        />
        <Input
          aria-label="Google email"
          type="email"
          placeholder="Google email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </div>
      <Button type="submit" size="sm" disabled={add.isPending}>
        <UserPlus className="h-4 w-4" />
        <span>{add.isPending ? 'Adding…' : 'Add person'}</span>
      </Button>
      {add.isError ? <Notice tone="danger">{errorText(add.error)}</Notice> : null}
    </form>
  );
}

export function HouseholdSection() {
  const query = useHouseholdQuery();
  return (
    <InsetGroup label="Household">
      <div data-testid="household-section">
        <p className="px-4 pt-3 text-xs text-[var(--wp-muted)]">
          Each person gets their own data and connects their own Google account. Adding someone
          takes two steps outside the app first, shown under their name.
        </p>
        {query.isError ? (
          <div className="px-4 py-3">
            <Notice tone="danger">People could not be loaded: {errorText(query.error)}</Notice>
          </div>
        ) : query.data ? (
          <ul className="divide-y divide-[var(--wp-hairline)]">
            {query.data.users.map((u) => (
              <UserRow key={u.id} user={u} />
            ))}
          </ul>
        ) : (
          <div className="px-4 py-3">
            <Skeleton className="h-16 w-full" />
          </div>
        )}
        <div className="border-t border-[var(--wp-hairline)]">
          <AddUserForm />
        </div>
      </div>
    </InsetGroup>
  );
}
