import {
  ArrowRightCircle,
  BellRing,
  BookOpen,
  Bookmark,
  CalendarCheck,
  Check,
  Mail,
  MailOpen,
  MessagesSquare,
  Phone,
  Sparkles,
  StickyNote,
  type LucideIcon,
} from 'lucide-react';
import { stageFromApi } from '@/api/jobs';
import { stageStyle } from '@/lib/stages';
import type { ActivityKind, ReminderKind, TimelineItem } from './api';

export interface KindStyle {
  label: string;
  /** A color token from index.css. */
  color: string;
  icon: LucideIcon;
}

export const ACTIVITY_STYLES: Record<ActivityKind, KindStyle> = {
  note: { label: 'Note', color: 'var(--hue-2)', icon: StickyNote },
  call: { label: 'Call', color: 'var(--hue-4)', icon: Phone },
  email: { label: 'Email', color: 'var(--hue-5)', icon: Mail },
  interview: { label: 'Interview', color: 'var(--stage-interview)', icon: MessagesSquare },
  other: { label: 'Other', color: 'var(--hue-7)', icon: Sparkles },
};

export const REMINDER_STYLES: Record<ReminderKind, KindStyle> = {
  followup: { label: 'Follow-up', color: 'var(--hue-1)', icon: BellRing },
  prep: { label: 'Prep', color: 'var(--hue-3)', icon: BookOpen },
  interview: { label: 'Interview', color: 'var(--stage-interview)', icon: CalendarCheck },
};

const TRIAGE_TITLES: Record<string, string> = {
  shortlisted: 'Saved in triage',
  skipped: 'Skipped in triage',
  blacklisted: 'Blocked in triage',
  pending_triage: 'Sent back to triage',
  pending_scoring: 'Sent back to triage',
};

const UNKNOWN: KindStyle = { label: 'Update', color: 'var(--text-muted)', icon: Sparkles };

/** How one timeline line looks and reads. */
export function describeItem(item: TimelineItem): KindStyle & { title: string } {
  switch (item.source) {
    case 'activity': {
      const style = ACTIVITY_STYLES[item.kind as ActivityKind] ?? UNKNOWN;
      return { ...style, title: item.title };
    }
    case 'calendar': {
      const style = REMINDER_STYLES[item.kind as ReminderKind] ?? UNKNOWN;
      return { ...style, label: `Calendar · ${style.label}`, title: item.title };
    }
    case 'gmail':
      return { label: 'Gmail', color: 'var(--hue-5)', icon: MailOpen, title: item.title };
    case 'event': {
      const to = item.toValue ?? '';
      if (item.kind === 'stage') {
        const stage = stageStyle(stageFromApi(to));
        return {
          label: 'Stage',
          color: stage.color,
          icon: ArrowRightCircle,
          title: item.fromValue ? `Moved to ${stage.label}` : `Added to pipeline as ${stage.label}`,
        };
      }
      if (item.kind === 'followup') {
        return { label: 'Follow-up', color: 'var(--status-good)', icon: Check, title: 'Follow-up done' };
      }
      return {
        label: 'Triage',
        color: 'var(--accent)',
        icon: Bookmark,
        title: TRIAGE_TITLES[to] ?? `Triage: ${to.replaceAll('_', ' ')}`,
      };
    }
    default:
      return { ...UNKNOWN, title: item.title };
  }
}
