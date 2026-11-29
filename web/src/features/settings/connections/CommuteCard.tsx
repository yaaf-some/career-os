import { useState } from 'react';
import { describeAiError } from '@/api/client';
import { useCommutePreviewMutation, useUpdateSettingsMutation } from '@/api/queries';
import type { SettingsState } from '@/api/types';
import { CommuteBadgeDisplay } from '@/components/CommuteBadge';
import { Badge, Button, Input, Notice, PaperSheet, SegmentedControl, useToast } from '@/components/ui';
import { useCommuteStatusQuery, useRefreshCommute } from './api';

type TravelMode = 'drive' | 'transit';

export function CommuteCard({ settings }: { settings: SettingsState }) {
  const status = useCommuteStatusQuery().data;
  const refreshCommute = useRefreshCommute();
  const save = useUpdateSettingsMutation();
  const preview = useCommutePreviewMutation();
  const { showToast } = useToast();
  // Null until edited, so the saved values show as soon as they load.
  const [homeDraft, setHomeDraft] = useState<string | null>(null);
  const [modeDraft, setModeDraft] = useState<TravelMode | null>(null);
  const [destination, setDestination] = useState('');

  // The status is re-read before the drafts reset, so it comes first.
  const savedHome = status?.home_location_area || settings.homeLocationArea;
  const savedMode = status?.travel_mode ?? settings.defaultTravelMode;
  const home = homeDraft ?? savedHome;
  const mode = modeDraft ?? savedMode;
  const homeChanged = home.trim() !== savedHome;
  // The server rejects an empty home area, so clearing it cannot be saved.
  const clearedHome = homeChanged && !home.trim();
  const dirty = (homeChanged || mode !== savedMode) && !clearedHome;

  const handleSave = () =>
    save.mutate(
      {
        ...(homeChanged ? { homeLocationArea: home.trim() } : {}),
        defaultTravelMode: mode,
      },
      {
        onSuccess: async () => {
          await refreshCommute();
          setHomeDraft(null);
          setModeDraft(null);
          showToast({ tone: 'success', message: 'Commute settings saved' });
        },
      },
    );

  return (
    <section className="space-y-2" data-testid="la-commute-card">
      <div className="flex items-center justify-between px-1 text-xs font-medium text-[var(--wp-muted)]">
        <span>Commute &amp; Maps</span>
        {status ? (
          <Badge variant={status.maps_configured ? 'success' : 'neutral'}>
            {status.maps_configured ? 'Maps connected' : 'Maps not configured'}
          </Badge>
        ) : null}
      </div>
      <PaperSheet className="space-y-3 p-4">
        {status && !status.maps_configured ? (
          <p className="text-xs text-[var(--wp-muted)]">
            Set GOOGLE_MAPS_API_KEY in .env on the server to get distances and travel times.
          </p>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-xs">
            <span className="font-medium text-[var(--wp-secondary)]">Home area</span>
            <Input
              type="text"
              value={home}
              maxLength={120}
              onChange={(e) => setHomeDraft(e.target.value)}
              placeholder="Neighborhood or city"
            />
          </label>

          <div className="space-y-1 text-xs">
            <span className="block font-medium text-[var(--wp-secondary)]">Travel mode</span>
            <SegmentedControl
              ariaLabel="Default travel mode"
              fullWidth
              value={mode}
              onValueChange={setModeDraft}
              options={[
                { value: 'drive', label: 'Drive' },
                { value: 'transit', label: 'Transit' },
              ]}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={!dirty || save.isPending} onClick={handleSave}>
            {save.isPending ? 'Saving…' : 'Save commute settings'}
          </Button>
          <span className="text-xs text-[var(--wp-muted)]">
            {clearedHome ? 'Home area cannot be empty.' : dirty ? 'Not saved yet.' : null}
          </span>
        </div>
        {save.isError ? (
          <Notice tone="danger">
            Commute settings were not saved: {describeAiError(save.error)}
          </Notice>
        ) : null}

        <form
          className="space-y-1 border-t border-[var(--wp-hairline)] pt-3 text-xs"
          onSubmit={(e) => {
            e.preventDefault();
            if (!destination.trim() || preview.isPending) return;
            preview.mutate({
              originArea: home.trim() || undefined,
              destination: destination.trim(),
              travelMode: mode,
            });
          }}
        >
          <label htmlFor="commute-destination" className="font-medium text-[var(--wp-secondary)]">
            Try a destination (saves nothing)
          </label>
          <div className="flex gap-2">
            <Input
              id="commute-destination"
              type="text"
              value={destination}
              onChange={(e) => setDestination(e.target.value)}
              placeholder="Address, place or city"
            />
            <Button
              type="submit"
              variant="secondary"
              disabled={preview.isPending || !destination.trim()}
            >
              {preview.isPending ? '…' : 'Preview'}
            </Button>
          </div>
        </form>

        {preview.isError ? (
          <Notice tone="danger">Commute preview failed: {describeAiError(preview.error)}</Notice>
        ) : null}
        {preview.data ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] bg-[var(--wp-raised)]/60 p-3 text-xs">
            <CommuteBadgeDisplay commute={preview.data} />
            {preview.data.resolvedAddress ? (
              <span className="text-[var(--wp-muted)]">
                Resolved: {preview.data.resolvedAddress}
              </span>
            ) : null}
          </div>
        ) : null}
      </PaperSheet>
    </section>
  );
}
