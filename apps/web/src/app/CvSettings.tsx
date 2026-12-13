import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type Ref, useEffect, useId, useRef, useState } from 'react';
import { api, type CvSection, type Fact, useCvSettings, useCvTemplates, useFacts } from '@/api/api';
import { type TemplateDoc, TemplatesSection } from './CoverNoteSettings';
import { MAX_BULLETS, MIN_BULLETS, moveItem, parseMaxBullets } from './coverSettings';
import { CV_BASELINE_SECTIONS, CV_BASELINE_TEMPLATE, placeholderLeft } from './cvBaseline';
import { KIND_HEADING } from './facts';
import { cvSettingsSaveLine, cvTemplateSaveLine } from './refusals';
import { sectionName } from './TailoredCv';

/** The CV template grammar in plain words (docs/runbooks/tailoring.md, section 6). Text, never markup. */
export const CV_SLOT_LINE =
  'You can use {{company}}, {{title}} and {{section:key}}, where key is a section you set up below. Write "- " before each section slot: each later bullet gets its own "- " line.';

export const CV_MAX_SECTIONS = 12;
export const CV_MAX_SECTION_FACTS = 50;
const KEY = /^[a-z][a-z0-9_]{0,31}$/;

const CV_DOC: TemplateDoc = {
  key: 'cv-templates',
  useList: useCvTemplates,
  name: 'CV ',
  save: (family, text) => api.saveCvTemplate(family, text),
  slotLine: CV_SLOT_LINE,
  defaultNote:
    'Needed for every tailored CV. Write your whole CV frame here: name, contact, roles and dates.',
  saveLine: cvTemplateSaveLine,
  starter: {
    text: CV_BASELINE_TEMPLATE,
    button: 'Start from the baseline',
    note: 'The baseline is a one-column frame that applicant tracking systems read cleanly. Replace each <…> with your own words, and delete a section you will not use.',
  },
  checkText: (text) => {
    const left = placeholderLeft(text);
    return left === null ? null : `Replace ${left} with your own words, or delete that line, then save.`;
  },
};

const messageOf = (err: unknown, fallback: string) =>
  err instanceof Error && err.message ? err.message : fallback;

/** One section as the form holds it: the limit is the typed text until it is saved. */
interface Draft {
  id: number;
  key: string;
  factIds: string[];
  maxText: string;
}

/** The sections the form will save, or the first problem in plain words. */
export function buildSections(
  drafts: readonly Draft[],
): { ok: true; value: CvSection[] } | { ok: false; error: string } {
  const seen = new Set<string>();
  const out: CvSection[] = [];
  for (const [i, d] of drafts.entries()) {
    const key = d.key.trim();
    if (!KEY.test(key)) {
      return {
        ok: false,
        error: `Section ${i + 1}: a key is lower-case letters, digits and _, starting with a letter, up to 32 characters.`,
      };
    }
    if (seen.has(key))
      return { ok: false, error: `The key "${key}" is used twice. Each section needs its own.` };
    seen.add(key);
    const maxBullets = parseMaxBullets(d.maxText);
    if (maxBullets === null)
      return {
        ok: false,
        error: `"${key}": most bullets is a whole number from ${MIN_BULLETS} to ${MAX_BULLETS}.`,
      };
    out.push({ key, factIds: d.factIds, maxBullets });
  }
  return { ok: true, value: out };
}

/** The You sheet's "Tailored CV" section: what it is for, and the way into the page. */
export function CvSettingsSection({
  onOpen,
  buttonRef,
}: {
  onOpen: () => void;
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  return (
    <section className="sec cs" aria-labelledby="cvs-title">
      <h3 id="cvs-title">Tailored CV</h3>
      <p className="cs-note">Your CV templates, and which facts go in each section.</p>
      <button type="button" className="btn wide" ref={buttonRef} onClick={onOpen}>
        Edit tailored CV
      </button>
    </section>
  );
}

/** The CV page, an inner page of the You sheet: the CV templates, then the sections. */
export function CvSettingsPage({ onBack }: { onBack: () => void }) {
  const backButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    backButton.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="cs-page">
      <button type="button" className="btn sm" ref={backButton} onClick={onBack}>
        Back
      </button>
      <TemplatesSection doc={CV_DOC} />
      <SectionsGroup />
    </div>
  );
}

