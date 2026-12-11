import { describe, expect, it } from 'vitest';
import { canonicalKey, hostLabel, parsePostingUrl } from '../src/lib/canonical';

const key = (s: string) => {
  const url = parsePostingUrl(s);
  if (!url) throw new Error(`unparseable: ${s}`);
  return canonicalKey(url);
};

describe('canonicalKey', () => {
  it('treats scheme, www, case, fragment, trailing slash and tracking params as noise', () => {
    const base = key('https://acme.example/jobs/42');
    expect(key('http://WWW.Acme.example/jobs/42/')).toBe(base);
    expect(key('https://acme.example/jobs/42#apply')).toBe(base);
    expect(key('https://acme.example/jobs/42?utm_source=li&gclid=1&ref=x')).toBe(base);
  });

  it('keeps parameters that identify the posting, in a stable order', () => {
    expect(key('https://acme.example/job?id=7&team=a')).toBe(key('https://acme.example/job?team=a&id=7'));
    expect(key('https://acme.example/job?id=7')).not.toBe(key('https://acme.example/job?id=8'));
  });

  it('distinguishes different paths and hosts', () => {
    expect(key('https://acme.example/jobs/1')).not.toBe(key('https://acme.example/jobs/2'));
    expect(key('https://a.example/jobs/1')).not.toBe(key('https://b.example/jobs/1'));
  });
});

describe('parsePostingUrl', () => {
  it.each(['', 'nope', 'ftp://a.example/x', 'javascript:alert(1)', 'https://u:p@a.example/x'])(
    'rejects %j',
    (s) => {
      expect(parsePostingUrl(s)).toBeNull();
    },
  );

  it('labels a company from the host', () => {
    expect(hostLabel(parsePostingUrl('https://www.acme.example/j')!)).toBe('acme.example');
  });
});
