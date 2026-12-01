export const JOB_TABS = ['overview', 'fit', 'activity', 'documents'] as const;

export const DESKTOP_JOB_TABS = ['overview', 'activity', 'documents'] as const;

export type JobTab = (typeof JOB_TABS)[number];

export function toJobTab(value: unknown): JobTab {
  return JOB_TABS.includes(value as JobTab) ? (value as JobTab) : 'overview';
}

export function effectiveJobTab(tab: JobTab, isDesktop: boolean): JobTab {
  return tab === 'fit' && isDesktop ? 'overview' : tab;
}
