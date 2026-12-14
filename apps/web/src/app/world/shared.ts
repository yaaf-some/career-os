import { useEffect, useState } from 'react';

/**
 * Something shared to the app: `/?add=1&url=…&text=…&title=…`, from the share sheet (Android and
 * desktop, the manifest's `share_target`) or an iPhone Shortcut (docs/runbooks/add-a-job.md).
 * Read when the screen first renders, and taken off the address once it is on screen, so a
 * reload does not open it again. Reading is pure: a render React throws away (a lazy route
 * that suspends, strict mode) must not lose what was shared.
 */
function readShared(): string | null {
  if (typeof window === 'undefined') return null;
  const q = new URLSearchParams(window.location.search);
  if (!['add', 'url', 'text', 'title'].some((k) => q.has(k))) return null;
  return [q.get('title'), q.get('text'), q.get('url')]
    .map((v) => v?.trim() ?? '')
    .filter((v, i, all) => v !== '' && all.indexOf(v) === i)
    .join('\n');
}

export function useShared(): string | null {
  const [shared] = useState(readShared);
  useEffect(() => {
    if (shared !== null) window.history.replaceState(window.history.state, '', window.location.pathname);
  }, [shared]);
  return shared;
}
