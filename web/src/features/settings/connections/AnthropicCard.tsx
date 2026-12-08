import { useEffect, useState } from 'react';
import { ApiError } from '@/api/core';
import type { AnthropicSettingsBody } from '@/api/types';
import {
  Badge,
  Button,
  Input,
  InsetGroup,
  Notice,
  Select,
  Skeleton,
  useToast,
  type SelectOption,
} from '@/components/ui';
import { useUnlock } from '@/features/setup/unlock';
import {
  canTurnOnAnthropic,
  useAnthropicSettingsQuery,
  useForgetAnthropicMutation,
  useSaveAnthropicMutation,
} from './aiAnthropic';

const PROVIDER_OPTIONS: SelectOption<string>[] = [
  { value: 'local', label: 'Local (default): your own model server' },
  { value: 'anthropic', label: 'Anthropic API (opt-in)' },
];

function describeError(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return err instanceof Error ? err.message : 'The request failed.';
}

/**
 * Anthropic as an opt-in provider (ADR-016). Local stays the default. Choosing
 * Anthropic needs the warning confirmed and a key. The key is write-only: the
 * card only says whether one is set. Nothing falls back between providers.
 */
export function AnthropicCard() {
  const query = useAnthropicSettingsQuery();
  const save = useSaveAnthropicMutation();
  const forget = useForgetAnthropicMutation();
  const { withUnlock } = useUnlock();
  const { showToast } = useToast();
  const data = query.data;

  const [provider, setProvider] = useState<'local' | 'anthropic'>('local');
  const [model, setModel] = useState('');
  const [newKey, setNewKey] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [seeded, setSeeded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'save' | 'forget' | null>(null);

  useEffect(() => {
    if (data && !seeded) {
      setProvider(data.provider);
      setModel(data.model ?? data.allowedModels[0] ?? '');
      setConfirmed(data.confirmedAt !== null);
      setSeeded(true);
    }
  }, [data, seeded]);

  const modelOptions: SelectOption<string>[] = (data?.allowedModels ?? []).map((m) => ({
    value: m,
    label: m,
  }));

  const run = async <T,>(kind: 'save' | 'forget', action: () => Promise<T>) => {
    setError(null);
    setBusy(kind);
    try {
      return await withUnlock(action);
    } catch (err) {
      if ((err as { reason?: string }).reason !== 'cancelled') setError(describeError(err));
      return undefined;
    } finally {
      setBusy(null);
    }
  };

  const doSave = async () => {
    const body: AnthropicSettingsBody =
      provider === 'local'
        ? { provider: 'local' }
        : {
            provider: 'anthropic',
            model,
            confirm: true,
            ...(newKey.trim() ? { apiKey: newKey.trim() } : {}),
          };
    const saved = await run('save', () => save.mutateAsync(body));
    if (saved) {
      setNewKey('');
      setConfirmed(saved.confirmedAt !== null);
      setProvider(saved.provider);
      showToast({
        tone: 'success',
        message:
          saved.provider === 'anthropic' && saved.inUse
            ? 'Saved. AI now uses the Anthropic API.'
            : saved.provider === 'anthropic'
              ? 'Saved, but Anthropic is not in use: the key did not open. Local stays in use.'
              : 'Saved. AI uses your local model server.',
      });
    }
  };

  const doForget = async () => {
    const cleared = await run('forget', () => forget.mutateAsync());
    if (cleared) {
      setNewKey('');
      setConfirmed(false);
      setProvider('local');
      showToast({ tone: 'success', message: 'Anthropic key and choice forgotten. Local is used.' });
    }
  };

  const canOn = data
    ? canTurnOnAnthropic({ confirmed, model, newKey, keySet: data.keySet })
    : false;
  const incomplete = provider === 'anthropic' && !canOn;
  const badge = !data ? null : data.inUse ? (
    <Badge variant="success">Anthropic</Badge>
  ) : (
    <Badge variant="neutral">Local</Badge>
  );

  return (
    <InsetGroup label="AI provider" trailing={badge}>
      <div data-testid="settings-ai-anthropic-card" className="divide-y divide-hairline">
        {query.isError && !data ? (
          <div className="px-4 py-3">
            <Notice tone="danger">Could not load the AI provider settings.</Notice>
          </div>
        ) : !data ? (
          <div className="px-4 py-3">
            <Skeleton className="h-16 w-full" />
          </div>
        ) : (
          <>
            <div className="min-w-0 space-y-1 px-4 py-3">
              <p className="text-sm font-medium text-primary">
                {data.inUse ? 'Using the Anthropic API' : 'Using your local model server'}
              </p>
              <p className="text-xs text-muted">
                {data.keySet ? 'Anthropic key: set.' : 'Anthropic key: not set.'}
                {data.confirmedAt
                  ? ` Confirmed ${new Date(data.confirmedAt).toLocaleString()}.`
                  : ''}
              </p>
            </div>

            <div className="grid gap-3 px-4 py-3 sm:grid-cols-3">
              <div className="space-y-1">
                <span className="text-xs text-secondary">Provider</span>
                <Select
                  value={provider}
                  onValueChange={(v) => setProvider(v as 'local' | 'anthropic')}
                  options={PROVIDER_OPTIONS}
                  ariaLabel="AI provider"
                  disabled={busy !== null}
                />
              </div>
              {provider === 'anthropic' && (
                <>
                  <div className="space-y-1">
                    <span className="text-xs text-secondary">Anthropic model</span>
                    <Select
                      value={model}
                      onValueChange={setModel}
                      options={modelOptions}
                      ariaLabel="Anthropic model"
                      disabled={busy !== null}
                    />
                  </div>
                  <label className="space-y-1">
                    <span className="text-xs text-secondary">API key</span>
                    <Input
                      type="password"
                      autoComplete="off"
                      value={newKey}
                      onChange={(e) => setNewKey(e.target.value)}
                      placeholder={data.keySet ? 'key set: type to replace' : 'sk-ant-…'}
                      className="font-mono-meta"
                      disabled={busy !== null}
                    />
                  </label>
                </>
              )}
            </div>

            {provider === 'anthropic' && (
              <div className="space-y-2 px-4 py-3">
                <p className="text-xs font-medium text-secondary">
                  Turning on Anthropic sends this to Anthropic, billed to the key’s account:
                </p>
                <ul className="list-disc space-y-1 pl-5 text-xs text-muted">
                  {data.sent.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
                <p className="text-xs text-muted">
                  Once sent, the app cannot take it back from Anthropic. Local stays the default
                  and nothing falls back to Anthropic or back to local on its own.
                </p>
                <label className="flex items-start gap-2 text-xs text-secondary">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                    disabled={busy !== null}
                  />
                  <span>I have read this and agree that these are sent to Anthropic.</span>
                </label>
              </div>
            )}

            {error && (
              <div className="space-y-2 px-4 py-3">
                <Notice tone="danger">{error}</Notice>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 px-4 py-3">
              {(data.keySet || data.inUse || data.provider === 'anthropic') && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy !== null}
                  onClick={() => void doForget()}
                >
                  {busy === 'forget' ? 'Forgetting…' : 'Forget key and choice'}
                </Button>
              )}
              <Button
                size="sm"
                disabled={busy !== null || incomplete}
                onClick={() => void doSave()}
              >
                {busy === 'save' ? 'Saving…' : 'Save'}
              </Button>
            </div>
          </>
        )}
      </div>
    </InsetGroup>
  );
}