function SectionsGroup() {
  const settings = useCvSettings();
  const client = useQueryClient();
  return (
    <section className="cs-group" aria-labelledby="cvs-sections">
      <h4 id="cvs-sections" className="cs-sub">
        Sections
      </h4>
      {settings.isPending && (
        <p className="cs-note" role="status">
          Loading your sections.
        </p>
      )}
      {settings.isError && (
        <>
          <p className="err" role="alert">
            Could not load your sections: {messageOf(settings.error, 'try again later')}.
          </p>
          <button
            type="button"
            className="btn sm"
            onClick={() => void client.invalidateQueries({ queryKey: ['cv-settings'] })}
          >
            Try again
          </button>
        </>
      )}
      {settings.isSuccess && <SectionsForm initial={settings.data.sections} />}
    </section>
  );
}

/** Every section, each with its key, its limit and its facts in order. Saves the whole list. */
function SectionsForm({ initial }: { initial: CvSection[] }) {
  const client = useQueryClient();
  const facts = useFacts();
  const nextId = useRef(initial.length);
  const [drafts, setDrafts] = useState<Draft[]>(
    initial.map((s, i) => ({ id: i, key: s.key, factIds: s.factIds, maxText: String(s.maxBullets) })),
  );
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const focusAfter = useRef<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const factList: Fact[] = facts.data?.facts ?? [];
  const factById = new Map(factList.map((f) => [f.id, f]));
  const statementOf = (id: string) => factById.get(id)?.statement ?? null;
  const placed = new Set(drafts.flatMap((d) => d.factIds));
  // Only facts a CV may cite are offered; the Worker refuses the rest at compose anyway.
  const offer = factList.filter(
    (f) => !placed.has(f.id) && f.status === 'verified' && f.allowedUses.includes('cv'),
  );

  useEffect(() => {
    void drafts;
    const target = focusAfter.current;
    if (target === null) return;
    focusAfter.current = null;
    listRef.current?.querySelector<HTMLElement>(`[data-focus="${target}"]`)?.focus({ preventScroll: true });
  }, [drafts]);

  const update = (id: number, change: (d: Draft) => Draft) =>
    setDrafts((list) => list.map((d) => (d.id === id ? change(d) : d)));

  const save = useMutation({
    mutationFn: (sections: CvSection[]) => api.saveCvSettings({ sections }),
    onMutate: () => {
      setError(null);
      setMessage('');
    },
    onSuccess: () => {
      setMessage('Saved.');
      void client.invalidateQueries({ queryKey: ['cv-settings'] });
    },
    onError: (e) => setError(cvSettingsSaveLine(e, statementOf)),
  });

  function addSection() {
    const id = nextId.current++;
    setDrafts((list) => [...list, { id, key: '', factIds: [], maxText: '4' }]);
    focusAfter.current = `key-${id}`;
  }

  /** The sections the baseline template names, empty, each with its starting limit. */
  function addBaseline() {
    const added = CV_BASELINE_SECTIONS.map((s) => ({
      id: nextId.current++,
      key: s.key,
      factIds: [],
      maxText: String(s.maxBullets),
    }));
    setDrafts(added);
    focusAfter.current = `key-${added[0]!.id}`;
  }

  return (
    <form
      className="cs-editor"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (save.isPending) return;
        const built = buildSections(drafts);
        if (!built.ok) {
          setMessage('');
          setError(built.error);
          return;
        }
        save.mutate(built.value);
      }}
    >
      <p className="cs-note">
        A section is a list on your CV, such as a role. Put each fact in the section it belongs to, in the
        order to show it. For each job, the facts that answer its requirements go first, then the rest in your
        order, up to the section’s limit. Only verified facts allowed on a CV are offered.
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
      {drafts.length === 0 && (
        <>
          <p className="cs-note">
            No sections yet. Add one below, or add the baseline’s sections to match the baseline template.
          </p>
          <button type="button" className="btn sm" onClick={addBaseline}>
            Add the baseline sections
          </button>
        </>
      )}
      <div ref={listRef}>
        {drafts.map((d, si) => (
          <SectionEditor
            key={d.id}
            draft={d}
            index={si}
            factById={factById}
            offer={offer}
            factsReady={facts.isSuccess}
            anyForCv={factList.some((f) => f.status === 'verified' && f.allowedUses.includes('cv'))}
            onChange={(change, focus) => {
              update(d.id, change);
              if (focus) focusAfter.current = focus;
            }}
            onRemove={() => {
              setDrafts((list) => list.filter((x) => x.id !== d.id));
              focusAfter.current = 'add-section';
            }}
          />
        ))}
        <button
          type="button"
          className="btn sm"
          data-focus="add-section"
          onClick={addSection}
          disabled={drafts.length >= CV_MAX_SECTIONS}
        >
          Add a section
        </button>
      </div>
      {drafts.length >= CV_MAX_SECTIONS && <p className="cs-note">Up to {CV_MAX_SECTIONS} sections.</p>}

      <button type="submit" className="btn go wide" disabled={save.isPending}>
        {save.isPending ? 'Saving…' : 'Save sections'}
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

