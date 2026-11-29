/**
 * What the sources manager relies on: the caller's source reference is echoed
 * back, and Ashby's embed page is read only for a source that opted in.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { scanAts } from '../src/server.mjs';

const EMBED_PAGE = `<script>window.__appData = ${JSON.stringify({
  jobBoard: {
    jobPostings: [{ id: 'abc', title: 'Senior Software Engineer', locationName: 'Remote, US', isRemote: true }],
  },
})};</script>`;

/** Records every outbound request; `routes` maps a hostname to a response. */
function recordingFetch(routes) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const parsed = new URL(String(url));
    calls.push({ url: parsed.href, redirect: init.redirect });
    const hit = routes[parsed.hostname];
    return hit ? new Response(hit.body, { status: hit.status ?? 200 }) : new Response('', { status: 404 });
  };
  return { calls, fetchImpl };
}

const ashby = (extra = {}) => ({
  name: 'Example Co',
  provider: 'ashby',
  careers_url: 'https://jobs.ashbyhq.com/exampleco',
  enabled: true,
  ref: 'source-1',
  ...extra,
});

test('a failing Ashby board is not retried on the embed page without the opt-in', async () => {
  const { calls, fetchImpl } = recordingFetch({
    'jobs.ashbyhq.com': { body: EMBED_PAGE },
  });
  const result = await scanAts({ sources: [ashby()], fetchImpl });

  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].sourceRef, 'source-1');
  assert.equal(result.accepted.length + result.rejected.length, 0);
  assert.deepEqual(
    [...new Set(calls.map((c) => new URL(c.url).hostname))],
    ['api.ashbyhq.com'],
  );
});

test('an opted-in source reads only the fixed embed host, refusing redirects', async () => {
  const { calls, fetchImpl } = recordingFetch({
    'jobs.ashbyhq.com': { body: EMBED_PAGE },
  });
  // A company careers page: the board name comes from `ashby.board`.
  const source = ashby({
    careers_url: 'https://careers.example.com/jobs',
    ashby: { embed: true, board: 'exampleco' },
  });
  const result = await scanAts({ sources: [source], fetchImpl });

  assert.deepEqual(result.errors, []);
  const items = [...result.accepted, ...result.rejected];
  assert.equal(items.length, 1);
  assert.equal(items[0].sourceRef, 'source-1');
  assert.ok(calls.length > 0);
  for (const call of calls) {
    const url = new URL(call.url);
    assert.ok(['jobs.ashbyhq.com', 'api.ashbyhq.com'].includes(url.hostname), call.url);
    assert.equal(call.redirect, 'error');
  }
  assert.equal(calls[0].url, 'https://jobs.ashbyhq.com/exampleco?embed=js');
});

test('a hostile board name stays on the embed host', async () => {
  for (const board of ['https://evil.example.com/x', '../../etc', '@evil.example.com', '?x=1#']) {
    const { calls, fetchImpl } = recordingFetch({});
    await scanAts({ sources: [ashby({ ashby: { embed: true, board } })], fetchImpl });
    for (const call of calls) {
      assert.equal(new URL(call.url).hostname, 'jobs.ashbyhq.com', `${board} -> ${call.url}`);
    }
  }
});

test('references are echoed per source, and a posting cannot name its own', async () => {
  const fetchImpl = async (url) => {
    const slug = new URL(String(url)).pathname.split('/')[3];
    return new Response(
      JSON.stringify({
        jobs: [{
          title: 'Account Executive',
          absolute_url: `https://job-boards.greenhouse.io/${slug}/jobs/${slug.length}${slug.charCodeAt(1)}00`,
          location: { name: 'Remote, US' },
          sourceRef: 'forged',
          content: 'Sell things.',
        }],
      }),
    );
  };
  const source = (slug, ref) => ({
    name: 'Same Name',
    provider: 'greenhouse',
    careers_url: `https://job-boards.greenhouse.io/${slug}`,
    ...(ref ? { ref } : {}),
  });
  const result = await scanAts({
    sources: [source('one', 'a'), source('two', 'b'), source('three')],
    fetchImpl,
  });
  const refs = Object.fromEntries(
    [...result.accepted, ...result.rejected].map((j) => [j.url.split('/')[3], j.sourceRef]),
  );
  assert.deepEqual(refs, { one: 'a', two: 'b', three: undefined });
});
