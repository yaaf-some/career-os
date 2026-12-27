import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { readControlPort } from './control-port.mjs';

function fixture() {
  const child = new EventEmitter();
  const pipe = new PassThrough();
  child.stdio = [null, null, null, pipe];
  return { child, pipe };
}
test('actual chunked valid control receipt', async () => {
  const { child, pipe } = fixture();
  const p = readControlPort(child);
  pipe.write('{"event":"listen","socket":"http","');
  pipe.write('port":32123}\n');
  assert.equal(await p, 32123);
  pipe.end();
});
test('malformed control JSON rejects rather than uncaught exception', async () => {
  const { child, pipe } = fixture();
  const p = readControlPort(child);
  pipe.write('{bad}\n');
  await assert.rejects(p, /malformed workerd control receipt/);
  pipe.end();
});
test('invalid listen port fails closed', async () => {
  const { child, pipe } = fixture();
  const p = readControlPort(child);
  pipe.write('{"event":"listen","socket":"http","port":99999}\n');
  await assert.rejects(p, /malformed workerd control receipt/);
  pipe.end();
});
test('closed control before listen fails', async () => {
  const { child, pipe } = fixture();
  const p = readControlPort(child);
  pipe.end();
  await assert.rejects(p, /ended before listen/);
});
