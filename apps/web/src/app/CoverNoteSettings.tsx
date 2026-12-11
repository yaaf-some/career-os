import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type Ref, useEffect, useId, useRef, useState } from 'react';
import {
  api,
  type Fact,
  type TailorSettings,
  type Template,
  type TemplateFamily,
  useFacts,
  useSettings,
  useTemplates,
} from '@/api/api';
import {
  FAMILIES,
  FAMILY_LABEL,
  MAX_BASELINE,
  MAX_BULLETS,
  MAX_PHRASE_LENGTH,
  MAX_PHRASES,
  MIN_BULLETS,
  moveItem,
  parseMaxBullets,
  parsePhrases,
  phrasesProblem,
  SLOT_LINE,
} from './coverSettings';
import { KIND_HEADING } from './facts';
import { settingsSaveLine, templateSaveLine } from './refusals';

const messageOf = (err: unknown, fallback: string) =>
  err instanceof Error && err.message ? err.message : fallback;

/** The You sheet's "Cover note" section: what it is for, and the way into the page. */
export function CoverNoteSection({
  onOpen,
  buttonRef,
}: {
  onOpen: () => void;
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  return (
    <section className="sec cs" aria-labelledby="cs-title">
      <h3 id="cs-title">Cover note</h3>
      <p className="cs-note">Your templates and the settings every cover note is built from.</p>
      <button type="button" className="btn wide" ref={buttonRef} onClick={onOpen}>
        Edit cover note
      </button>
    </section>
  );
}

/** The cover-note page, an inner page of the You sheet: the templates, then the settings. */
export function CoverNotePage({ onBack }: { onBack: () => void }) {
  const backButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    backButton.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="cs-page">
      <button type="button" className="btn sm" ref={backButton} onClick={onBack}>
        Back
      </button>
      <TemplatesSection />
      <SettingsSection />
    </div>
  );
}

/** What differs between the cover note's templates and the CV's: where they load and save, and the words. */
export interface TemplateDoc {
  /** The query key the list is cached under, and the hook that reads it. */
  key: string;
  useList: () => ReturnType<typeof useTemplates>;
  /** Prefix for the field and button names, so two pages never share a name ("CV Default template"). */
  name: string;
  save: (family: TemplateFamily, text: string) => Promise<{ version: number }>;
  slotLine: string;
  defaultNote: string;
  saveLine: (e: unknown) => string;
  /** A starting frame the Default editor offers while its box is empty (the baseline CV). */
  starter?: { text: string; button: string; note: string };
  /** A problem to fix before saving, in plain words, or null (a placeholder left in). */
  checkText?: (text: string) => string | null;
}

const COVER_DOC: TemplateDoc = {
  key: 'templates',
  useList: useTemplates,
  name: '',
  save: (family, text) => api.saveTemplate(family, text),
  slotLine: SLOT_LINE,
  defaultNote: 'Needed for every cover note.',
  saveLine: templateSaveLine,
};

/** The three template editors. Each mounts once the templates have loaded, so its text starts from them. */
export function TemplatesSection({ doc = COVER_DOC }: { doc?: TemplateDoc }) {
  const templates = doc.useList();
  const client = useQueryClient();
  return (
    <section className="cs-group" aria-labelledby="cs-templates">
      <h4 id="cs-templates" className="cs-sub">
        Templates
      </h4>
      {templates.isPending && (
        <p className="cs-note" role="status">
          Loading your templates.
        </p>
      )}
      {templates.isError && (
        <>
          <p className="err" role="alert">
            Could not load your templates: {messageOf(templates.error, 'try again later')}.
          </p>
          <button
            type="button"
            className="btn sm"
            onClick={() => void client.invalidateQueries({ queryKey: [doc.key] })}
          >
            Try again
          </button>
        </>
      )}
      {templates.isSuccess &&
        FAMILIES.map((family) => (
          <TemplateEditor
            key={family}
            doc={doc}
            family={family}
            current={templates.data.templates.find((t) => t.family === family) ?? null}
          />
        ))}
    </section>
  );
}

