import { Link } from '@tanstack/react-router';
import { BellRing, Smartphone, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Badge, Button, Input, InsetGroup, Notice, Skeleton, Switch, useToast } from '@/components/ui';
import {
  deviceLabel,
  hasPushSubscription,
  pushDeviceId,
  pushSupport,
  subscribeToPush,
  unsubscribeFromPush,
} from '@/lib/push';
import { useIntegrationsQuery } from '@/features/setup/integrations';
import { EditButton, SourceNote } from './edit/EditButton';
import { groupOf, sourceLabel } from './edit/helpers';
import {
  describeAlertsError,
  useAlertsStatusQuery,
  useRegisterDeviceMutation,
  useRemoveDeviceMutation,
  useSavePreferencesMutation,
  useTestDigestMutation,
  useTestPushMutation,
  type AlertPreferences,
} from './alerts';

function when(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString();
}

const TOGGLES: { key: 'replies' | 'interviews' | 'followups' | 'highFit'; label: string; hint: string }[] = [
  { key: 'replies', label: 'Replies', hint: 'A recruiter wrote and you have not answered' },
  { key: 'interviews', label: 'Interviews', hint: 'An hour before each one' },
  { key: 'followups', label: 'Follow-ups', hint: 'When one comes due' },
  { key: 'highFit', label: 'High-fit matches', hint: 'New jobs at or above the score below' },
];

