/**
 * Tailoring (ADR-026), slice 1: the pure composer and its checker. No D1, no routes, no model.
 * Public API: `compose`, `checkDraft`, `parseTemplate`, `citableReason`, `cleanPostingField`.
 */

export { checkDraft, type DraftRecord, statementProblem } from './check';
export { type ComposeInput, citableReason, cleanPostingField, compose } from './compose';
export * from './cv';
export { isSlot, parseTemplate, type TemplatePiece } from './template';
export * from './types';
