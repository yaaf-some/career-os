/**
 * The strict template grammar (ADR-026 decision 5). Text with `{{slot}}` placeholders from the
 * fixed list and nothing else: no conditionals, loops, filters or expressions. Anything that
 * starts `{{` and is not exactly a known slot is an error.
 */
import { type Result, SLOTS, type Slot, type TailorError } from './types';

export type TemplatePiece = { kind: 'text'; text: string } | { kind: 'slot'; slot: Slot };

const SLOT_AT_START = /^\{\{([a-z_]+)\}\}/;

function fail(error: TailorError): { ok: false; error: TailorError } {
  return { ok: false, error };
}

export function isSlot(name: string): name is Slot {
  return (SLOTS as readonly string[]).includes(name);
}

/** Splits a template into text and slot pieces. The `bullets` slot must appear exactly once. */
export function parseTemplate(text: string): Result<TemplatePiece[]> {
  if (text.trim() === '') return fail({ code: 'template_empty', message: 'template is empty' });
  const pieces: TemplatePiece[] = [];
  let i = 0;
  while (i < text.length) {
    const at = text.indexOf('{{', i);
    if (at === -1) {
      pieces.push({ kind: 'text', text: text.slice(i) });
      break;
    }
    if (at > i) pieces.push({ kind: 'text', text: text.slice(i, at) });
    const m = SLOT_AT_START.exec(text.slice(at));
    if (!m) {
      return fail({
        code: 'template_malformed_slot',
        message: `"{{" at offset ${at} does not form a slot`,
        offset: at,
      });
    }
    const name = m[1]!;
    if (!isSlot(name))
      return fail({ code: 'template_unknown_slot', message: `"${name}" is not a slot`, slot: name });
    pieces.push({ kind: 'slot', slot: name });
    i = at + m[0].length;
  }
  const bullets = pieces.filter((p) => p.kind === 'slot' && p.slot === 'bullets').length;
  if (bullets !== 1) {
    return fail({
      code: 'template_bullets_slot',
      message: `the bullets slot must appear exactly once, found ${bullets}`,
      slot: 'bullets',
    });
  }
  return { ok: true, value: pieces };
}
