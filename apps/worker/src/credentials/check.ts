/**
 * The daily credentials check, the pure part (ADR-046 decisions 6 and 7). It compares the credential
 * inventory (`.github/credentials.json`, names and dates only) with what Cloudflare reports, and
 * turns the last day of the account audit log into lines. Every result is one plain line for Today
 * and the widget; nothing here holds a token value or ID.
 */

/** How each credential's expiry is known. */
export type Verify = 'account' | 'access' | 'declared' | 'none';

export interface InventoryEntry {
  name: string;
  verify: Verify;
  /** The name Cloudflare lists it under (`account` and `access` only). */
  match?: string;
  /** `YYYY-MM-DD`, `never`, or null when no expiry is set. */
  expires: string | null;
  /** The longest it may still last, in days, when it has a limit. */
  max_days?: number;
}

export interface Inventory {
  warn_days: number;
  credentials: InventoryEntry[];
}

const VERIFY: readonly Verify[] = ['account', 'access', 'declared', 'none'];

/** The inventory as bundled, checked once, so a malformed edit fails loudly in tests and CI. */
export function parseInventory(raw: unknown): Inventory {
  const r = raw as { warn_days?: unknown; credentials?: unknown };
  if (typeof r?.warn_days !== 'number' || !Array.isArray(r.credentials) || r.credentials.length === 0) {
    throw new Error('credentials.json: warn_days and a list of credentials are required');
  }
  const credentials = r.credentials.map((c: Record<string, unknown>) => {
    const verify = c.verify as Verify;
    if (typeof c.name !== 'string' || !VERIFY.includes(verify) || !('expires' in c)) {
      throw new Error(`credentials.json: ${String(c.name)} needs a name, a known verify and expires`);
    }
    if ((verify === 'account' || verify === 'access') && typeof c.match !== 'string') {
      throw new Error(`credentials.json: ${c.name} needs match, the name Cloudflare lists it under`);
    }
    const expires = c.expires;
    if (expires !== null && expires !== 'never' && !/^\d{4}-\d{2}-\d{2}$/.test(String(expires))) {
      throw new Error(`credentials.json: ${c.name} expires must be YYYY-MM-DD, "never" or null`);
    }
    return {
      name: c.name,
      verify,
      ...(typeof c.match === 'string' ? { match: c.match } : {}),
      expires: expires as string | null,
      ...(typeof c.max_days === 'number' ? { max_days: c.max_days } : {}),
    } satisfies InventoryEntry;
  });
  return { warn_days: r.warn_days, credentials };
}

/** A key as Cloudflare lists it: its name and expiry (null when it has none). */
export interface ListedKey {
  name: string;
  expires: string | null;
}

/** What Cloudflare reported; a list is null when it could not be read (that has its own line). */
export interface Facts {
  accountTokens: ListedKey[] | null;
  serviceTokens: ListedKey[] | null;
}

const day = (iso: string | null) => (iso === null ? null : iso.slice(0, 10));

