import { configure } from '@testing-library/react';

// findBy* and waitFor wait 1 s by default. A lazy route (the sea, the sheet) can take longer
// than that on a busy CI runner or a loaded Mac, and the tests then fail on timing, not logic
// (addjob "opens on the sea" blocked a Deploy on 2026-12-13). A test that is wrong still fails,
// only later; the 20 s testTimeout in vitest.config.ts still bounds the whole test.
configure({ asyncUtilTimeout: 10_000 });
