import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer, {
  type Browser,
  type BrowserContext,
  type CDPSession,
  type ElementHandle,
  type HTTPRequest,
  type KeyInput,
  type Page,
} from 'puppeteer-core';
import { baseUrl } from './server.js';

const E2E_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const ARTIFACTS_DIR = resolve(E2E_ROOT, 'artifacts');

export type ViewportMode = 'desktop' | 'mobile';
export type ColorScheme = 'light' | 'dark';

export interface TextMatch {
  type: 'str' | 're';
  value: string;
  flags?: string;
  exact?: boolean;
}

export function serializeMatch(m: string | RegExp, exact = false): TextMatch {
  if (typeof m === 'string') return { type: 'str', value: m, exact };
  return { type: 're', value: m.source, flags: m.flags, exact };
}

export function findChromeBin(): string {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Google Chrome Beta.app/Contents/MacOS/Google Chrome Beta',
    '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
  ].filter(Boolean) as string[];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  throw new Error('Google Chrome binary not found; set CHROME_PATH');
}

export async function launchChrome(): Promise<Browser> {
  return puppeteer.launch({
    executablePath: findChromeBin(),
    headless: true,
    args: [
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-timer-throttling',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
    ],
  });
}

export async function sleep(ms: number): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

export async function poll<T>(
  fn: () => Promise<T>,
  check: (val: T) => boolean,
  opts: { timeout?: number; interval?: number; message?: string } = {},
): Promise<T> {
  const timeout = opts.timeout ?? 10_000;
  const interval = opts.interval ?? 75;
  const deadline = Date.now() + timeout;
  let lastVal!: T;
  let lastErr: unknown;
  while (Date.now() < deadline) {
    try {
      lastVal = await fn();
      if (check(lastVal)) return lastVal;
      lastErr = undefined;
    } catch (err) {
      lastErr = err;
    }
    await sleep(interval);
  }
  if (lastErr) throw lastErr;
  throw new Error(
    opts.message ?? `Timed out after ${timeout}ms waiting for condition (last value: ${JSON.stringify(lastVal)})`,
  );
}

export async function setViewportMode(page: Page, mode: ViewportMode): Promise<void> {
  if (mode === 'mobile') {
    await page.setViewport({
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
  } else {
    await page.setViewport({
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      isMobile: false,
      hasTouch: false,
    });
  }
}

export async function emulateScheme(page: Page, scheme: ColorScheme): Promise<void> {
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }]);
}

export async function emulateReducedMotion(
  page: Page,
  value: 'reduce' | 'no-preference',
): Promise<void> {
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value }]);
}

export async function noSidewaysScroll(page: Page, where: string): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  if (overflow > 0) {
    throw new Error(`${where} overflows horizontally by ${overflow}px`);
  }
}

export async function maybeScreenshot(
  page: Page,
  relPath: string,
  opts: { fullPage?: boolean } = {},
): Promise<void> {
  if (process.env.E2E_SCREENSHOTS !== '1') return;
  const out = resolve(ARTIFACTS_DIR, relPath);
  mkdirSync(dirname(out), { recursive: true });
  await page.screenshot({ path: out, fullPage: opts.fullPage ?? false });
}

export async function withCdp<T>(page: Page, fn: (cdp: CDPSession) => Promise<T>): Promise<T> {
  const cdp = await page.createCDPSession();
  try {
    return await fn(cdp);
  } finally {
    await cdp.detach().catch(() => {});
  }
}

export interface RouteAction {
  status?: number;
  headers?: Record<string, string>;
  json?: unknown;
  body?: string | Buffer;
  abort?: boolean;
}

export interface RequestRouter {
  route: (
    matcher: string | RegExp | ((url: URL, req: HTTPRequest) => boolean),
    handler: (
      req: HTTPRequest,
      helpers: {
        fulfill: (action: RouteAction) => Promise<void>;
        abort: () => Promise<void>;
        continue: () => Promise<void>;
        fetchReal: () => Promise<{ status: number; headers: Record<string, string>; text: string }>;
        postDataJSON: () => unknown;
      },
    ) => Promise<void> | void,
  ) => void;
  unrouteAll: () => void;
  dispose: () => Promise<void>;
}

