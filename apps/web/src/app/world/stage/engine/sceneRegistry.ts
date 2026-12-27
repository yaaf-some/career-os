/** Execute every cleanup even when one native resource reports an error. */
export function cleanupAll(actions: readonly (() => void)[]) {
  const errors: unknown[] = [];
  for (const action of actions) {
    try {
      action();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length) throw new AggregateError(errors, 'Scene cleanup failed');
}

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
    const component = entry.component;
    try {
      component.attach();
      entry.attached = true;
    } catch (error) {
      entry.enabled = false;
      entry.component = null;
      // A partial attach can occur on both first enable and warm re-enable.
      cleanupAll([
        () => {
          throw error;
        },
        () => component.detach(),
        () => component.dispose(),
      ]);
    }
  }
  enable(id: string): Promise<void> {
    const entry = this.get(id);
    entry.enabled = true;
    if (entry.component) {
      try {
        this.attach(entry);
        return Promise.resolve();
      } catch (error) {
        return Promise.reject(error);
      }
    }
    if (entry.pending) return entry.pending;
    const current = () => !this.closed && this.entries.get(id) === entry;
    const pending = Promise.resolve()
      .then(() => {
        entry.controller.signal.throwIfAborted();
        return entry.load(entry.controller.signal);
      })
      .catch((error: unknown) => {
        if (current()) throw error;
        return null;
      })
      .then((component) => {
        if (!component) return;
        if (!current()) {
          component.dispose();
          return;
        }
        entry.component = component;
        this.attach(entry);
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
    const component = entry.component;
    try {
      component.detach();
    } catch (error) {
      entry.component = null;
      cleanupAll([
        () => {
          throw error;
        },
        () => component.dispose(),
      ]);
    }
  }
  release(id: string) {
    const entry = this.get(id);
    this.entries.delete(id);
    entry.enabled = false;
    entry.controller.abort();
    cleanupAll([
      () => {
        if (entry.attached) entry.component?.detach();
      },
      () => entry.component?.dispose(),
    ]);
  }
  dispose() {
    if (this.closed) return;
    this.closed = true;
    cleanupAll([...this.entries.keys()].map((id) => () => this.release(id)));
  }
}
