import { useNavigate } from '@tanstack/react-router';
import { Check } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/lib/cn';
import { EMPTY_DRAFT, type WizardDraft } from './draft';
import { AlertsStep } from './steps/AlertsStep';
import { CalendarStep } from './steps/CalendarStep';
import { DigestStep } from './steps/DigestStep';
import { DoneStep } from './steps/DoneStep';
import { MailStep } from './steps/MailStep';
import { PasskeyStep } from './steps/PasskeyStep';

const STEPS = [
  { id: 'passkey', label: 'Passkey' },
  { id: 'mail', label: 'Mail' },
  { id: 'digest', label: 'Morning email' },
  { id: 'alerts', label: 'Alerts' },
  { id: 'calendar', label: 'Calendar' },
  { id: 'done', label: 'Done' },
] as const;

/** Set once on this device so the app stops offering setup on every visit. */
export const SETUP_DISMISSED_KEY = 'career-os.setup-dismissed';

/**
 * The setup wizard. Phone first: one step per screen with its action bar in the
 * thumb zone. From `md` the same steps sit beside a list of all of them.
 */
export function SetupView() {
  const navigate = useNavigate();
  const [index, setIndex] = useState(0);
  const [draft, setDraft] = useState<WizardDraft>(EMPTY_DRAFT);
  const update = (patch: Partial<WizardDraft>) => setDraft((d) => ({ ...d, ...patch }));

  const next = () => setIndex((i) => Math.min(i + 1, STEPS.length - 1));
  const back = () => setIndex((i) => Math.max(i - 1, 0));
  const home = () => void navigate({ to: '/' });
  const later = () => {
    try {
      window.localStorage.setItem(SETUP_DISMISSED_KEY, '1');
    } catch {
      // Private mode: the offer simply comes back next visit.
    }
    home();
  };

  const step = STEPS[index]!.id;

  return (
    <div
      data-testid="setup-view"
      className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col bg-frame md:grid md:grid-cols-[12rem_minmax(0,1fr)] md:gap-8 md:p-8"
    >
      <nav aria-label="Setup progress" className="px-4 pt-4 md:px-0 md:pt-0">
        {/* Phone: dots. */}
        <ol className="flex items-center gap-2 md:hidden">
          {STEPS.map((s, i) => (
            <li
              key={s.id}
              aria-current={i === index ? 'step' : undefined}
              className={cn('h-2 flex-1 rounded-full', i <= index ? 'bg-accent' : 'bg-hairline')}
            >
              <span className="sr-only">
                Step {i + 1} of {STEPS.length}: {s.label}
              </span>
            </li>
          ))}
        </ol>
        {/* Desktop: the list. */}
        <ol className="hidden space-y-1 md:block">
          {STEPS.map((s, i) => (
            <li
              key={s.id}
              aria-current={i === index ? 'step' : undefined}
              className={cn(
                'flex items-center gap-2 rounded-md px-3 py-2 text-sm',
                i === index ? 'bg-raised font-medium text-primary' : 'text-muted',
              )}
            >
              {i < index ? <Check aria-hidden="true" className="h-4 w-4 text-good" /> : <span className="h-4 w-4" />}
              {s.label}
            </li>
          ))}
        </ol>
      </nav>

      <main className="flex min-h-0 flex-1 flex-col md:rounded-lg md:bg-surface md:p-6">
        {step === 'passkey' ? <PasskeyStep onNext={next} onLater={later} /> : null}
        {step === 'mail' ? (
          <MailStep draft={draft} update={update} onNext={next} onSkip={next} onBack={back} />
        ) : null}
        {step === 'digest' ? (
          <DigestStep draft={draft} update={update} onNext={next} onSkip={next} onBack={back} />
        ) : null}
        {step === 'alerts' ? <AlertsStep onNext={next} onSkip={next} onBack={back} /> : null}
        {step === 'calendar' ? <CalendarStep onNext={next} onSkip={next} onBack={back} /> : null}
        {step === 'done' ? <DoneStep onFinish={home} onBack={back} /> : null}
      </main>
    </div>
  );
}