function daysBetween(from: string, to: string): number {
  return Math.floor((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/**
 * One line for each credential that needs the owner: expired, expiring within `warn_days`, without an
 * expiry, not found in Cloudflare, lasting past its limit, or disagreeing with the inventory.
 */
export function credentialLines(inventory: Inventory, facts: Facts, today: string): string[] {
  const lines: string[] = [];
  for (const c of inventory.credentials) {
    if (c.verify === 'none' || c.expires === 'never') continue;
    let actual: string | null;
    if (c.verify === 'declared') {
      actual = c.expires;
    } else {
      const listed = c.verify === 'account' ? facts.accountTokens : facts.serviceTokens;
      if (listed === null) continue; // the failed read has its own line
      const found = listed.find((k) => k.name === c.match);
      if (!found) {
        lines.push(`${c.name}: not found in Cloudflare. Was it deleted or renamed?`);
        continue;
      }
      actual = day(found.expires);
    }
    if (actual === null) {
      lines.push(`${c.name}: no expiry is set. Give it one when you next rotate it.`);
      continue;
    }
    const left = daysBetween(today, actual);
    if (left < 0) lines.push(`${c.name}: expired on ${actual}.`);
    else if (left <= inventory.warn_days)
      lines.push(`${c.name}: expires on ${actual}, in ${left} days. Rotate it.`);
    if (c.verify !== 'declared' && c.expires !== actual) {
      lines.push(
        `${c.name}: the inventory says ${c.expires ?? 'no expiry'}, Cloudflare says ${actual}. Update credentials.json.`,
      );
    }
    if (c.max_days !== undefined && left > c.max_days) {
      lines.push(
        `${c.name}: lasts another ${left} days; its limit is ${c.max_days}. Give it a shorter expiry.`,
      );
    }
  }
  return lines;
}

/** One audit log entry, only the fields the check reads (Audit Logs v2). */
export interface AuditEntry {
  action?: { type?: string; result?: string; time?: string };
  actor?: { type?: string; context?: string; token_name?: string };
  resource?: { product?: string; type?: string };
  raw?: { uri?: string };
}

/** What changed, from the product, type and request path; null for anything the check does not watch. */
export function watchedKind(e: AuditEntry): string | null {
  const text = `${e.resource?.product ?? ''} ${e.resource?.type ?? ''} ${e.raw?.uri ?? ''}`.toLowerCase();
  if (/service[_ -]?tokens?/.test(text)) return 'an Access service token';
  if (/access/.test(text) && /polic/.test(text)) return 'an Access policy';
  if (/access/.test(text) && /app/.test(text)) return 'an Access application';
  if (/tokens?\b|api[_ -]?token/.test(text)) return 'an API token';
  if (/members?\b/.test(text)) return 'an account member';
  return null;
}

/** A token name from the audit log is someone else's text: printable, short, and shown as text only. */
const safeName = (s: string) => s.replace(/[^\w .:-]/g, '').slice(0, 40);

/** Who made the change, in plain words; never an email or an IP address. */
function whoOf(e: AuditEntry): string {
  const a = e.actor ?? {};
  if (a.token_name) return `the token ${safeName(a.token_name)}`;
  if (a.context === 'dash') return 'someone in the dashboard';
  if (a.type === 'system' || a.type === 'cloudflare_admin') return 'Cloudflare';
  return 'an unnamed key';
}

const PAST: Record<string, string> = { create: 'created', update: 'changed', delete: 'deleted' };

/** True when `tokenName` is an expected CI actor for `kind` and `verb`. */
function isExpectedActor(
  tokenName: string | undefined,
  allowedTokens: readonly string[],
  kind: string,
  verb: string,
): boolean {
  if (!tokenName) return false;
  if (allowedTokens.some((a) => (a.endsWith('*') ? tokenName.startsWith(a.slice(0, -1)) : tokenName === a))) {
    return true;
  }
  // The STS master token only mints and revokes short-lived CI API tokens; any other change still alerts.
  if (
    tokenName === 'career-os-sts-master' &&
    kind === 'an API token' &&
    (verb === 'created' || verb === 'deleted')
  ) {
    return true;
  }
  return false;
}

/**
 * One line per kind of change and who made it: an API token, an Access application, policy or service
 * token, or an account member created, changed or deleted by anyone but the tokens allowed to (the apply
 * and deploy tokens, plus the STS master token creating/deleting ephemeral CI tokens).
 */
export function auditLines(entries: AuditEntry[], allowedTokens: readonly string[]): string[] {
  const counts = new Map<string, number>();
  for (const e of entries) {
    const verb = PAST[e.action?.type ?? ''];
    const kind = watchedKind(e);
    if (!verb || !kind) continue;
    if (isExpectedActor(e.actor?.token_name, allowedTokens, kind, verb)) continue;
    const key = `${kind} ${verb} by ${whoOf(e)}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts].map(([what, n]) => `Audit log, last day: ${what}${n > 1 ? ` (${n} times)` : ''}.`);
}
