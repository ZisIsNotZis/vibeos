import test from 'node:test';
import assert from 'node:assert/strict';
import { createSharedRuntimeSource, validateAppSpec } from './app-spec.js';

const spec = validateAppSpec({
  version: 1,
  title: 'Read Your Writes Test',
  overview: 'Exercise ordered state reads and writes.',
  visualGuide: 'Simple neutral test fixture.',
  state: {
    schema: {
      type: 'object',
      properties: { draft: { type: 'string' }, items: { type: 'array', items: { type: 'string' } } },
      required: ['draft', 'items'],
      additionalProperties: false
    },
    initial: { draft: '', items: [] }
  },
  routes: [{ path: '/work', label: 'Work', responsibility: 'Read and update test state.' }]
}, 'Read Your Writes Test');

const delay = (milliseconds: number) => new Promise(resolve => setTimeout(resolve, milliseconds));
const clone = <T>(value: T): T => structuredClone(value);

function createBridge(options: { readDelay?: number; writeDelay?: number; failNextWrite?: boolean } = {}) {
  let persisted: { revision: number; state: any } = { revision: 0, state: {} };
  let failNextWrite = options.failNextWrite ?? false;
  let writes = 0;
  const state = {
    async read() {
      const snapshot = clone(persisted);
      await delay(options.readDelay ?? 0);
      return snapshot;
    },
    async write(next: unknown, expectedRevision?: number) {
      await delay(options.writeDelay ?? 0);
      if (failNextWrite) { failNextWrite = false; throw new Error('simulated write failure'); }
      if (expectedRevision !== persisted.revision) throw new Error('App state changed; reload before writing.');
      persisted = { revision: persisted.revision + 1, state: clone(next) };
      writes++;
      return clone(persisted);
    },
    subscribe() { return () => undefined; }
  };
  return { state, snapshot: () => clone(persisted), writes: () => writes, failNext: () => { failNextWrite = true; } };
}

async function boot(route: string, state: ReturnType<typeof createBridge>['state']) {
  let readyListener: (() => void) | undefined;
  const window: any = {
    vibeOS: { state },
    addEventListener(event: string, callback: () => void) {
      assert.equal(event, 'vibeos:ready');
      readyListener = callback;
    }
  };
  new Function('window', createSharedRuntimeSource('app-read-your-writes', spec, route))(window);
  assert.ok(readyListener);
  readyListener!();
  await window.vibeApp.ready;
  return window.vibeApp as {
    get(): Promise<any>;
    update(change: (draft: any) => void): Promise<any>;
  };
}

test('a same-window get issued immediately after update waits for the delayed commit', async () => {
  const bridge = createBridge({ readDelay: 8, writeDelay: 16 });
  const app = await boot('/work', bridge.state);
  const write = app.update(draft => { draft.draft = 'saved before the read'; });
  const read = app.get();
  const state = await read;
  await write;
  assert.equal(state.draft, 'saved before the read');
  assert.equal(bridge.snapshot().state.value.draft, 'saved before the read');
});

test('a failed preceding write rejects the queued get, then a later update and get recover', async () => {
  const bridge = createBridge({ readDelay: 4, writeDelay: 4 });
  const app = await boot('/work', bridge.state);
  bridge.failNext();
  const write = app.update(draft => { draft.draft = 'must fail'; });
  const read = app.get();
  await assert.rejects(write, /simulated write failure/);
  await assert.rejects(read, /simulated write failure/);
  assert.equal(bridge.snapshot().state.value.draft, '');
  assert.deepEqual(await app.get(), { draft: '', items: [] });

  await app.update(draft => { draft.draft = 'recovered'; });
  assert.equal((await app.get()).draft, 'recovered');
  assert.equal(bridge.snapshot().state.value.draft, 'recovered');
});

test('concurrent writers in separate windows still merge through revision conflict retries', async () => {
  const bridge = createBridge({ readDelay: 8, writeDelay: 2 });
  const first = await boot('/work', bridge.state);
  const second = await boot('/work', bridge.state);
  await Promise.all([
    first.update(draft => { draft.draft = 'first window'; }),
    second.update(draft => { draft.items.push('second window'); })
  ]);
  assert.deepEqual(await first.get(), { draft: 'first window', items: ['second window'] });
  assert.deepEqual(bridge.snapshot().state.value, { draft: 'first window', items: ['second window'] });
  assert.equal(bridge.snapshot().revision, 3);
  assert.equal(bridge.writes(), 3);
});

test('awaited update keeps its resolved value and subsequent get behavior', async () => {
  const bridge = createBridge({ readDelay: 2, writeDelay: 2 });
  const app = await boot('/work', bridge.state);
  const result = await app.update(draft => { draft.items.push('awaited'); });
  assert.deepEqual(result, { draft: '', items: ['awaited'] });
  assert.deepEqual(await app.get(), result);
});
