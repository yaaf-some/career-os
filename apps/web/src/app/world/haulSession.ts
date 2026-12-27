/** Ephemeral receiving table placement. Worker owns durable membership and exact occurrences. */
export type HeldCatch = { jobId: string; occurrence: string };
type Selection = {
  slot: number;
  catch: HeldCatch;
  epoch: number;
  phase: 'lift' | 'inspect';
  pointer: number | null;
};
type HaulView = {
  open: boolean;
  revision: number;
  slots: readonly (HeldCatch | null)[];
  selection: Selection | null;
};
const identical = (a: HeldCatch, b: HeldCatch) => a.jobId === b.jobId && a.occurrence === b.occurrence;

export function createHaulSession() {
  let epoch = 0;
  let view: HaulView = { open: false, revision: 0, slots: [null, null, null, null], selection: null };
  const snapshot = () => view;
  const select = (slot: number, revision: number, pointer: number | null) => {
    const held = view.slots[slot];
    if (!view.open || view.selection || revision !== view.revision || !held) return false;
    view = {
      ...view,
      selection: { slot, catch: held, epoch: ++epoch, phase: pointer === null ? 'inspect' : 'lift', pointer },
    };
    return true;
  };
  const putBack = () => {
    if (!view.selection) return false;
    view = { ...view, selection: null };
    return true;
  };
  return {
    snapshot,
    reconcile(held: readonly HeldCatch[]): boolean {
      // Keep actual survivor slots, including when the display order changes.
      const slots = view.slots.map((old) => (old && held.some((next) => identical(old, next)) ? old : null));
      for (const next of held) {
        if (slots.some((old) => old && identical(old, next))) continue;
        const empty = slots.indexOf(null);
        if (empty >= 0) slots[empty] = { jobId: next.jobId, occurrence: next.occurrence };
      }
      if (slots.every((slot, i) => slot === view.slots[i])) return false;
      const selected = view.selection;
      const slot = selected && slots[selected.slot];
      const remains = selected && slot && identical(selected.catch, slot);
      // An in-flight gesture cannot cross a membership revision, even if its fish survived.
      view = {
        ...view,
        slots,
        revision: view.revision + 1,
        selection: remains && selected.phase === 'inspect' ? selected : null,
      };
      return true;
    },
    open() {
      if (view.open) return false;
      view = { ...view, open: true, selection: null };
      return true;
    },
    close() {
      if (!view.open) return false;
      view = { ...view, open: false, selection: null };
      return true;
    },
    begin(slot: number, revision: number, pointer: number) {
      return select(slot, revision, pointer);
    },
    select(slot: number, revision: number) {
      return select(slot, revision, null);
    },
    finish(pointer: number) {
      const s = view.selection;
      if (!s || s.phase !== 'lift' || s.pointer !== pointer) return false;
      view = { ...view, selection: { ...s, phase: 'inspect', pointer: null } };
      return true;
    },
    cancel(pointer: number) {
      return view.selection?.phase === 'lift' && view.selection.pointer === pointer && putBack();
    },
    putBack,
  };
}