/** One family's template: its text and version, and Save, which appends a new version. */
function TemplateEditor({
  doc,
  family,
  current,
}: {
  doc: TemplateDoc;
  family: TemplateFamily;
  current: Template | null;
}) {
  const client = useQueryClient();
  const fieldId = useId();
  const hintId = useId();
  const label = `${doc.name}${FAMILY_LABEL[family]}`;
  const [text, setText] = useState(current?.text ?? '');
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () => doc.save(family, text),
    onMutate: () => {
      setError(null);
      setMessage('');
    },
    onSuccess: (saved) => {
      setMessage(`Saved as version ${saved.version}.`);
      void client.invalidateQueries({ queryKey: [doc.key] });
    },
    // The text stays in the field, so nothing typed is lost.
    onError: (e) => setError(doc.saveLine(e)),
  });

  const note =
    family === 'default'
      ? doc.defaultNote
      : 'Optional. A job in this family uses Default when this is empty.';
  const starter = family === 'default' ? doc.starter : undefined;

  return (
    <form
      className="cs-editor"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim() === '' || save.isPending) return;
        const problem = doc.checkText?.(text) ?? null;
        if (problem !== null) {
          setMessage('');
          setError(problem);
          return;
        }
        save.mutate();
      }}
    >
      <div className="cs-head">
        <h5>{label}</h5>
        <p className="cs-ver">{current ? `Version ${current.version}` : 'No template yet'}</p>
      </div>
      <p className="cs-note">{note}</p>
      <div className="cs-field">
        <label htmlFor={fieldId}>{label} template</label>
        <textarea
          id={fieldId}
          rows={8}
          aria-describedby={hintId}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </div>
      <p id={hintId} className="cs-note">
        {doc.slotLine}
      </p>
      {starter && text.trim() === '' && (
        <>
          <p className="cs-note">{starter.note}</p>
          <button
            type="button"
            className="btn sm"
            onClick={() => {
              setText(starter.text);
              setError(null);
              setMessage('');
              document.getElementById(fieldId)?.focus({ preventScroll: true });
            }}
          >
            {starter.button}
          </button>
        </>
      )}
      <button
        type="submit"
        className="btn go wide"
        aria-label={`Save ${label} template`}
        disabled={text.trim() === '' || save.isPending}
      >
        {save.isPending ? 'Saving…' : 'Save'}
      </button>
      <p className="cs-msg" aria-live="polite">
        {message}
      </p>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

/** The settings section: waits for the settings to load, then shows the form. */
function SettingsSection() {
  const settings = useSettings();
  const client = useQueryClient();
  return (
    <section className="cs-group" aria-labelledby="cs-settings">
      <h4 id="cs-settings" className="cs-sub">
        Settings
      </h4>
      {settings.isPending && (
        <p className="cs-note" role="status">
          Loading your settings.
        </p>
      )}
      {settings.isError && (
        <>
          <p className="err" role="alert">
            Could not load your settings: {messageOf(settings.error, 'try again later')}.
          </p>
          <button
            type="button"
            className="btn sm"
            onClick={() => void client.invalidateQueries({ queryKey: ['settings'] })}
          >
            Try again
          </button>
        </>
      )}
      {settings.isSuccess && <SettingsForm initial={settings.data} />}
    </section>
  );
}

type Built = { ok: true; value: TailorSettings } | { ok: false; error: string };