function SectionEditor({
  draft,
  index,
  factById,
  offer,
  factsReady,
  anyForCv,
  onChange,
  onRemove,
}: {
  draft: Draft;
  index: number;
  factById: Map<string, Fact>;
  offer: Fact[];
  factsReady: boolean;
  anyForCv: boolean;
  onChange: (change: (d: Draft) => Draft, focus?: string) => void;
  onRemove: () => void;
}) {
  const keyId = useId();
  const maxId = useId();
  const pickId = useId();
  const [pick, setPick] = useState('');
  const title = draft.key.trim() === '' ? `Section ${index + 1}` : sectionName(draft.key.trim());
  const full = draft.factIds.length >= CV_MAX_SECTION_FACTS;

  return (
    <fieldset className="cv-section">
      <legend className="cs-statement">{title}</legend>
      <div className="cs-field">
        <label htmlFor={keyId}>Key, as in {'{{section:key}}'}</label>
        <input
          id={keyId}
          data-focus={`key-${draft.id}`}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          value={draft.key}
          onChange={(e) => {
            const key = e.target.value;
            onChange((d) => ({ ...d, key }));
          }}
        />
      </div>
      <div className="cs-field">
        <label htmlFor={maxId}>Most bullets in {title}</label>
        <input
          id={maxId}
          type="number"
          inputMode="numeric"
          min={MIN_BULLETS}
          max={MAX_BULLETS}
          step={1}
          value={draft.maxText}
          onChange={(e) => {
            const maxText = e.target.value;
            onChange((d) => ({ ...d, maxText }));
          }}
        />
      </div>
      {draft.factIds.length === 0 && <p className="cs-note">No facts in this section yet.</p>}
      <ol className="cs-list">
        {draft.factIds.map((id, i) => {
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
                  data-focus={`up-${draft.id}-${i}`}
                  disabled={i === 0}
                  aria-label={`Move up: ${name}`}
                  onClick={() =>
                    onChange(
                      (d) => ({ ...d, factIds: moveItem(d.factIds, i, -1) }),
                      `up-${draft.id}-${i - 1}`,
                    )
                  }
                >
                  Move up
                </button>
                <button
                  type="button"
                  className="btn sm"
                  data-focus={`down-${draft.id}-${i}`}
                  disabled={i === draft.factIds.length - 1}
                  aria-label={`Move down: ${name}`}
                  onClick={() =>
                    onChange(
                      (d) => ({ ...d, factIds: moveItem(d.factIds, i, 1) }),
                      `down-${draft.id}-${i + 1}`,
                    )
                  }
                >
                  Move down
                </button>
                <button
                  type="button"
                  className="btn sm"
                  aria-label={`Remove: ${name}`}
                  onClick={() =>
                    onChange(
                      (d) => ({ ...d, factIds: d.factIds.filter((_, j) => j !== i) }),
                      `pick-${draft.id}`,
                    )
                  }
                >
                  Remove
                </button>
              </div>
            </li>
          );
        })}
      </ol>
      {factsReady && offer.length === 0 && (
        <p className="cs-note">
          {anyForCv
            ? 'No fact left to add: each one allowed on a CV is in a section.'
            : 'None of your facts is allowed on a CV yet. A fact needs the cv use and to be verified.'}
        </p>
      )}
      {factsReady && offer.length > 0 && (
        <div className="cs-add">
          <label htmlFor={pickId}>Add a fact to {title}</label>
          <select
            id={pickId}
            data-focus={`pick-${draft.id}`}
            value={pick}
            onChange={(e) => setPick(e.target.value)}
            disabled={full}
          >
            <option value="">Choose a fact</option>
            {offer.map((f) => (
              <option key={f.id} value={f.id}>
                {f.statement} ({KIND_HEADING[f.kind]})
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn sm"
            disabled={pick === '' || full || offer.length === 0}
            onClick={() => {
              const id = pick;
              setPick('');
              onChange(
                (d) => (d.factIds.includes(id) ? d : { ...d, factIds: [...d.factIds, id] }),
                `pick-${draft.id}`,
              );
            }}
          >
            Add to section
          </button>
        </div>
      )}
      <button type="button" className="btn sm" aria-label={`Remove the section ${title}`} onClick={onRemove}>
        Remove section
      </button>
    </fieldset>
  );
}