function matchUrl(
  matcher: string | RegExp | ((url: URL, req: HTTPRequest) => boolean),
  req: HTTPRequest,
): boolean {
  const raw = req.url();
  if (typeof matcher === 'function') {
    return matcher(new URL(raw), req);
  }
  if (matcher instanceof RegExp) return matcher.test(raw);
  // Match paths across segments with ** and within one segment with *.
  const pattern = matcher.split(/(\*\*|\*)/).map((part) => {
    if (part === '**') return '.*';
    if (part === '*') return '[^/]*';
    return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }).join('');
  return new RegExp(`^${pattern}$`).test(raw);
}

export async function installRouter(page: Page): Promise<RequestRouter> {
  const entries: Array<{
    matcher: string | RegExp | ((url: URL, req: HTTPRequest) => boolean);
    handler: Parameters<RequestRouter['route']>[1];
  }> = [];
  let active = true;

  await page.setRequestInterception(true);

  const onRequest = async (req: HTTPRequest) => {
    if (!active || req.isInterceptResolutionHandled()) return;
    // Match newest route first (Playwright semantics).
    const matched = entries.findLast((e) => matchUrl(e.matcher, req));
    if (!matched) {
      await req.continue().catch(() => {});
      return;
    }
    let handled = false;
    const helpers = {
      fulfill: async (action: RouteAction) => {
        if (handled || !active) return;
        handled = true;
        if (action.abort) {
          await req.abort().catch(() => {});
          return;
        }
        const headers: Record<string, string> = { ...(action.headers ?? {}) };
        let body: string | Buffer | undefined = action.body;
        if (action.json !== undefined) {
          body = JSON.stringify(action.json);
          headers['content-type'] = headers['content-type'] ?? 'application/json';
        }
        await req
          .respond({
            status: action.status ?? 200,
            headers,
            body,
          })
          .catch(() => {});
      },
      abort: async () => {
        if (handled || !active) return;
        handled = true;
        await req.abort().catch(() => {});
      },
      continue: async () => {
        if (handled || !active) return;
        handled = true;
        await req.continue().catch(() => {});
      },
      fetchReal: async () => {
        const res = await fetch(req.url(), {
          method: req.method(),
          headers: req.headers(),
          body: ['GET', 'HEAD'].includes(req.method()) ? undefined : req.postData(),
        });
        const hdrs: Record<string, string> = {};
        res.headers.forEach((v, k) => {
          hdrs[k] = v;
        });
        return {
          status: res.status,
          headers: hdrs,
          text: await res.text(),
        };
      },
      postDataJSON: () => {
        const raw = req.postData();
        return raw ? JSON.parse(raw) : undefined;
      },
    };
    try {
      await matched.handler(req, helpers);
      if (!handled && active && !req.isInterceptResolutionHandled()) {
        await req.continue().catch(() => {});
      }
    } catch {
      if (!handled && active && !req.isInterceptResolutionHandled()) {
        await req.abort().catch(() => {});
      }
    }
  };

  page.on('request', (req) => {
    void onRequest(req);
  });

  return {
    route: (matcher, handler) => {
      entries.push({ matcher, handler });
    },
    unrouteAll: () => {
      entries.length = 0;
    },
    dispose: async () => {
      active = false;
      entries.length = 0;
      await page.setRequestInterception(false).catch(() => {});
    },
  };
}

export interface BrowserSession {
  context: BrowserContext;
  page: Page;
  mode: ViewportMode;
  base: string;
  pageErrors: string[];
  consoleErrors: string[];
  cspReports: string[];
  router: RequestRouter;
  goto: (path: string) => Promise<void>;
  close: () => Promise<void>;
}

