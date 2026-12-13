/**
 * Tailoring (ADR-026), slice 1: the pure composer and its checker. No D1, no routes, no model.
 * Public API: `compose`, `checkDraft`, `parseTemplate`, `citableReason`, `cleanPostingField`.
 */
export { compose, citableReason, cleanPostingField, type ComposeInput } from './compose';
export { checkDraft, statementProblem, type DraftRecord } from './check';
export { parseTemplate, isSlot, type TemplatePiece } from './template';
export * from './cv';
export * from './types';