/** The settings form: banned phrases, the bullet limit, and the baseline picker. Saves the whole object. */
function SettingsForm({ initial }: { initial: TailorSettings }) {
  const client = useQueryClient();
  const facts = useFacts();
  const phrasesId = useId();
  const maxId = useId();
  const pickId = useId();
  const [phrasesText, setPhrasesText] = useState(initial.bannedPhrases.join('\n'));
  const [maxText, setMaxText] = useState(String(initial.maxBullets));
  const [baseline, setBaseline] = useState<string[]>(initial.baselineFactIds);
  const [pick, setPick] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const focusAfter = useRef<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const factList: Fact[] = facts.data?.facts ?? [];
  const factById = new Map(factList.map((f) => [f.id, f]));
  const statementOf = (id: string) => factById.get(id)?.statement ?? null;
  const available = factList.filter((f) => !baseline.includes(f.id));

  // After a move, add or remove, focus goes to the control the owner was on, not back to the top.
  useEffect(() => {
    void baseline;
    const target = focusAfter.current;
    if (target === null) return;
    focusAfter.current = null;
    listRef.current?.querySelector<HTMLElement>(`[data-focus="${target}"]`)?.focus({ preventScroll: true });
  }, [baseline]);

  const save = useMutation({
    mutationFn: (built: TailorSettings) => api.saveSettings(built),
    onMutate: () => {
      setError(null);
      setMessage('');
    },
    onSuccess: () => {
      setMessage('Saved.');
      void client.invalidateQueries({ queryKey: ['settings'] });
    },
    // The settings stay in the form, so nothing typed is lost.
    onError: (e) => setError(settingsSaveLine(e, statementOf)),
  });

  function build(): Built {
    const phrases = parsePhrases(phrasesText);
    const problem = phrasesProblem(phrases);
    if (problem) return { ok: false, error: problem };
    const maxBullets = parseMaxBullets(maxText);
    if (maxBullets === null)
      return { ok: false, error: `Most bullets is a whole number from ${MIN_BULLETS} to ${MAX_BULLETS}.` };
    return { ok: true, value: { bannedPhrases: phrases, baselineFactIds: baseline, maxBullets } };
  }

  function move(index: number, delta: -1 | 1) {
    setBaseline((list) => moveItem(list, index, delta));
    focusAfter.current = `${delta < 0 ? 'up' : 'down'}-${index + delta}`;
  }

  function remove(index: number) {
    setBaseline((list) => list.filter((_, i) => i !== index));
    focusAfter.current = 'pick';
  }

  function add() {
    if (pick === '' || baseline.includes(pick) || baseline.length >= MAX_BASELINE) return;
    setBaseline((list) => [...list, pick]);
    setPick('');
  }

  const phraseCount = parsePhrases(phrasesText).length;
  const full = baseline.length >= MAX_BASELINE;

  return (
    // noValidate: the limits are checked here, so the owner gets the plain line, not a browser bubble.
    <form
      className="cs-editor"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (save.isPending) return;
        const built = build();
        if (!built.ok) {
          setMessage('');
          setError(built.error);
          return;
        }
        save.mutate(built.value);
      }}
    >
      <div className="cs-field">
        <label htmlFor={phrasesId}>Banned phrases, one per line</label>
        <textarea
          id={phrasesId}
          rows={4}
          aria-describedby={`${phrasesId}-hint`}
          value={phrasesText}
          onChange={(e) => setPhrasesText(e.target.value)}
        />
        <p id={`${phrasesId}-hint`} className="cs-note">
          A cover note with one of these is not written. Blank lines are ignored. Up to {MAX_PHRASES} phrases,
          each up to {MAX_PHRASE_LENGTH} characters. You have {phraseCount} now.
        </p>
      </div>

      <div className="cs-field">
        <label htmlFor={maxId}>Most bullets in a cover note</label>
        <input
          id={maxId}
          type="number"
          inputMode="numeric"
          min={MIN_BULLETS}
          max={MAX_BULLETS}
          step={1}
          value={maxText}
          onChange={(e) => setMaxText(e.target.value)}
        />
        <p className="cs-note">
          From {MIN_BULLETS} to {MAX_BULLETS}.
        </p>
      </div>

      <div className="cs-baseline">
        <h5>Baseline facts, in order</h5>
        <p className="cs-note">
          These fill the bullets that the job’s own requirements leave free, in this order. They never answer
          a requirement.
        </p>
        {facts.isPending && (
          <p className="cs-note" role="status">
            Loading your facts.
          </p>
        )}
        {facts.isError && (
          <p className="err" role="alert">
            Could not load your facts: {messageOf(facts.error, 'try again later')}.
          </p>
        )}
        {baseline.length === 0 && facts.isSuccess && (
          <p className="cs-note">No baseline facts. Add some below.</p>
        )}
        <div ref={listRef}>
          <ol className="cs-list">
            {baseline.map((id, i) => {
              const fact = factById.get(id);
              const name = fact ? fact.statement : 'a fact that is no longer in your facts';
              return (
                <li key={id} className="cs-item">
                  <p className="cs-statement">
                    {fact ? fact.statement : 'A fact that is no longer in your facts.'}
                  </p>
                  {fact && <p className="cs-tags">{KIND_HEADING[fact.kind]}</p>}
                  <div className="cs-acts">
                    <button
                      type="button"
                      className="btn sm"
                      data-focus={`up-${i}`}
                      disabled={i === 0}
                      aria-label={`Move up: ${name}`}
                      onClick={() => move(i, -1)}
                    >
                      Move up
                    </button>
                    <button
                      type="button"
                      className="btn sm"
                      data-focus={`down-${i}`}
                      disabled={i === baseline.length - 1}
                      aria-label={`Move down: ${name}`}
                      onClick={() => move(i, 1)}
                    >
                      Move down
                    </button>
                    <button
                      type="button"
                      className="btn sm"
                      aria-label={`Remove: ${name}`}
                      onClick={() => remove(i)}
                    >
                      Remove
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>

        {facts.isSuccess && (
          <div className="cs-add">
            <label htmlFor={pickId}>Add a fact</label>
            {available.length === 0 ? (
              <p className="cs-note">
                {factList.length === 0
                  ? 'No facts yet, so none can be added.'
                  : 'Every fact is already in the baseline.'}
              </p>
            ) : (
              <select
                id={pickId}
                data-focus="pick"
                value={pick}
                onChange={(e) => setPick(e.target.value)}
                disabled={full}
              >
                <option value="">Choose a fact</option>
                {available.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.statement} ({KIND_HEADING[f.kind]})
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              className="btn sm"
              onClick={add}
              disabled={pick === '' || full || available.length === 0}
            >
              Add to baseline
            </button>
            {full && <p className="cs-note">The baseline holds up to {MAX_BASELINE} facts.</p>}
          </div>
        )}
      </div>

      <button type="submit" className="btn go wide" disabled={save.isPending}>
        {save.isPending ? 'Saving…' : 'Save settings'}
      </button>
      <p className="cs-msg" aria-live="polite">
        {message}
      </p>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
