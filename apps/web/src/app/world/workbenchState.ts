import type { Job } from '@/api/api';
export const SLOTS = [
  'slot_in_0',
  'slot_in_1',
  'slot_in_2',
  'slot_review_0',
  'slot_review_1',
  'slot_later_0',
  'slot_later_1',
  'slot_later_2',
] as const;
export type SlotId = (typeof SLOTS)[number];
export type WorkCatch = { job: Job; slot: SlotId };
export type WorkbenchState = {
  items: readonly WorkCatch[];
  undo: readonly { id: string; from: SlotId; to: SlotId }[];
};
export const emptyWorkbench = (): WorkbenchState => ({ items: [], undo: [] });
export const MAX_WORKBENCH_CATCH = 4;
export const canReceive = (state: WorkbenchState) =>
  state.items.length < MAX_WORKBENCH_CATCH &&
  SLOTS.slice(0, 3).some((slot) => !state.items.some((i) => i.slot === slot));
export function receiveCatch(state: WorkbenchState, job: Job): WorkbenchState {
  if (!canReceive(state) || state.items.some((i) => i.job.id === job.id)) return state;
  const slot = SLOTS.slice(0, 3).find((s) => !state.items.some((i) => i.slot === s));
  return slot ? { ...state, items: [...state.items, { job, slot }] } : state;
}
export function moveCatch(state: WorkbenchState, id: string, to: SlotId): WorkbenchState {
  const picked = state.items.find((i) => i.job.id === id);
  if (!picked || picked.slot === to || !SLOTS.includes(to) || state.items.some((i) => i.slot === to))
    return state;
  return {
    items: state.items.map((i) => (i.job.id === id ? { ...i, slot: to } : i)),
    undo: [...state.undo, { id, from: picked.slot, to }].slice(-20),
  };
}
export function undoMove(state: WorkbenchState): WorkbenchState {
  const step = state.undo.at(-1);
  if (
    !step ||
    state.items.find((i) => i.job.id === step.id)?.slot !== step.to ||
    state.items.some((i) => i.slot === step.from)
  )
    return state;
  return {
    items: state.items.map((i) => (i.job.id === step.id ? { ...i, slot: step.from } : i)),
    undo: state.undo.slice(0, -1),
  };
}
