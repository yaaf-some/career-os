/** Phone-friendly form controls shared by the targeting and skills editors. */
import { ChevronDown, Plus, X } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { Button, Input, Switch } from '@/components/ui';

export function Group({
  title,
  hint,
  summary,
  color,
  defaultOpen = false,
  children,
}: {
  title: string;
  hint?: string;
  summary?: string;
  color: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <div className="border-t border-[var(--wp-hairline)]">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className="tap-control flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left hover:bg-[var(--wp-raised)]/45"
      >
        <span
          aria-hidden="true"
          className="h-8 w-1.5 shrink-0 rounded-full"
          style={{ background: color }}
        />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-[var(--wp-ink)]">{title}</span>
          {summary ? (
            <span className="block truncate text-xs text-[var(--wp-muted)]">{summary}</span>
          ) : null}
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[var(--wp-muted)] transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {/* Hidden, not removed, so half-typed entries survive closing the group. */}
      <div id={id} hidden={!open}>
        <div className="space-y-5 px-4 pb-5 pt-1">
          {hint ? <p className="text-xs text-[var(--wp-secondary)]">{hint}</p> : null}
          {children}
        </div>
      </div>
    </div>
  );
}

/** What applies while a field is empty. */
function DefaultNote({ label, items }: { label: string; items?: readonly string[] }) {
  return (
    <div className="rounded-[10px] border border-dashed border-[var(--wp-hairline)] px-3 py-2 text-xs text-[var(--wp-muted)]">
      <span className="font-medium text-[var(--wp-secondary)]">Empty: </span>
      {label}
      {items ? (
        <ul className="mt-1.5 flex flex-wrap gap-1" aria-label="Built-in defaults">
          {items.map((item) => (
            <li key={item} className="rounded-full bg-[var(--wp-raised)] px-2 py-0.5">
              {item}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function ChipsInput({
  label,
  values,
  onChange,
  placeholder = 'Type and press Enter',
  hint,
  emptyNote,
  defaults,
  color = 'var(--wp-accent)',
  replacesDefaults = false,
}: {
  label: string;
  values: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  hint?: string;
  /** Shown while the list is empty. */
  emptyNote?: string;
  defaults?: readonly string[];
  color?: string;
  replacesDefaults?: boolean;
}) {
  const [text, setText] = useState('');
  const id = useId();

  const add = () => {
    const next = text.trim().replace(/\s+/g, ' ');
    setText('');
    if (next && !values.some((v) => v.toLowerCase() === next.toLowerCase())) {
      onChange([...values, next]);
    }
  };

  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-xs font-medium text-[var(--wp-ink)]">
        {label}
      </label>
      {hint ? <p className="text-xs text-[var(--wp-muted)]">{hint}</p> : null}
      {values.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5">
          {values.map((value) => (
            <li
              key={value}
              className="flex max-w-full items-center gap-1 rounded-full border py-0.5 pl-3 pr-0.5 text-xs text-[var(--wp-ink)]"
              style={{
                borderColor: color,
                background: `color-mix(in srgb, ${color} 12%, transparent)`,
              }}
            >
              <span className="min-w-0 break-words py-1">{value}</span>
              <button
                type="button"
                aria-label={`Remove ${value} from ${label}`}
                onClick={() => onChange(values.filter((v) => v !== value))}
                className="tap-control grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--wp-secondary)] hover:bg-[var(--wp-raised)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex gap-2">
        <Input
          id={id}
          value={text}
          placeholder={placeholder}
          enterKeyHint="done"
          onChange={(e) => setText(e.target.value)}
          // Leaving the field keeps what was typed, so Save never loses it.
          onBlur={add}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              add();
            }
          }}
        />
        <Button size="md" onClick={add} disabled={!text.trim()} aria-label={`Add to ${label}`}>
          <Plus className="h-4 w-4" />
        </Button>
      </div>
      {values.length === 0 && emptyNote ? (
        <DefaultNote label={emptyNote} items={defaults} />
      ) : null}
      {values.length > 0 && replacesDefaults ? (
        <p className="text-xs text-[var(--wp-warn)]">
          Your list replaces all the built-in ones. Remove every entry to bring them back.
        </p>
      ) : null}
    </div>
  );
}

export function TextField({
  label,
  value,
  onChange,
  placeholder,
  hint,
}: {
  label: string;
  value: string | null;
  onChange: (next: string | null) => void;
  placeholder?: string;
  hint?: string;
}) {
  const id = useId();
  return (
    <div className="min-w-0 space-y-1.5">
      <label htmlFor={id} className="block text-xs font-medium text-[var(--wp-ink)]">
        {label}
      </label>
      <Input
        id={id}
        value={value ?? ''}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
      />
      {hint ? <p className="text-xs text-[var(--wp-muted)]">{hint}</p> : null}
    </div>
  );
}

export function NumberField({
  label,
  value,
  onChange,
  placeholder,
  hint,
  decimal = false,
}: {
  label: string;
  value: number | null;
  onChange: (next: number | null) => void;
  placeholder?: string;
  hint?: string;
  decimal?: boolean;
}) {
  const id = useId();
  const [text, setText] = useState(value === null ? '' : String(value));
  const [seen, setSeen] = useState(value);
  // Follow changes made elsewhere (discard, restore) without fighting typing.
  if (value !== seen) {
    setSeen(value);
    if ((text === '' ? null : Number(text)) !== value) {
      setText(value === null ? '' : String(value));
    }
  }
  return (
    <div className="min-w-0 space-y-1.5">
      <label htmlFor={id} className="block text-xs font-medium text-[var(--wp-ink)]">
        {label}
      </label>
      <Input
        id={id}
        inputMode={decimal ? 'decimal' : 'numeric'}
        value={text}
        placeholder={placeholder}
        onChange={(e) => {
          const raw = e.target.value;
          if (!(decimal ? /^\d*\.?\d*$/ : /^\d*$/).test(raw)) return;
          setText(raw);
          const parsed = raw === '' || raw === '.' ? null : Number(raw);
          setSeen(parsed);
          onChange(parsed);
        }}
      />
      {hint ? <p className="text-xs text-[var(--wp-muted)]">{hint}</p> : null}
    </div>
  );
}

export function ToggleField({
  label,
  checked,
  onChange,
  hint,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  hint?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <div className="text-xs font-medium text-[var(--wp-ink)]">{label}</div>
        {hint ? <p className="text-xs text-[var(--wp-muted)]">{hint}</p> : null}
      </div>
      <Switch checked={checked} onCheckedChange={onChange} ariaLabel={label} />
    </div>
  );
}