export function AlertsCard() {
  const statusQuery = useAlertsStatusQuery();
  const register = useRegisterDeviceMutation();
  const remove = useRemoveDeviceMutation();
  const savePrefs = useSavePreferencesMutation();
  const testPush = useTestPushMutation();
  const testDigest = useTestDigestMutation();
  const integrations = useIntegrationsQuery();
  const { showToast } = useToast();
  const data = statusQuery.data;
  const support = pushSupport();

  // Whether this browser holds a subscription, checked once it can matter.
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void hasPushSubscription().then((has) => live && setSubscribed(has && pushDeviceId.get() !== null));
    return () => {
      live = false;
    };
  }, []);

  const enable = async () => {
    if (!data?.vapidPublicKey) return;
    setBusy(true);
    setError(null);
    try {
      // First thing in the click: iOS only shows the permission sheet for a gesture.
      const sub = await subscribeToPush(data.vapidPublicKey);
      const { id } = await register.mutateAsync({ ...sub, deviceLabel: deviceLabel() });
      pushDeviceId.set(id);
      setSubscribed(true);
      showToast({ tone: 'success', message: 'Push alerts are on for this device' });
    } catch (err) {
      setError(describeAlertsError(err));
    } finally {
      setBusy(false);
    }
  };

  const disable = async () => {
    setBusy(true);
    setError(null);
    try {
      const id = pushDeviceId.get();
      if (id) await remove.mutateAsync(id).catch(() => undefined);
      await unsubscribeFromPush();
      pushDeviceId.clear();
      setSubscribed(false);
      showToast({ message: 'Push alerts are off for this device' });
    } catch (err) {
      setError(describeAlertsError(err));
    } finally {
      setBusy(false);
    }
  };

  const removeDevice = (id: string) =>
    remove.mutate(id, {
      onSuccess: () => {
        if (pushDeviceId.get() === id) {
          pushDeviceId.clear();
          setSubscribed(false);
          void unsubscribeFromPush();
        }
      },
      onError: (err) => showToast({ tone: 'danger', message: describeAlertsError(err) }),
    });

  const updatePrefs = (next: AlertPreferences) =>
    savePrefs.mutate(next, {
      onError: (err) => showToast({ tone: 'danger', message: describeAlertsError(err) }),
    });

  const badge = !data ? null : !data.vapidConfigured ? (
    <Badge variant="warning">Not configured</Badge>
  ) : data.subscriptionCount > 0 ? (
    <Badge variant="success">
      {data.subscriptionCount} {data.subscriptionCount === 1 ? 'device' : 'devices'}
    </Badge>
  ) : (
    <Badge variant="neutral">No devices</Badge>
  );

  const prefs = data?.preferences;

  return (
    <InsetGroup label="Alerts" trailing={badge}>
      <div data-testid="settings-alerts-card" className="divide-y divide-hairline">
        {statusQuery.isError ? (
          <div className="px-4 py-3">
            <Notice tone="danger">
              Could not load alert settings: {describeAlertsError(statusQuery.error)}
            </Notice>
          </div>
        ) : statusQuery.isLoading || !data || !prefs ? (
          <div className="px-4 py-3">
            <Skeleton className="h-24 w-full" />
          </div>
        ) : (
          <>
            <div className="space-y-3 px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-medium text-primary">Push alerts on this device</p>
                  <p className="text-xs text-muted">
                    Notifications carry company, role and what to do, never message text.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <EditButton target="alerts" configured={data.vapidConfigured} />
                  {support === 'supported' && data.vapidConfigured && subscribed ? (
                    <Button size="sm" variant="secondary" disabled={busy} onClick={() => void disable()}>
                      Turn off
                    </Button>
                  ) : null}
                  {support === 'supported' && data.vapidConfigured && !subscribed ? (
                    <Button size="sm" variant="secondary" disabled={busy} onClick={() => void enable()}>
                      <BellRing aria-hidden="true" className="h-4 w-4" />
                      <span>Enable push alerts</span>
                    </Button>
                  ) : null}
                  {support === 'supported' && data.vapidConfigured ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={data.subscriptionCount === 0 || testPush.isPending}
                      onClick={() =>
                        testPush.mutate(undefined, {
                          onSuccess: (r) =>
                            showToast({
                              tone: r.delivered > 0 ? 'success' : 'warning',
                              message: `Test push: ${r.delivered} sent${r.pruned ? `, ${r.pruned} removed` : ''}${r.failed ? `, ${r.failed} failed` : ''}`,
                            }),
                          onError: (err) =>
                            showToast({ tone: 'danger', message: describeAlertsError(err) }),
                        })
                      }
                    >
                      Send test push
                    </Button>
                  ) : null}
                </div>
              </div>
              <SourceNote label={sourceLabel(groupOf(integrations.data, 'push'))} />
              {!data.vapidConfigured ? (
                <Notice tone="warning">
                  Alerts need keys first. Make them in{' '}
                  <Link to="/setup" className="font-medium text-accent-strong underline-offset-2 hover:underline">
                    setup
                  </Link>
                  .
                </Notice>
              ) : support === 'needs-install' ? (
                <Notice tone="warning">
                  On iPhone, push works from the Home Screen: tap Share, then Add to Home Screen, and
                  open Career OS from there.
                </Notice>
              ) : support === 'unsupported' ? (
                <Notice tone="warning">This browser does not support push notifications.</Notice>
              ) : null}
              {error ? <Notice tone="danger">{error}</Notice> : null}
              {data.problems.length > 0 ? (
                <Notice tone="warning">{data.problems.join(' · ')}</Notice>
              ) : null}
            </div>

            {data.subscriptions.length > 0 ? (
              <ul className="divide-y divide-hairline" aria-label="Registered devices">
                {data.subscriptions.map((device) => (
                  <li key={device.id} className="flex items-center justify-between gap-3 px-4 py-row">
                    <div className="flex min-w-0 items-center gap-3">
                      <Smartphone aria-hidden="true" className="h-4 w-4 shrink-0 text-muted" />
                      <div className="min-w-0">
                        <p className="truncate text-sm text-primary">{device.deviceLabel ?? 'Device'}</p>
                        <p className="text-xs text-muted">
                          Added {when(device.createdAt)}
                          {device.lastUsedAt ? ` · last push ${when(device.lastUsedAt)}` : ''}
                        </p>
                      </div>
                    </div>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={`Remove ${device.deviceLabel ?? 'device'}`}
                      disabled={remove.isPending}
                      onClick={() => removeDevice(device.id)}
                    >
                      <Trash2 aria-hidden="true" className="h-4 w-4" />
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}

            <div className="divide-y divide-hairline">
              {TOGGLES.map(({ key, label, hint }) => (
                <div key={key} className="flex items-center justify-between gap-3 px-4 py-row">
                  <div className="min-w-0">
                    <p className="text-sm text-primary">{label}</p>
                    <p className="text-xs text-muted">{hint}</p>
                  </div>
                  <Switch
                    ariaLabel={label}
                    checked={prefs[key]}
                    disabled={savePrefs.isPending}
                    onCheckedChange={(next) => updatePrefs({ ...prefs, [key]: next })}
                  />
                </div>
              ))}
              <div className="flex items-center justify-between gap-3 px-4 py-row">
                <label htmlFor="alerts-min-score" className="text-sm text-primary">
                  Minimum match score
                </label>
                <Input
                  id="alerts-min-score"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={100}
                  className="w-24"
                  defaultValue={prefs.highFitMinScore}
                  onBlur={(e) => {
                    const value = Math.min(100, Math.max(0, Math.round(Number(e.target.value))));
                    if (Number.isFinite(value) && value !== prefs.highFitMinScore) {
                      updatePrefs({ ...prefs, highFitMinScore: value });
                    }
                  }}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0 space-y-1">
                <p className="text-sm font-medium text-primary">Morning digest by email</p>
                <p className="text-xs text-muted">
                  {data.smtpDigestEnabled
                    ? 'Sent once a day, to you only.'
                    : data.smtpConfigured
                      ? 'Set up, but off. Tap Edit to send it daily.'
                      : 'Not set up yet. Tap Set up to choose when it arrives.'}
                </p>
                <SourceNote label={sourceLabel(groupOf(integrations.data, 'smtp'))} />
              </div>
              <div className="flex flex-wrap gap-2">
                <EditButton target="digest" configured={data.smtpConfigured} />
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!data.smtpConfigured || testDigest.isPending}
                  onClick={() =>
                    testDigest.mutate(undefined, {
                      onSuccess: (r) =>
                        showToast({
                          tone: 'success',
                          message: `Digest sent to you · ${r.items} ${r.items === 1 ? 'item' : 'items'}`,
                        }),
                      onError: (err) =>
                        showToast({ tone: 'danger', message: describeAlertsError(err) }),
                    })
                  }
                >
                  Send test digest
                </Button>
              </div>
            </div>
          </>
        )}
      </div>
    </InsetGroup>
  );
}
