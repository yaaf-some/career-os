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
  icon: LucideIcon;
}

export const ACTIVITY_STYLES: Record<ActivityKind, KindStyle> = {
  note: { label: 'Note', icon: StickyNote },
  call: { label: 'Call', icon: Phone },
  email: { label: 'Email', icon: Mail },
  interview: { label: 'Interview', icon: MessagesSquare },
  other: { label: 'Other', icon: Sparkles },
};

export const REMINDER_STYLES: Record<ReminderKind, KindStyle> = {
  followup: { label: 'Follow-up', icon: BellRing },
  prep: { label: 'Prep', icon: BookOpen },
  interview: { label: 'Interview', icon: CalendarCheck },
};

const TRIAGE_TITLES: Record<string, string> = {
  shortlisted: 'Saved in triage',
  skipped: 'Skipped in triage',
  blacklisted: 'Blocked in triage',
  pending_triage: 'Sent back to triage',
  pending_scoring: 'Sent back to triage',
};

const UNKNOWN: KindStyle = { label: 'Update', icon: Sparkles };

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
      return { label: 'Gmail', icon: MailOpen, title: item.title };
    case 'event': {
      const to = item.toValue ?? '';
      if (item.kind === 'stage') {
        const stage = stageStyle(stageFromApi(to));
        return {
          label: 'Stage',
          icon: ArrowRightCircle,
          title: item.fromValue ? `Moved to ${stage.label}` : `Added to pipeline as ${stage.label}`,
        };
      }
      if (item.kind === 'followup') {
        return { label: 'Follow-up', icon: Check, title: 'Follow-up done' };
      }
      return {
        label: 'Triage',
        icon: Bookmark,
        title: TRIAGE_TITLES[to] ?? `Triage: ${to.replaceAll('_', ' ')}`,
      };
    }
    default:
      return { ...UNKNOWN, title: item.title };
  }
}
