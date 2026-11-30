import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { UntrustedMarkdown, parseMarkdown } from '@/lib/untrusted/UntrustedMarkdown';
import { safeHttpUrl } from '@/lib/untrusted/safeHttpUrl';

describe('safeHttpUrl', () => {
  it('keeps ordinary web links', () => {
    expect(safeHttpUrl('https://jobs.example.com/1')).toBe('https://jobs.example.com/1');
    expect(safeHttpUrl('  HTTP://jobs.example.com/1  ')).toBe('HTTP://jobs.example.com/1');
  });

  it('refuses everything else', () => {
    for (const raw of [
      'javascript:alert(1)',
      ' JavaScript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      '//evil.example.com/x',
      '/relative',
      'jobs.example.com',
      'mailto:you@example.com',
      '',
      null,
      undefined,
    ]) {
      expect(safeHttpUrl(raw)).toBeNull();
    }
  });

  it('can require https', () => {
    expect(safeHttpUrl('http://docs.example.com/d', { httpsOnly: true })).toBeNull();
    expect(safeHttpUrl('https://docs.example.com/d', { httpsOnly: true })).toBe(
      'https://docs.example.com/d',
    );
  });
});

describe('UntrustedMarkdown', () => {
  const payload =
    '# Top\n### Small\n<script>alert(1)</script>\n<img src=x onerror=alert(1)>\n[x](javascript:alert(1))';

  for (const variant of ['report', 'document'] as const) {
    it(`shows markup as text (${variant})`, () => {
      const { container } = render(<UntrustedMarkdown source={payload} variant={variant} />);
      expect(container.querySelector('script, img, a, iframe')).toBeNull();
      expect(container.textContent).toContain('<script>alert(1)</script>');
      expect(container.textContent).toContain('x (javascript:alert(1))');
    });
  }

  it('keeps profile Docs line by line with h4/h5 headings', () => {
    const { container } = render(
      <UntrustedMarkdown source={'# Top\n### Small\none\ntwo\n\\# not a heading'} variant="document" />,
    );
    expect(container.querySelector('h4')?.textContent).toBe('Top');
    expect(container.querySelector('h5')?.textContent).toBe('Small');
    expect([...container.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
      'one',
      'two',
      '# not a heading',
    ]);
  });

  it('joins report paragraphs', () => {
    expect(parseMarkdown('one\ntwo')).toEqual([{ type: 'paragraph', text: 'one two' }]);
  });
});
