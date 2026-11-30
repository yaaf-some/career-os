import type { JobDetail } from '@/api/types';
import { tint } from '@/lib/stages';
import { ContactsCard } from './ContactsCard';
import { EmailDraftCard } from './EmailDraftCard';
import { NextStepCard } from './NextStepCard';
import { ReminderCard } from './ReminderCard';
import { ThreadsCard } from './ThreadsCard';
import { TimelineCard } from './TimelineCard';

/** The tab is long on a phone, so each part is one tap away. */
const JUMPS = [
  { id: 'activity-timeline', label: 'Timeline', color: 'var(--hue-6)' },
  { id: 'activity-contacts', label: 'Contacts', color: 'var(--hue-4)' },
  { id: 'activity-email', label: 'Email', color: 'var(--hue-5)' },
  { id: 'activity-draft', label: 'Draft', color: 'var(--hue-7)' },
  { id: 'activity-calendar', label: 'Reminder', color: 'var(--hue-3)' },
];

export function ActivityTab({ job }: { job: JobDetail }) {
  return (
    <div className="space-y-4">
      <nav aria-label="Activity sections" className="flex flex-wrap gap-1">
        {JUMPS.map((jump) => (
          <button
            key={jump.id}
            type="button"
            className="tap-control min-h-control-sm rounded-full px-3 text-xs font-semibold"
            style={{ color: jump.color, backgroundColor: tint(jump.color, 14) }}
            onClick={() =>
              document.getElementById(jump.id)?.scrollIntoView({ behavior: 'smooth' })
            }
          >
            {jump.label}
          </button>
        ))}
      </nav>
      <NextStepCard job={job} />
      <TimelineCard job={job} />
      <ContactsCard job={job} />
      <ThreadsCard job={job} />
      <EmailDraftCard job={job} />
      <ReminderCard job={job} />
    </div>
  );
}
