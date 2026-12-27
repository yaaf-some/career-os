/** Native scene-component lifecycle, without gameplay authority. A disabled component may retain
 * its decoded resources; release ends the identity generation and a late load must dispose itself. */
export type SceneComponent = { attach: () => void; detach: () => void; dispose: () => void };
type Factory = (signal: AbortSignal) => Promise<SceneComponent>;
type Entry = {
  load: Factory;
  enabled: boolean;
  attached: boolean;
  controller: AbortController;
  component: SceneComponent | null;
  pending: Promise<void> | null;
};

export class SceneRegistry {
  private entries = new Map<string, Entry>();
  private closed = false;
  register(id: string, load: Factory) {
    if (this.closed || !id || this.entries.has(id))
      throw Error(`Scene component already registered or closed: ${id}`);
    this.entries.set(id, {
      load,
      enabled: false,
      attached: false,
      controller: new AbortController(),
      component: null,
      pending: null,
    });
  }
  private get(id: string) {
    const entry = this.entries.get(id);
    if (!entry) throw Error(`Unknown scene component: ${id}`);
    return entry;
  }
  private attach(entry: Entry) {
    if (!entry.component || !entry.enabled || entry.attached) return;
    entry.component.attach();
    entry.attached = true;
  }
  enable(id: string): Promise<void> {
    const entry = this.get(id);
    entry.enabled = true;
    if (entry.component) {
      this.attach(entry);
      return Promise.resolve();
    }
    if (entry.pending) return entry.pending;
    const current = () => !this.closed && this.entries.get(id) === entry;
    const pending = Promise.resolve()
      .then(() => {
        entry.controller.signal.throwIfAborted();
        return entry.load(entry.controller.signal);
      })
      .then((component) => {
        if (!current()) {
          component.dispose();
          return;
        }
        entry.component = component;
        try {
          this.attach(entry);
        } catch (error) {
          // Attach may have created some native state; the component's disposal owns that cleanup.
          entry.component = null;
          component.dispose();
          throw error;
        }
      })
      .catch((error: unknown) => {
        if (current()) throw error;
      })
      .finally(() => {
        entry.pending = null;
      });
    entry.pending = pending;
    return pending;
  }
  disable(id: string) {
    const entry = this.get(id);
    entry.enabled = false;
    if (!entry.attached || !entry.component) return;
    entry.attached = false;
    entry.component.detach();
  }
  release(id: string) {
    const entry = this.get(id);
    this.entries.delete(id);
    entry.controller.abort();
    try {
      if (entry.attached) entry.component?.detach();
    } finally {
      entry.component?.dispose();
    }
  }
  dispose() {
    if (this.closed) return;
    this.closed = true;
    for (const id of [...this.entries.keys()]) this.release(id);
  }
}