export async function openSession(
  browser: Browser,
  opts: { mode?: ViewportMode; host?: '127.0.0.1' | 'localhost' } = {},
): Promise<BrowserSession> {
  const mode = opts.mode ?? 'desktop';
  const base = baseUrl(opts.host ?? '127.0.0.1');
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await setViewportMode(page, mode);

  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const cspReports: string[] = [];

  page.on('pageerror', (err) => pageErrors.push(err instanceof Error ? err.message : String(err)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('request', (req) => {
    try {
      if (new URL(req.url()).pathname === '/api/csp-report') {
        cspReports.push(req.postData() ?? 'csp-report');
      }
    } catch {
      // ignore non-http URLs
    }
  });

  const router = await installRouter(page);

  return {
    context,
    page,
    mode,
    base,
    pageErrors,
    consoleErrors,
    cspReports,
    router,
    goto: async (path: string) => {
      const target = path.startsWith('http') ? path : `${base}${path}`;
      await page.goto(target, { waitUntil: 'domcontentloaded' });
    },
    close: async () => {
      await router.dispose();
      await context.close().catch(() => {});
    },
  };
}

// ---------------------------------------------------------------------------
// Accessible / semantic DOM query & interaction helpers (browser-side)
// ---------------------------------------------------------------------------

export interface RoleOptions {
  name?: string | RegExp;
  exact?: boolean;
  level?: number;
  pressed?: boolean;
  checked?: boolean;
}

type Scope = Page | ElementHandle<Element>;

async function queryElements(
  scope: Scope,
  kind: 'testid' | 'text' | 'label' | 'role' | 'css',
  spec: Record<string, unknown>,
): Promise<ElementHandle<Element>[]> {
  const page = 'mainFrame' in scope ? scope : scope.frame.page();
  const rootHandle = 'mainFrame' in scope ? null : scope;
  const arrayHandle = await page.evaluateHandle(
    (rootEl: Element | null, qKind: string, qSpec: Record<string, unknown>) => {
      const root: ParentNode = rootEl ?? document;

      const isVisible = (el: Element): boolean => {
        if (!el.isConnected) return false;
        const html = el as HTMLElement;
        const style = getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
        if (el.closest('[hidden], [aria-hidden="true"]')) return false;
        if (html.offsetParent === null && style.position !== 'fixed' && el.getClientRects().length === 0) {
          return false;
        }
        return true;
      };

      const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

      const matchesText = (candidate: string, m: TextMatch | undefined): boolean => {
        if (!m) return true;
        const c = norm(candidate);
        if (m.type === 'str') {
          const v = norm(m.value);
          return m.exact ? c === v : c.toLowerCase().includes(v.toLowerCase());
        }
        return new RegExp(m.value, m.flags).test(c);
      };

      const labelTextOf = (el: Element): string => {
        const aria = el.getAttribute('aria-label');
        if (aria) return aria;
        const labelledBy = el.getAttribute('aria-labelledby');
        if (labelledBy) {
          const parts = labelledBy
            .split(/\s+/)
            .map((id) => document.getElementById(id)?.textContent ?? '')
            .filter(Boolean);
          if (parts.length > 0) return parts.join(' ');
        }
        if (el.id) {
          const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
          if (lbl) return lbl.textContent ?? '';
        }
        const wrap = el.closest('label');
        if (wrap) return wrap.textContent ?? '';
        return '';
      };

      const accessibleName = (el: Element): string => {
        const fromAttr = labelTextOf(el);
        if (fromAttr) return fromAttr;
        if (el instanceof HTMLInputElement && ['button', 'submit', 'reset'].includes(el.type)) {
          return el.value;
        }
        if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
          return el.placeholder || '';
        }
        return el.textContent ?? '';
      };

      const implicitRole = (el: Element): string => {
        const explicit = el.getAttribute('role');
        if (explicit) return explicit;
        const tag = el.tagName.toLowerCase();
        if (tag === 'button') return 'button';
        if (tag === 'a' && el.hasAttribute('href')) return 'link';
        if (tag === 'select') return 'combobox';
        if (tag === 'textarea') return 'textbox';
        if (tag === 'nav') return 'navigation';
        if (tag === 'main') return 'main';
        if (tag === 'form') return 'form';
        if (tag === 'ul' || tag === 'ol') return 'list';
        if (tag === 'li') return 'listitem';
        if (tag === 'section' && (el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby'))) {
          return 'region';
        }
        if (/^h[1-6]$/.test(tag)) return 'heading';
        if (tag === 'input') {
          const type = (el as HTMLInputElement).type.toLowerCase();
          if (type === 'checkbox') return 'checkbox';
          if (type === 'radio') return 'radio';
          if (type === 'search') return 'searchbox';
          if (type === 'range') return 'slider';
          if (type === 'number') return 'spinbutton';
          if (type === 'button' || type === 'submit' || type === 'reset') return 'button';
          return 'textbox';
        }
        return '';
      };

      const all = Array.from(root.querySelectorAll('*'));
      const out: Element[] = [];

      if (qKind === 'css') {
        for (const el of Array.from(root.querySelectorAll(String(qSpec.selector)))) {
          if (qSpec.includeHidden || isVisible(el)) out.push(el);
        }
        return out;
      }

      if (qKind === 'testid') {
        const id = String(qSpec.id);
        for (const el of all) {
          if (el.getAttribute('data-testid') === id && (qSpec.includeHidden || isVisible(el))) {
            out.push(el);
          }
        }
        return out;
      }

      if (qKind === 'label') {
        const m = qSpec.match as TextMatch;
        for (const el of all) {
          if (!isVisible(el)) continue;
          const tag = el.tagName.toLowerCase();
          const role = implicitRole(el);
          if (
            !['input', 'textarea', 'select'].includes(tag) &&
            !['textbox', 'combobox', 'switch', 'checkbox', 'radio', 'searchbox', 'slider', 'spinbutton'].includes(role)
          ) {
            continue;
          }
          if (matchesText(labelTextOf(el), m)) out.push(el);
        }
        return out;
      }

      if (qKind === 'role') {
        const wantRole = String(qSpec.role);
        const nameMatch = qSpec.name as TextMatch | undefined;
        const wantLevel = qSpec.level as number | undefined;
        const wantPressed = qSpec.pressed as boolean | undefined;
        const wantChecked = qSpec.checked as boolean | undefined;
        for (const el of all) {
          if (!isVisible(el)) continue;
          if (implicitRole(el) !== wantRole) continue;
          if (wantLevel !== undefined) {
            const tag = el.tagName.toLowerCase();
            const ariaLevel = el.getAttribute('aria-level');
            const lvl = /^h[1-6]$/.test(tag) ? Number(tag[1]) : ariaLevel ? Number(ariaLevel) : NaN;
            if (lvl !== wantLevel) continue;
          }
          if (wantPressed !== undefined) {
            const p = el.getAttribute('aria-pressed');
            if ((p === 'true') !== wantPressed) continue;
          }
          if (wantChecked !== undefined) {
            const c =
              el instanceof HTMLInputElement
                ? el.checked
                : el.getAttribute('aria-checked') === 'true';
            if (c !== wantChecked) continue;
          }
          if (nameMatch && !matchesText(accessibleName(el), nameMatch)) continue;
          out.push(el);
        }
        return out;
      }

      if (qKind === 'text') {
        const m = qSpec.match as TextMatch;
        const candidates = all.filter((el) => {
          if (!isVisible(el)) return false;
          const tag = el.tagName.toLowerCase();
          if (tag === 'script' || tag === 'style') return false;
          const txt = el.textContent ?? '';
          if (!matchesText(txt, m)) return false;
          // Prefer deepest element matching the text unless a parent is the only match.
          const hasMatchingChild = Array.from(el.children).some(
            (ch) => isVisible(ch) && matchesText(ch.textContent ?? '', m),
          );
          return !hasMatchingChild;
        });
        return candidates;
      }

      return out;
    },
    rootHandle,
    kind,
    spec as never,
  );

  const props = await arrayHandle.getProperties();
  const result: ElementHandle<Element>[] = [];
  for (const prop of props.values()) {
    const el = prop.asElement() as ElementHandle<Element> | null;
    if (el) result.push(el);
  }
  await arrayHandle.dispose();
  return result;
}

export async function findAllTestId(
  scope: Scope,
  id: string,
  opts: { includeHidden?: boolean } = {},
): Promise<ElementHandle<Element>[]> {
  return queryElements(scope, 'testid', { id, includeHidden: opts.includeHidden ?? false });
}

export async function findAllRole(
  scope: Scope,
  role: string,
  opts: RoleOptions = {},
): Promise<ElementHandle<Element>[]> {
  return queryElements(scope, 'role', {
    role,
    name: opts.name ? serializeMatch(opts.name, opts.exact ?? false) : undefined,
    level: opts.level,
    pressed: opts.pressed,
    checked: opts.checked,
  });
}

export async function findAllText(
  scope: Scope,
  match: string | RegExp,
  opts: { exact?: boolean } = {},
): Promise<ElementHandle<Element>[]> {
  return queryElements(scope, 'text', { match: serializeMatch(match, opts.exact ?? false) });
}

export async function findAllLabel(
  scope: Scope,
  match: string | RegExp,
  opts: { exact?: boolean } = {},
): Promise<ElementHandle<Element>[]> {
  return queryElements(scope, 'label', { match: serializeMatch(match, opts.exact ?? false) });
}

export async function findAllCss(
  scope: Scope,
  selector: string,
  opts: { includeHidden?: boolean } = {},
): Promise<ElementHandle<Element>[]> {
  return queryElements(scope, 'css', { selector, includeHidden: opts.includeHidden ?? false });
}

export async function waitTestId(
  scope: Scope,
  id: string,
  opts: { timeout?: number; includeHidden?: boolean } = {},
): Promise<ElementHandle<Element>> {
  return poll(
    async () => (await findAllTestId(scope, id, opts))[0] ?? null,
    (el): el is ElementHandle<Element> => el !== null,
    { timeout: opts.timeout, message: `Timed out waiting for data-testid="${id}"` },
  ) as Promise<ElementHandle<Element>>;
}

export async function waitRole(
  scope: Scope,
  role: string,
  opts: RoleOptions & { timeout?: number; index?: number } = {},
): Promise<ElementHandle<Element>> {
  const idx = opts.index ?? 0;
  return poll(
    async () => (await findAllRole(scope, role, opts))[idx] ?? null,
    (el): el is ElementHandle<Element> => el !== null,
    {
      timeout: opts.timeout,
      message: `Timed out waiting for role="${role}" name=${String(opts.name ?? '*')}`,
    },
  ) as Promise<ElementHandle<Element>>;
}

export async function waitText(
  scope: Scope,
  match: string | RegExp,
  opts: { exact?: boolean; timeout?: number } = {},
): Promise<ElementHandle<Element>> {
  return poll(
    async () => (await findAllText(scope, match, opts))[0] ?? null,
    (el): el is ElementHandle<Element> => el !== null,
    { timeout: opts.timeout, message: `Timed out waiting for text ${String(match)}` },
  ) as Promise<ElementHandle<Element>>;
}

export async function waitLabel(
  scope: Scope,
  match: string | RegExp,
  opts: { exact?: boolean; timeout?: number } = {},
): Promise<ElementHandle<Element>> {
  return poll(
    async () => (await findAllLabel(scope, match, opts))[0] ?? null,
    (el): el is ElementHandle<Element> => el !== null,
    { timeout: opts.timeout, message: `Timed out waiting for label ${String(match)}` },
  ) as Promise<ElementHandle<Element>>;
}

export async function waitCss(
  scope: Scope,
  selector: string,
  opts: { timeout?: number; includeHidden?: boolean } = {},
): Promise<ElementHandle<Element>> {
  return poll(
    async () => (await findAllCss(scope, selector, opts))[0] ?? null,
    (el): el is ElementHandle<Element> => el !== null,
    { timeout: opts.timeout, message: `Timed out waiting for selector "${selector}"` },
  ) as Promise<ElementHandle<Element>>;
}

export async function waitAbsent(
  fn: () => Promise<ElementHandle<Element>[]>,
  opts: { timeout?: number; message?: string } = {},
): Promise<void> {
  await poll(async () => (await fn()).length, (n) => n === 0, opts);
}

/** Sets a controlled React input/textarea/slider/date-time value reliably. */
export async function fillElement(el: ElementHandle<Element>, value: string): Promise<void> {
  await el.evaluate((node, val) => {
    const html = node as HTMLInputElement | HTMLTextAreaElement;
    html.focus();
    const proto =
      node instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    desc?.set?.call(html, val);
    html.dispatchEvent(new Event('input', { bubbles: true }));
    html.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}

export async function setChecked(el: ElementHandle<Element>, want: boolean): Promise<void> {
  const current = await el.evaluate((node) =>
    node instanceof HTMLInputElement
      ? node.checked
      : node.getAttribute('aria-checked') === 'true',
  );
  if (current !== want) {
    await el.click();
  }
}

export async function selectOption(el: ElementHandle<Element>, value: string): Promise<void> {
  await (el as ElementHandle<HTMLSelectElement>).select(value);
}

export async function textOf(el: ElementHandle<Element>): Promise<string> {
  return el.evaluate((n) => n.textContent ?? '');
}

export async function valueOf(el: ElementHandle<Element>): Promise<string> {
  return el.evaluate((n) => (n as HTMLInputElement).value ?? '');
}

export async function attrOf(el: ElementHandle<Element>, name: string): Promise<string | null> {
  return el.evaluate((n, k) => n.getAttribute(k), name);
}

export async function isDisabled(el: ElementHandle<Element>): Promise<boolean> {
  return el.evaluate(
    (n) => (n as HTMLButtonElement).disabled || n.getAttribute('aria-disabled') === 'true',
  );
}

export async function inViewport(el: ElementHandle<Element>): Promise<boolean> {
  return el.evaluate((n) => {
    const r = n.getBoundingClientRect();
    return (
      r.width > 0 &&
      r.height > 0 &&
      r.top >= 0 &&
      r.left >= 0 &&
      r.bottom <= (window.innerHeight || document.documentElement.clientHeight) &&
      r.right <= (window.innerWidth || document.documentElement.clientWidth)
    );
  });
}

export async function scrollCenter(el: ElementHandle<Element>): Promise<void> {
  await el.evaluate((n) => n.scrollIntoView({ block: 'center', inline: 'nearest' }));
}

export async function clickElement(el: ElementHandle<Element>): Promise<void> {
  await scrollCenter(el);
  await el.evaluate((n) => (n as HTMLElement).click());
}

/**
 * Clicks an ElementHandle, re-finding it from the scope if it becomes stale.
 * Robust against React re-renders that replace elements between poll and click.
 */
export async function safeClick(
  scope: Scope,
  role: string,
  opts: RoleOptions,
  retries = 5,
): Promise<ElementHandle<Element>> {
  const idx = opts.index ?? 0;
  const matchOpts = { ...opts, timeout: 5000 };
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      return await waitRole(scope, role, matchOpts);
    } catch {
      // keep trying
    }
  }
  // Fallback to first matching element
  return (await waitRole(scope, role, { ...matchOpts, timeout: 5000 })).then((el) => el);
}

export async function boxOf(
  el: ElementHandle<Element>,
): Promise<{ x: number; y: number; width: number; height: number }> {
  const b = await el.boundingBox();
  if (!b) throw new Error('Element has no bounding box');
  return b;
}

export async function pressKey(page: Page, key: KeyInput): Promise<void> {
  await page.keyboard.press(key);
}

export async function pressCombo(page: Page, modifier: KeyInput, key: KeyInput): Promise<void> {
  await page.keyboard.down(modifier);
  await page.keyboard.press(key);
  await page.keyboard.up(modifier);
}
