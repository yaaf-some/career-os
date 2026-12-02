import type { GroupName, GroupView, SettingView } from '@/features/setup/integrations';

export function groupOf(groups: GroupView[] | undefined, name: GroupName): GroupView | undefined {
  return groups?.find((g) => g.name === name);
}

/** A plain setting's current value (the app's, else `.env`'s), or an empty string. */
export function valueOf(group: GroupView | undefined, key: string): string {
  return group?.settings.find((s) => s.key === key)?.value ?? '';
}

export function settingIn(group: GroupView | undefined, key: string): SettingView | null {
  return group?.settings.find((s) => s.key === key) ?? null;
}

/**
 * The plain settings to save for a group. A save replaces everything the app
 * holds for the group, so what the app already has is carried along and the
 * edited fields go on top. Values that only come from `.env` are not copied.
 */
export function plainBody(
  group: GroupView | undefined,
  edited: Record<string, string>,
): Record<string, string> {
  const carried: Record<string, string> = {};
  for (const s of group?.settings ?? []) {
    if (!s.secret && s.source === 'app' && s.value) carried[s.key] = s.value;
  }
  return { ...carried, ...edited };
}

/** Where a connection's values come from, in words. */
export function sourceLabel(group: GroupView | undefined): string | null {
  if (!group) return null;
  if (group.savedInApp) return 'Set in the app';
  return group.configured ? 'From .env (server file)' : null;
}

/** The line under a secret field: it is never shown, so say only whether it is there. */
export function secretHint(setting: SettingView | null): string {
  if (!setting?.set) return 'Not set yet.';
  return setting.source === 'env'
    ? 'Set in the server file (.env). Leave empty to keep it, or type one to save it in the app.'
    : 'Saved. Leave empty to keep it.';
}
