# Catch acknowledgement ordering — verification
Exact base: `8de70db9ba262f6df81b36b2ffa11a0eacdfa197`. Reviewed web-code/test patch SHA256: `5f8622246838ac136f9dfa19073e03b8db87f67432200d902cfba8f17823d508`.

- Original callbacks reproduced a stale catch-box overwrite after a newer read; the delayed modal callback and omitted-ID confirmation regressions were also reproduced and rejected. Final focused component/authority tests 29/29; 643 web tests; 738 Worker tests with one existing skip; pinned rules pass.
- Exact extracted callbacks against genuine loopback workerd and migrated synthetic D1: 35/35. Native Playwright 1.66.1 stateful application voyage: 9/9, no failures/skips/retries, no page errors; actual Hono route handlers with migrated in-memory FakeD1, not a real hosted Worker. Moving miss/retry/catch/stow/return preserved the exact occurrence (8 retry frames, 6 flash frames, one stow and correct skip).
- Inspected actual synthetic note captures below: 390 portrait Mac WebKit/WebGL2, 1440 and 1920 Mac Chromium/WebGPU. Existing layout/art unchanged. No physical iPhone, production or GPU performance acceptance claimed.

[390 portrait](note-390.png) · [1440 desktop](note-1440.png) · [1920 desktop](note-1920.png)
