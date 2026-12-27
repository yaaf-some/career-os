import manifest from '@career-os/assets/manifest.json';

export type SceneAssetId = keyof typeof manifest.assets;
type Entry = {
  controller: AbortController;
  ready: Promise<Uint8Array<ArrayBuffer>>;
  refs: number;
  bytes: number;
};
export type SceneAssetLease = { ready: Promise<Uint8Array<ArrayBuffer>>; release: () => void };
const released = () => new DOMException('Scene asset lease released', 'AbortError');

/** A scene's small, manifest-bounded source cache. Decoders borrow independent verified byte copies; GPU resources
 * belong to the scene attachment, not this pool. No network or allocations in the render loop. */
export class SceneAssetPool {
  private readonly entries = new Map<SceneAssetId, Entry>();
  private closed = false;
  constructor(private readonly fetcher: typeof fetch = (input, init) => globalThis.fetch(input, init)) {}

  private async load(id: SceneAssetId, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
    const spec = manifest.assets[id].export;
    const url = `/models/${spec.file.split('/').pop()}`;
    const response = await this.fetcher(url, { signal });
    if (!response.ok) throw Error(`${id}: HTTP ${response.status}`);
    // The expected size comes from the reviewed manifest, not a response header. Never accumulate
    // an oversized body. The production origin and loopback dev are secure contexts (WebCrypto).
    const reader = response.body?.getReader();
    if (!reader) throw Error(`${id}: missing model body`);
    const bytes = new Uint8Array(spec.bytes);
    let offset = 0;
    try {
      for (;;) {
        signal.throwIfAborted();
        const { value, done } = await reader.read();
        if (done) break;
        if (!value || offset + value.byteLength > bytes.byteLength) throw Error(`${id}: size mismatch`);
        bytes.set(value, offset);
        offset += value.byteLength;
      }
      if (offset !== bytes.byteLength) throw Error(`${id}: size mismatch`);
    } catch (error) {
      await reader.cancel().catch(() => undefined);
      throw error;
    } finally {
      reader.releaseLock();
    }
    signal.throwIfAborted();
    if (!globalThis.crypto?.subtle) throw Error(`${id}: secure context required for model verification`);
    const digest = await crypto.subtle.digest('SHA-256', bytes.buffer);
    const hash = Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, '0')).join('');
    signal.throwIfAborted();
    if (hash !== spec.sha256) throw Error(`${id}: digest mismatch`);
    return bytes;
  }

  acquire(id: SceneAssetId): SceneAssetLease {
    if (this.closed) throw released();
    let entry = this.entries.get(id);
    if (!entry) {
      const controller = new AbortController();
      const current: Entry = { controller, ready: Promise.resolve(new Uint8Array()), refs: 0, bytes: 0 };
      current.ready = this.load(id, controller.signal)
        .then((bytes) => {
          current.bytes = bytes.byteLength;
          return bytes;
        })
        .catch((error: unknown) => {
          if (this.entries.get(id) === current) this.entries.delete(id);
          throw error;
        });
      this.entries.set(id, current);
      entry = current;
    }
    const borrowed = entry;
    borrowed.refs++;
    let returned = false;
    return {
      ready: borrowed.ready.then((bytes) => {
        if (returned || this.closed) throw released();
        return bytes.slice();
      }),
      release: () => {
        if (returned) return;
        returned = true;
        borrowed.refs--;
        // Completed source stays warm for another loader this scene; an abandoned pending fetch
        // is cancelled only if no other lease still needs it.
        if (!borrowed.refs && !borrowed.bytes && this.entries.get(id) === borrowed) {
          this.entries.delete(id);
          borrowed.controller.abort();
        }
      },
    };
  }

  inspect() {
    let leases = 0,
      bytes = 0;
    for (const entry of this.entries.values()) {
      leases += entry.refs;
      bytes += entry.bytes;
    }
    return { sources: this.entries.size, leases, bytes };
  }

  dispose() {
    if (this.closed) return;
    this.closed = true;
    for (const entry of this.entries.values()) entry.controller.abort();
    this.entries.clear();
  }
}

/** Existing builders can still be called alone by tests/tools. A live scene supplies its own pool. */
export async function withSceneAssets<T>(
  ids: readonly SceneAssetId[],
  build: (bytes: Uint8Array<ArrayBuffer>[]) => T | Promise<T>,
  pool?: SceneAssetPool,
  signal?: AbortSignal,
): Promise<T> {
  const owner = pool ?? new SceneAssetPool();
  const leases: SceneAssetLease[] = [];
  const release = () => {
    for (const lease of leases) lease.release();
  };
  try {
    signal?.throwIfAborted();
    signal?.addEventListener('abort', release, { once: true });
    for (const id of ids) leases.push(owner.acquire(id));
    const bytes = await Promise.all(leases.map((lease) => lease.ready));
    signal?.throwIfAborted();
    return await build(bytes);
  } finally {
    signal?.removeEventListener('abort', release);
    release();
    if (!pool) owner.dispose();
  }
}
