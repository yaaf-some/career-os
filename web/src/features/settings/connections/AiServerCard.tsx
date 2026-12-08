import { useEffect, useState } from 'react';
import { ApiError } from '@/api/core';
import type { AiSettingsBody, AiSettingsResponse, ConnectionReport } from '@/api/types';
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
import { serverKindName } from '@/lib/ai';
import {
  useAiSettingsQuery,
  useClearAiSettingsMutation,
  useSaveAiSettingsMutation,
  useTestAiSettingsMutation,
} from './aiServer';

const PROVIDER_OPTIONS: SelectOption<string>[] = [
  { value: 'llamacpp', label: 'llama.cpp (OpenAI-compatible)' },
  { value: 'ollama', label: 'Ollama' },
];

function describeError(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return err instanceof Error ? err.message : 'The AI server request failed.';
}

/**
 * The local model server: provider, address and model. Saving applies with no
 * restart. Test and Save run behind the passkey unlock, like the other connections.
 */
export function AiServerCard() {
  const query = useAiSettingsQuery();
  const save = useSaveAiSettingsMutation();
  const clear = useClearAiSettingsMutation();
  const test = useTestAiSettingsMutation();
  const { withUnlock } = useUnlock();
  const { showToast } = useToast();
  const data = query.data;

  const [provider, setProvider] = useState('llamacpp');
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [seeded, setSeeded] = useState(false);
  const [report, setReport] = useState<ConnectionReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'test' | 'save' | 'clear' | null>(null);

  const fill = (next: AiSettingsResponse) => {
    setProvider(next.provider);
    setBaseUrl(next.baseUrl ?? '');
    setModel(next.model);
  };

  // Start the form from what is in use now, once. After that the owner's edits stay.
  useEffect(() => {
    if (data && !seeded) {
      fill(data);
      setSeeded(true);
    }
  }, [data, seeded]);

  const body = (): AiSettingsBody => ({
    provider,
    baseUrl: baseUrl.trim(),
    model: model.trim(),
  });

  const run = async <T,>(kind: 'test' | 'save' | 'clear', action: () => Promise<T>) => {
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

  const doTest = async () => {
    setReport(null);
    const result = await run('test', () => test.mutateAsync(body()));
    if (result) setReport(result);
  };

  const doSave = async () => {
    const saved = await run('save', () => save.mutateAsync(body()));
    if (saved) {
      setReport(null);
      fill(saved);
      showToast({
        tone: 'success',
        message: `Saved. AI now uses the ${serverKindName(saved.provider)} at ${saved.baseUrl}.`,
      });
    }
  };

  const doClear = async () => {
    const cleared = await run('clear', () => clear.mutateAsync());
    if (cleared) {
      setReport(null);
      fill(cleared);
      showToast({ tone: 'success', message: 'Saved server forgotten. The .env values apply again.' });
    }
  };

  const incomplete = !provider || !baseUrl.trim() || !model.trim();
  const badge = !data ? null : data.configured ? (
    <Badge variant="success">Set</Badge>
  ) : (
    <Badge variant="warning">Off</Badge>
  );

  return (
    <InsetGroup label="Local AI server" trailing={badge}>
      <div data-testid="settings-ai-server-card" className="divide-y divide-hairline">
        {query.isError && !data ? (
          <div className="px-4 py-3">
            <Notice tone="danger">Could not load the AI server settings.</Notice>
          </div>
        ) : !data ? (
          <div className="px-4 py-3">
            <Skeleton className="h-16 w-full" />
          </div>
        ) : (
          <>
            <div className="min-w-0 space-y-1 px-4 py-3">
              <p className="text-sm font-medium text-primary">
                {data.configured ? `Using the ${serverKindName(data.provider)}` : 'AI is off'}
              </p>
              <p className="font-mono-meta break-all text-xs text-muted">
                {data.baseUrl ?? 'No server address set'} · {data.model}
              </p>
              <p className="text-xs text-muted">
                {data.source === 'saved'
                  ? 'Saved in the app.'
                  : 'From .env. Saving here overrides it, with no restart.'}
              </p>
            </div>

            <div className="grid gap-3 px-4 py-3 sm:grid-cols-3">
              <div className="space-y-1">
                <span className="text-xs text-secondary">Provider</span>
                <Select
                  value={provider}
                  onValueChange={setProvider}
                  options={PROVIDER_OPTIONS}
                  ariaLabel="Provider"
                  disabled={busy !== null}
                />
              </div>
              <label className="space-y-1 sm:col-span-1">
                <span className="text-xs text-secondary">Server address</span>
                <Input
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="http://host.docker.internal:8098"
                  className="font-mono-meta"
                  disabled={busy !== null}
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs text-secondary">Model name</span>
                <Input
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="the name the server lists"
                  className="font-mono-meta"
                  disabled={busy !== null}
                />
              </label>
            </div>

            <div className="space-y-2 px-4 py-3">
              <p className="text-xs text-muted">
                Prompts and job text go to the address you save, so point it at a server you run.
                Cloud model names are refused.
              </p>
              {report && (
                <Notice tone={report.reachable && report.modelListed ? 'success' : 'warning'}>
                  {report.message}
                  {report.models.length > 0 && (
                    <span className="block font-mono-meta">Models: {report.models.join(', ')}</span>
                  )}
                </Notice>
              )}
              {error && <Notice tone="danger">{error}</Notice>}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 px-4 py-3">
              {data.source === 'saved' && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy !== null}
                  onClick={() => void doClear()}
                >
                  {busy === 'clear' ? 'Forgetting…' : 'Forget saved server'}
                </Button>
              )}
              <Button
                size="sm"
                variant="secondary"
                disabled={busy !== null || incomplete}
                onClick={() => void doTest()}
              >
                {busy === 'test' ? 'Testing…' : 'Test connection'}
              </Button>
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
