import test from 'node:test';
import assert from 'node:assert/strict';
import type { AgentTask, RuntimeEvent, SurfaceState } from '@vibeos/shared';
import { OperatingSystemRuntime, type AgentAdapter } from './runtime.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

class FakeAgent implements AgentAdapter { tasks: AgentTask[] = []; async fulfill(task: AgentTask) { this.tasks.push(task); return { ok: true as const, capability: 'editor' }; } }
class QuestionAgent extends FakeAgent { answers: string[] = []; async fulfill(task: AgentTask) { this.tasks.push(task); return { ok: true as const, capability: task.capability, result: { status: 'needs_input' as const, summary: 'Need a choice.', questionId: 'question-12345678', question: { kind: 'text' as const, title: 'Name', message: 'Choose a name.', multiline: false } } }; } async resume(questionId: string, answer: string) { this.answers.push(`${questionId}:${answer}`); return { ok: true as const, capability: 'resumed', result: { status: 'ready' as const, summary: 'Completed.', statePatches: [] } }; } }
class DelayedAgent extends FakeAgent { async fulfill(task: AgentTask) { this.tasks.push(task); await new Promise(resolve => setTimeout(resolve, 20)); return { ok: true as const, capability: task.capability }; } }
class MemoryStore { value: any; constructor(public root?: string) {} load() { return this.value ?? { windows: [], operations: [], notifications: [], apps: [], surfaces: [], settings: { model: 'terra', useGhPrefix: false, reasoning: 'high', effort: 'quality', search: 'none' } }; } save(snapshot: any) { this.value = structuredClone(snapshot); } }
test('recovers interrupted operations instead of exposing them as active after restart', () => {
  const store = new MemoryStore();
  store.value = { windows: [], operations: [{ id: 'op-old', intent: { type: 'open_app', appId: 'calculator' }, state: 'pending' }], notifications: [], apps: [], surfaces: [], settings: { model: 'terra', useGhPrefix: false, reasoning: 'high', effort: 'quality', search: 'none' } };
  const runtime = new OperatingSystemRuntime(new FakeAgent(), { send() {} }, store);
  assert.equal(runtime.snapshot().operations[0]?.state, 'cancelled');
  assert.match(runtime.snapshot().operations[0]?.message ?? '', /Interrupted/);
});
test('keeps a failed surface visible and retries on the same route', async () => {
  const appId = 'app-surface-retry-test';
  const store = new MemoryStore();
  const statuses: SurfaceState[] = [];
  let attempts = 0;
  const agent: AgentAdapter = {
    async fulfill(task) {
      if (++attempts === 1) return { ok: false, message: 'Could not make the surface.' };
      return { ok: true, capability: task.capability };
    }
  };
  const port = { send(event: RuntimeEvent) { if (event.type === 'surface') statuses.push(event.surface.status); } };
  const runtime = new OperatingSystemRuntime(agent, port, store);
  const original = await runtime.dispatch({ type: 'open_app', appId });
  assert.equal(original.state, 'failed');
  assert.equal(original.message, 'Could not make the surface.');
  assert.deepEqual(statuses, ['generating', 'failed']);
  const failed = runtime.snapshot().surfaces.find(surface => surface.appId === appId);
  assert.equal(failed?.status, 'failed');

  // A subsequent page load, even after a server restart, sees the same failure.
  const restarted = new OperatingSystemRuntime(agent, port, store);
  assert.equal(restarted.snapshot().surfaces.find(surface => surface.appId === appId)?.status, 'failed');
  const retry = await restarted.dispatch({ type: 'open_surface', appId, route: '/' });
  assert.equal(retry.state, 'ready');
  assert.deepEqual(statuses, ['generating', 'failed', 'generating', 'ready']);
  const matching = restarted.snapshot().surfaces.filter(surface => surface.appId === appId);
  assert.equal(matching.length, 1);
  assert.equal(matching[0]?.id, failed?.id);
  assert.equal(matching[0]?.status, 'ready');
});
test('recovers an interrupted surface as failed when there is no published artifact', () => {
  const store = new MemoryStore();
  const appId = 'app-interrupted-surface-test';
  store.value = { ...store.load(), surfaces: [{ id: 'surface-42', appId, route: '/', title: 'Interrupted', status: 'generating', content: { heading: 'Loading', body: 'Please wait.', controls: [] } }] };
  const runtime = new OperatingSystemRuntime(new FakeAgent(), { send() {} }, store);
  assert.equal(runtime.snapshot().surfaces.find(surface => surface.appId === appId)?.status, 'failed');
});
test('compacts recovered operation history, keeps window updates transient, and continues IDs after restart', async () => {
  const store = new MemoryStore();
  store.value = {
    windows: [{ id: 'window-900', appId: 'assistant', title: 'Assistant', route: '/', state: 'normal', focused: true, position: { x: 120, y: 72 }, size: { width: 760, height: 500 } }],
    operations: Array.from({ length: 750 }, (_, index) => ({ id: `op-${index + 1}`, intent: { type: 'focus_window', windowId: 'window-900' }, state: 'ready' })),
    notifications: [], apps: [], surfaces: [], settings: { model: 'terra', useGhPrefix: false, reasoning: 'high', effort: 'quality', search: 'none' }
  };
  const runtime = new OperatingSystemRuntime(new FakeAgent(), { send() {} }, store);
  assert.equal(runtime.snapshot().operations.length, 100);
  await runtime.dispatch({ type: 'focus_window', windowId: 'window-900' });
  await runtime.dispatch({ type: 'move_window', windowId: 'window-900', x: 240, y: 160 });
  assert.equal(runtime.snapshot().operations.length, 100);
  const operation = await runtime.dispatch({ type: 'open_app', appId: 'assistant' });
  assert.equal(Number(operation.id.slice(3)) > 900, true);
});
test('opens an app generically and focuses the new window', async () => {
  const events: RuntimeEvent[] = []; const runtime = new OperatingSystemRuntime(new FakeAgent(), { send: e => events.push(e) });
  const operation = await runtime.dispatch({ type: 'open_app', appId: 'calculator' });
  assert.equal(operation.state, 'ready'); assert.equal(runtime.snapshot().windows[0]?.appId, 'calculator');
  assert.equal(runtime.snapshot().windows[0]?.focused, true); assert.equal(events.at(-1)?.type, 'operation');
});
test('does not broadcast a snapshot when the already focused window is clicked again', async () => {
  const events: RuntimeEvent[] = []; const runtime = new OperatingSystemRuntime(new FakeAgent(), { send: event => events.push(event) });
  await runtime.dispatch({ type: 'open_app', appId: 'calculator' }); events.length = 0;
  await runtime.dispatch({ type: 'focus_window', windowId: runtime.snapshot().windows[0]!.id });
  assert.equal(events.some(event => event.type === 'snapshot'), false);
});
test('opens the App Shop root surface immediately', async () => {
  const agent = new FakeAgent(); const runtime = new OperatingSystemRuntime(agent, { send() {} });
  const operation = await runtime.dispatch({ type: 'open_surface', appId: 'shop', route: '/' });
  assert.equal(operation.state, 'ready');
  assert.equal(runtime.snapshot().windows[0]?.appId, 'shop');
  assert.equal(runtime.snapshot().surfaces.find(surface => surface.appId === 'shop' && surface.route === '/')?.status, 'ready');
  assert.equal(agent.tasks.length, 0);
});
test('loads a cached recursive child surface with its real content', async () => {
  const runtime = new OperatingSystemRuntime(new FakeAgent(), { send() {} });
  const operation = await runtime.dispatch({ type: 'open_surface', appId: 'app-tetris', route: '/play' });
  const surface = runtime.snapshot().surfaces.find(item => item.appId === 'app-tetris' && item.route === '/play');
  assert.equal(operation.state, 'ready');
  assert.equal(surface?.content.heading, 'Tetris — Play');
  assert.notEqual(surface?.content.body, 'A world imagined for app-tetris at /play.');
});
test('opens the browser root surface immediately', async () => {
  const agent = new FakeAgent(); const runtime = new OperatingSystemRuntime(agent, { send() {} });
  const operation = await runtime.dispatch({ type: 'open_surface', appId: 'browser', route: '/' });
  assert.equal(operation.state, 'ready');
  assert.equal(runtime.snapshot().windows[0]?.appId, 'browser');
  assert.equal(runtime.snapshot().surfaces.find(surface => surface.appId === 'browser' && surface.route === '/')?.status, 'ready');
  assert.equal(agent.tasks.length, 0);
});
test('hydrates durable cached surfaces when persisted runtime surfaces are empty', () => {
  const store = new MemoryStore();
  store.value = { windows: [], operations: [], notifications: [], apps: [], surfaces: [], settings: { model: 'terra', useGhPrefix: false, reasoning: 'high', effort: 'quality', search: 'none' } };
  const runtime = new OperatingSystemRuntime(new FakeAgent(), { send() {} }, store);
  assert.equal(runtime.snapshot().surfaces.some(surface => surface.appId === 'browser' && surface.route === '/'), true);
  assert.equal(runtime.snapshot().surfaces.some(surface => surface.appId === 'app-firefox' && surface.route === '/google.com'), true);
});
test('browser-like apps reuse cached Google and Baidu destinations', async () => {
  const runtime = new OperatingSystemRuntime(new FakeAgent(), { send() {} });
  await runtime.dispatch({ type: 'navigate_browser', appId: 'app-firefox', url: 'google.com' });
  const google = runtime.snapshot().surfaces.find(surface => surface.appId === 'app-firefox' && surface.route === '/google.com');
  assert.equal(google?.status, 'ready');
  assert.equal(google?.content.heading, 'Google');
  await runtime.dispatch({ type: 'navigate_browser', appId: 'app-firefox', url: 'baidu.com' });
  const baidu = runtime.snapshot().surfaces.find(surface => surface.appId === 'app-firefox' && surface.route === '/baidu.com');
  assert.equal(baidu?.status, 'ready');
  assert.equal(baidu?.content.heading, '百度一下');
});
test('reuses a generated destination route and its nested entrypoint', async () => {
  const agent = new FakeAgent(); const runtime = new OperatingSystemRuntime(agent, { send() {} });
  await runtime.dispatch({ type: 'open_surface', appId: 'browser', route: '/google.com' });
  const google = runtime.snapshot().surfaces.find(item => item.appId === 'browser' && item.route === '/google.com')!;
  await runtime.dispatch({ type: 'navigate_browser', appId: 'browser', url: 'bestprogramminglanguage', mode: 'destination' });
  const result = runtime.snapshot().surfaces.find(item => item.appId === 'browser' && item.route === '/bestprogramminglanguage');
  assert.equal(result?.entry, 'children/bestprogramminglanguage/entry.html');
  assert.equal(agent.tasks.length, 0);
});
test('Google search opens a results route instead of a matching destination route', async () => {
  const agent = new FakeAgent(); const runtime = new OperatingSystemRuntime(agent, { send() {} });
  await runtime.dispatch({ type: 'open_surface', appId: 'browser', route: '/google.com' });
  const google = runtime.snapshot().surfaces.find(item => item.appId === 'browser' && item.route === '/google.com')!;
  await runtime.dispatch({ type: 'activate_control', appId: 'browser', surfaceId: google.id, controlId: 'search-submit', input: { search: '沈阳芯源微实时ERP系统' } });
  assert.equal(runtime.snapshot().windows[0]?.route, '/google.com/search?q=沈阳芯源微实时ERP系统');
  assert.equal(((agent.tasks.at(-1)?.input as { original?: { source?: { mode?: string } } }).original?.source?.mode), 'search_results');
  assert.equal(agent.tasks.at(-1)?.capability, 'surface:browser:/google.com/search?q=沈阳芯源微实时ERP系统');
});
test('preserves Unicode browser search routes', async () => {
  const runtime = new OperatingSystemRuntime(new FakeAgent(), { send() {} });
  await runtime.dispatch({ type: 'navigate', target: '沈阳芯源微实时ERP系统' });
  assert.equal(runtime.snapshot().windows[0]?.route, '/沈阳芯源微实时ERP系统');
});
test('closes a window through the runtime interface', async () => {
  const runtime = new OperatingSystemRuntime(new FakeAgent(), { send() {} });
  await runtime.dispatch({ type: 'open_app', appId: 'calculator' }); const window = runtime.snapshot().windows[0]!;
  await runtime.dispatch({ type: 'close_window', windowId: window.id }); assert.equal(runtime.snapshot().windows.length, 0);
});
test('keeps the initial app route when reopening after navigating to a child surface', async () => {
  const runtime = new OperatingSystemRuntime(new FakeAgent(), { send() {} });
  await runtime.dispatch({ type: 'open_surface', appId: 'app-tetris', route: '/play' });
  await runtime.dispatch({ type: 'open_surface', appId: 'app-tetris', route: '/play/explore' });
  const window = runtime.snapshot().windows.at(-1)!;
  assert.equal(window.route, '/play/explore');
  await runtime.dispatch({ type: 'close_window', windowId: window.id });
  await runtime.dispatch({ type: 'open_app', appId: 'app-tetris' });
  assert.equal(runtime.snapshot().windows.at(-1)?.route, '/');
});
test('navigates within an app window instead of opening another window', async () => {
  const runtime = new OperatingSystemRuntime(new FakeAgent(), { send() {} });
  await runtime.dispatch({ type: 'open_app', appId: 'app-tetris' });
  await runtime.dispatch({ type: 'open_surface', appId: 'app-tetris', route: '/play' });
  assert.equal(runtime.snapshot().windows.length, 1);
  assert.equal(runtime.snapshot().windows[0]?.route, '/play');
});
test('keeps exact app routes through parent return, close and reopen while passing one root request only', async () => {
  const appId = 'app-route-context-test';
  const agent = new FakeAgent();
  const store = new MemoryStore();
  const runtime = new OperatingSystemRuntime(agent, { send() {} }, store);
  await runtime.dispatch({ type: 'open_surface', appId, route: '/', userRequest: 'Create a notebook with a searchable archive and editable notes.' });
  await runtime.dispatch({ type: 'open_surface', appId, route: '/archive' });
  assert.equal(runtime.snapshot().windows.find(window => window.appId === appId)?.route, '/archive');
  assert.equal((agent.tasks[0]?.input as any).original.source.userRequest, 'Create a notebook with a searchable archive and editable notes.');
  assert.equal((agent.tasks[1]?.input as any).original.source.userRequest, undefined);
  await runtime.dispatch({ type: 'navigate_browser', appId, url: '/' });
  assert.equal(runtime.snapshot().windows.find(window => window.appId === appId)?.route, '/');
  assert.equal(runtime.snapshot().surfaces.filter(surface => surface.appId === appId).length, 2);
  const windowId = runtime.snapshot().windows.find(window => window.appId === appId)!.id;
  await runtime.dispatch({ type: 'close_window', windowId });
  await runtime.dispatch({ type: 'open_app', appId });
  assert.equal(runtime.snapshot().windows.find(window => window.appId === appId)?.route, '/');
});
test('window geometry operations update the runtime model', async () => {
  const runtime = new OperatingSystemRuntime(new FakeAgent(), { send() {} });
  await runtime.dispatch({ type: 'open_app', appId: 'app-tetris' }); const id = runtime.snapshot().windows[0]!.id;
  await runtime.dispatch({ type: 'move_window', windowId: id, x: 220, y: 120 });
  await runtime.dispatch({ type: 'resize_window', windowId: id, width: 900, height: 620 });
  await runtime.dispatch({ type: 'maximize_window', windowId: id });
  assert.deepEqual(runtime.snapshot().windows[0], { ...runtime.snapshot().windows[0], state: 'maximized', position: { x: 220, y: 120 }, size: { width: 900, height: 620 } });
});
test('control activation follows the generated control intent instead of fabricating a route', async () => {
  const runtime = new OperatingSystemRuntime(new FakeAgent(), { send() {} });
  await runtime.dispatch({ type: 'open_surface', appId: 'app-tetris', route: '/play' });
  const surface = runtime.snapshot().surfaces.find(item => item.appId === 'app-tetris' && item.route === '/play')!;
  const start = surface.content.controls.find(control => control.id === 'start')!;
  await runtime.dispatch({ type: 'activate_control', appId: 'app-tetris', surfaceId: surface.id, controlId: start.id });
  assert.equal(runtime.snapshot().windows.length, 1);
  assert.equal(runtime.snapshot().windows[0]?.route, '/play/game');
});
test('installs an arbitrary app without generating it', async () => {
  const runtime = new OperatingSystemRuntime(new FakeAgent(), { send() {} });
  await runtime.dispatch({ type: 'install_app', app: { id: 'app-music', name: 'Music Studio', description: 'A studio', icon: 'music' } });
  assert.equal(runtime.snapshot().apps.find(app => app.id === 'app-music')?.status, 'placeholder');
});
test('app install is visible as a launcher-ready placeholder', async () => {
  const runtime = new OperatingSystemRuntime(new FakeAgent(), { send() {} });
  await runtime.dispatch({ type: 'install_app', app: { id: 'app-tetris', name: 'Tetris', description: 'A falling-block game', icon: 'sparkles' } });
  const app = runtime.snapshot().apps.find(item => item.id === 'app-tetris');
  assert.deepEqual({ name: app?.name, installed: app?.installed, status: app?.status }, { name: 'Tetris', installed: true, status: 'placeholder' });
});
test('app installation requests a generated identity artifact', async () => {
  const agent = new FakeAgent(); const runtime = new OperatingSystemRuntime(agent, { send() {} });
  await runtime.dispatch({ type: 'install_app', app: { id: 'app-poetry', name: 'Poetry House', description: 'A writing space', icon: '', category: 'Creative' } });
  assert.equal(agent.tasks.at(-1)?.capability, 'app:identity');
  assert.match(agent.tasks.at(-1)?.target ?? '', /world\/apps\/app-poetry$/);
});
test('fulfills an unavailable capability then resumes the original operation', async () => {
  const agent = new FakeAgent(); const runtime = new OperatingSystemRuntime(agent, { send() {} });
  const operation = await runtime.dispatch({ type: 'open_file', path: '/notes/today.txt' });
  assert.equal(operation.state, 'ready'); assert.equal(agent.tasks[0]?.intent.type, 'open_file'); assert.equal(runtime.snapshot().windows.length, 0);
});
test('sends an Assistant repair request with runtime context to the isolated app subtree', async () => {
  const agent = new FakeAgent(); const runtime = new OperatingSystemRuntime(agent, { send() {} });
  const operation = await runtime.dispatch({ type: 'assistant_request', message: 'The Tetris icon is missing.', context: { nodeId: 'app-tetris', windowId: 'window-7' } });
  assert.equal(operation.state, 'ready');
  assert.equal(agent.tasks[0]?.capability, 'repair:app-tetris');
  assert.match(agent.tasks[0]?.target ?? '', /world\/apps\/app-tetris$/);
  assert.equal(agent.tasks[0]?.input && (agent.tasks[0].input as { message: string }).message, 'The Tetris icon is missing.');
  assert.equal((agent.tasks[0]?.input as { context: { nodeId?: string } }).context.nodeId, 'app-tetris');
  assert.equal(typeof (agent.tasks[0]?.input as { context: { recentLog?: string } }).context.recentLog, 'string');
});
test('passes open-ended parent context to generated-world work', async () => {
  const agent = new FakeAgent(); const runtime = new OperatingSystemRuntime(agent, { send() {} });
  await runtime.dispatch({ type: 'open_surface', appId: 'app-future', route: '/new' });
  assert.equal(agent.tasks.at(-1)?.context?.acceptance?.includes('primary user action is usable'), true);
  assert.equal(Array.isArray(agent.tasks.at(-1)?.context?.existingFiles), true);
});
test('generated bridge keeps storage in the calling app namespace and returns a correlated result', async () => {
  const root = mkdtempSync(join(tmpdir(), 'vibeos-storage-test-'));
  try {
    const events: RuntimeEvent[] = []; const runtime = new OperatingSystemRuntime(new FakeAgent(), { send: event => events.push(event) }, new MemoryStore(root));
    await runtime.dispatch({ type: 'bridge_request', requestId: 'request-1', appId: 'app-tetris', operation: { type: 'storage.write', key: 'score', value: 42 } });
    await runtime.dispatch({ type: 'bridge_request', requestId: 'request-2', appId: 'app-tetris', operation: { type: 'storage.read', key: 'score' } });
    assert.deepEqual(events.find(event => event.type === 'bridge_result' && event.requestId === 'request-2'), { type: 'bridge_result', requestId: 'request-2', ok: true, value: 42 });
  } finally { rmSync(root, { recursive: true, force: true }); }
});
test('generated apps can show bounded, transient OS notifications', async () => {
  const events: RuntimeEvent[] = []; const runtime = new OperatingSystemRuntime(new FakeAgent(), { send: event => events.push(event) });
  const result = await runtime.dispatch({ type: 'bridge_request', requestId: 'notify-1', appId: 'app-tetris', operation: { type: 'notify', message: 'Five', level: 'success', timeoutMs: 5000 } });
  assert.equal(result.state, 'ready');
  assert.deepEqual(events.find(event => event.type === 'notification'), { type: 'notification', message: 'Five', level: 'success', timeoutMs: 5000 });
  const rejected = await runtime.dispatch({ type: 'bridge_request', requestId: 'notify-2', appId: 'app-tetris', operation: { type: 'notify', message: '   ' } });
  assert.equal(rejected.state, 'failed');
});
test('generated bridge binds navigation and dispatched app operations to the calling app', async () => {
  const runtime = new OperatingSystemRuntime(new FakeAgent(), { send() {} });
  await runtime.dispatch({ type: 'bridge_request', requestId: 'navigate', appId: 'app-firefox', operation: { type: 'navigate', url: 'google.com' } });
  assert.equal(runtime.snapshot().windows.at(-1)?.appId, 'app-firefox');
  assert.equal(runtime.snapshot().windows.at(-1)?.route, '/google.com');
  const rejected = await runtime.dispatch({ type: 'bridge_request', requestId: 'spoof', appId: 'app-firefox', operation: { type: 'dispatch', intent: { type: 'open_surface', appId: 'browser', route: '/baidu.com' } } });
  assert.equal(rejected.state, 'failed');
});
test('generated apps can request generic AI work and emit world changes', async () => {
  const agent = new FakeAgent(); const events: RuntimeEvent[] = []; const runtime = new OperatingSystemRuntime(agent, { send: event => events.push(event) });
  const result = await runtime.dispatch({ type: 'bridge_request', requestId: 'ai-1', appId: 'app-editor', operation: { type: 'ai.command', command: 'Create a child note', scope: 'app', context: { selection: 'hello' }, output: 'generate' } });
  assert.equal(result.state, 'ready'); assert.equal(agent.tasks.at(-1)?.capability, 'ai:command:app-editor'); assert.equal(events.some(event => event.type === 'world_changed' && event.apps.includes('app-editor')), true);
});
test('holds a generic agent question and resumes the same worker on answer', async () => {
  const agent = new QuestionAgent(); const events: RuntimeEvent[] = []; const runtime = new OperatingSystemRuntime(agent, { send: event => events.push(event) });
  await runtime.dispatch({ type: 'bridge_request', requestId: 'question-bridge', appId: 'app-editor', operation: { type: 'ai.command', command: 'Rename it', scope: 'app' } });
  const question = events.find((event): event is Extract<RuntimeEvent, { type: 'agent_question' }> => event.type === 'agent_question');
  assert.equal(question?.questionId, 'question-12345678');
  const answer = await runtime.dispatch({ type: 'answer_agent_question', questionId: 'question-12345678', answer: 'hello.py' });
  assert.equal(answer.state, 'ready'); assert.deepEqual(agent.answers, ['question-12345678:hello.py']);
});
test('settings default to quality and none, update, persist, and reach generation', async () => {
  const agent = new FakeAgent(); const store = new MemoryStore(); const runtime = new OperatingSystemRuntime(agent, { send() {} }, store);
  assert.deepEqual(runtime.snapshot().settings, { model: 'terra', useGhPrefix: false, reasoning: 'high', effort: 'quality', search: 'none', generationAccess: { knowledge: 'off', assets: 'off', code: 'off', packages: 'off' }, generationVisibility: 'completion', appearance: { mode: 'dark', backgroundMode: 'fill', autoHideChromeOnMaximize: false, dockPosition: 'bottom', uiTypeface: 'modern', monoTypeface: 'modern', displayScale: 'default' } });
  await runtime.dispatch({ type: 'set_setting', key: 'effort', value: 'ultra' });
  await runtime.dispatch({ type: 'set_setting', key: 'search', value: 'online_info' });
  await runtime.dispatch({ type: 'set_setting', key: 'generationVisibility', value: 'tools' });
  assert.deepEqual(runtime.snapshot().settings, { model: 'terra', useGhPrefix: false, reasoning: 'high', effort: 'ultra', search: 'online_info', generationAccess: { knowledge: 'recommended', assets: 'off', code: 'off', packages: 'off' }, generationVisibility: 'tools', appearance: { mode: 'dark', backgroundMode: 'fill', autoHideChromeOnMaximize: false, dockPosition: 'bottom', uiTypeface: 'modern', monoTypeface: 'modern', displayScale: 'default' } });
  const restored = new OperatingSystemRuntime(agent, { send() {} }, store);
  assert.deepEqual(restored.snapshot().settings, { model: 'terra', useGhPrefix: false, reasoning: 'high', effort: 'ultra', search: 'online_info', generationAccess: { knowledge: 'recommended', assets: 'off', code: 'off', packages: 'off' }, generationVisibility: 'tools', appearance: { mode: 'dark', backgroundMode: 'fill', autoHideChromeOnMaximize: false, dockPosition: 'bottom', uiTypeface: 'modern', monoTypeface: 'modern', displayScale: 'default' } });
  await restored.dispatch({ type: 'open_surface', appId: 'app-future', route: '/settings-check' });
  assert.deepEqual(agent.tasks.at(-1)?.context?.settings, { model: 'terra', useGhPrefix: false, reasoning: 'high', effort: 'ultra', search: 'online_info', generationAccess: { knowledge: 'recommended', assets: 'off', code: 'off', packages: 'off' }, generationVisibility: 'tools', appearance: { mode: 'dark', backgroundMode: 'fill', autoHideChromeOnMaximize: false, dockPosition: 'bottom', uiTypeface: 'modern', monoTypeface: 'modern', displayScale: 'default' } });
});
test('gh model prefix is independently toggleable and persistent', async () => {
  const store = new MemoryStore(); const agent = new FakeAgent(); const runtime = new OperatingSystemRuntime(agent, { send() {} }, store);
  assert.equal(runtime.snapshot().settings.useGhPrefix, false);
  await runtime.dispatch({ type: 'set_setting', key: 'useGhPrefix', value: true });
  assert.equal(runtime.snapshot().settings.useGhPrefix, true);
  const restored = new OperatingSystemRuntime(agent, { send() {} }, store);
  assert.equal(restored.snapshot().settings.useGhPrefix, true);
  await restored.dispatch({ type: 'set_setting', key: 'useGhPrefix', value: false });
  assert.equal(new OperatingSystemRuntime(agent, { send() {} }, store).snapshot().settings.useGhPrefix, false);
});

test('resource-specific generation access defaults, persists, and reaches generation', async () => {
  const agent = new FakeAgent(); const store = new MemoryStore(); const runtime = new OperatingSystemRuntime(agent, { send() {} }, store);
  assert.deepEqual((runtime.snapshot().settings as any).generationAccess, { knowledge: 'off', assets: 'off', code: 'off', packages: 'off' });
  const access = { knowledge: 'recommended', assets: 'allowed', code: 'off', packages: 'allowed' };
  await runtime.dispatch({ type: 'set_setting', key: 'generationAccess', value: access } as any);
  assert.deepEqual((runtime.snapshot().settings as any).generationAccess, access);
  assert.deepEqual(new OperatingSystemRuntime(agent, { send() {} }, store).snapshot().settings.generationAccess, access);
  await runtime.dispatch({ type: 'open_surface', appId: 'app-future', route: '/access-policy' });
  assert.deepEqual((agent.tasks.at(-1)?.context?.settings as any)?.generationAccess, access);
});

test('rapid access changes merge independently and reject unknown resources', async () => {
  const store = new MemoryStore();
  const runtime = new OperatingSystemRuntime(new FakeAgent(), { send() {} }, store);
  await Promise.all([
    runtime.dispatch({ type: 'set_generation_access', resource: 'knowledge', value: 'recommended' }),
    runtime.dispatch({ type: 'set_generation_access', resource: 'assets', value: 'allowed' })
  ]);
  const bad = await runtime.dispatch({ type: 'set_generation_access', resource: 'unknown', value: 'allowed' } as any);
  assert.equal(bad.state, 'failed');
  const restored = new OperatingSystemRuntime(new FakeAgent(), { send() {} }, store);
  assert.deepEqual(restored.snapshot().settings.generationAccess, {
    knowledge: 'recommended', assets: 'allowed', code: 'off', packages: 'off'
  });
});

test('resource-specific generation access rejects malformed policies without persistence', async () => {
  const store = new MemoryStore(); const runtime = new OperatingSystemRuntime(new FakeAgent(), { send() {} }, store);
  const before = (runtime.snapshot().settings as any).generationAccess;
  const rejected = await runtime.dispatch({ type: 'set_setting', key: 'generationAccess', value: { knowledge: 'sometimes', assets: 'off', code: 'off', packages: 'off' } } as any);
  assert.equal(rejected.state, 'failed');
  assert.deepEqual((runtime.snapshot().settings as any).generationAccess, before);
  assert.deepEqual((new OperatingSystemRuntime(new FakeAgent(), { send() {} }, store).snapshot().settings as any).generationAccess, before);
});

test('legacy search settings migrate to resource-specific generation access and remain compatible', async () => {
  const store = new MemoryStore(); store.value = { windows: [], operations: [], notifications: [], apps: [], surfaces: [], settings: { model: 'terra', useGhPrefix: false, reasoning: 'high', effort: 'quality', search: 'online_info' } };
  const runtime = new OperatingSystemRuntime(new FakeAgent(), { send() {} }, store);
  assert.equal(runtime.snapshot().settings.search, 'online_info');
  assert.deepEqual((runtime.snapshot().settings as any).generationAccess, { knowledge: 'recommended', assets: 'off', code: 'off', packages: 'off' });
  const updated = await runtime.dispatch({ type: 'set_setting', key: 'search', value: 'online_content' });
  assert.equal(updated.state, 'ready');
  assert.deepEqual((runtime.snapshot().settings as any).generationAccess, { knowledge: 'recommended', assets: 'recommended', code: 'recommended', packages: 'recommended' });
});

test('emits a coalescible live task trace with a terminal status', () => {
  const events: RuntimeEvent[] = []; const runtime = new OperatingSystemRuntime(new FakeAgent(), { send: event => events.push(event) });
  runtime.reportTask('task-1', 'Paint — Install', 'tool_call', '{"tool":"command_execution"}');
  runtime.completeTask('task-1', 'Paint — Install', 'Installed Paint.', true);
  assert.deepEqual(events, [
    { type: 'task_trace', taskId: 'task-1', title: 'Paint — Install', kind: 'tool_call', text: '{"tool":"command_execution"}', status: 'active' },
    { type: 'task_trace', taskId: 'task-1', title: 'Paint — Install', kind: 'end', text: 'Installed Paint.', status: 'success' }
  ]);
});
test('migrates old settings and persists appearance changes', async () => {
  const agent = new FakeAgent(); const store = new MemoryStore(); store.value = { windows: [], operations: [], notifications: [], apps: [], surfaces: [], settings: { model: 'terra', useGhPrefix: false, reasoning: 'high', effort: 'balanced', search: 'none' } };
  const runtime = new OperatingSystemRuntime(agent, { send() {} }, store);
  assert.deepEqual(runtime.snapshot().settings.appearance, { mode: 'dark', backgroundMode: 'fill', autoHideChromeOnMaximize: false, dockPosition: 'bottom', uiTypeface: 'modern', monoTypeface: 'modern', displayScale: 'default' });
  await runtime.dispatch({ type: 'set_appearance', key: 'mode', value: 'light' });
  await runtime.dispatch({ type: 'set_appearance', key: 'backgroundMode', value: 'pad' });
  await runtime.dispatch({ type: 'set_appearance', key: 'uiTypeface', value: 'accessible' });
  await runtime.dispatch({ type: 'set_appearance', key: 'monoTypeface', value: 'system' });
  await runtime.dispatch({ type: 'set_appearance', key: 'displayScale', value: 'large' });
  assert.equal(runtime.snapshot().settings.appearance.mode, 'light');
  assert.equal(runtime.snapshot().settings.appearance.backgroundMode, 'pad');
  assert.equal(runtime.snapshot().settings.appearance.uiTypeface, 'accessible');
  assert.equal(runtime.snapshot().settings.appearance.monoTypeface, 'system');
  assert.equal(runtime.snapshot().settings.appearance.displayScale, 'large');
  const restored = new OperatingSystemRuntime(agent, { send() {} }, store);
  assert.equal(restored.snapshot().settings.appearance.mode, 'light');
  assert.equal(restored.snapshot().settings.appearance.uiTypeface, 'accessible');
  assert.equal(restored.snapshot().settings.appearance.monoTypeface, 'system');
  assert.equal(restored.snapshot().settings.appearance.displayScale, 'large');
});
test('persists the desert theme and rejects unknown theme values', async () => {
  const store = new MemoryStore(); const runtime = new OperatingSystemRuntime(new FakeAgent(), { send() {} }, store);
  await runtime.dispatch({ type: 'set_appearance', key: 'mode', value: 'desert' });
  assert.equal(runtime.snapshot().settings.appearance.mode, 'desert');
  const restored = new OperatingSystemRuntime(new FakeAgent(), { send() {} }, store);
  assert.equal(restored.snapshot().settings.appearance.mode, 'desert');
  const rejected = await restored.dispatch({ type: 'set_appearance', key: 'mode', value: 'unknown' as any });
  assert.equal(rejected.state, 'failed');
});
test('repairs stale persisted icon tokens from world manifests on startup', () => {
  const store = new MemoryStore(); store.value = { windows: [], operations: [], notifications: [], apps: [{ id: 'app-music', name: 'Music Studio', description: '', icon: 'music', installed: true, status: 'placeholder' }, { id: 'app-poetry', name: 'Poetry House', description: '', icon: '', installed: true, status: 'placeholder' }], surfaces: [], settings: { model: 'terra', useGhPrefix: false, reasoning: 'high', effort: 'quality', search: 'none' } };
  const runtime = new OperatingSystemRuntime(new FakeAgent(), { send() {} }, store);
  assert.equal(runtime.snapshot().apps.find(app => app.id === 'app-music')?.icon, 'icon.svg');
  assert.equal(runtime.snapshot().apps.find(app => app.id === 'app-poetry')?.icon, 'icon.svg');
});
test('runs different page generations concurrently and deduplicates the same page', async () => {
  const agent = new DelayedAgent(); const runtime = new OperatingSystemRuntime(agent, { send() {} });
  await Promise.all([runtime.dispatch({ type: 'open_surface', appId: 'app-new-a', route: '/home' }), runtime.dispatch({ type: 'open_surface', appId: 'app-new-b', route: '/home' })]);
  assert.equal(agent.tasks.filter(task => task.capability.startsWith('surface:')).length, 2);
  const before = agent.tasks.length;
  await Promise.all([runtime.dispatch({ type: 'open_surface', appId: 'app-new-c', route: '/home' }), runtime.dispatch({ type: 'open_surface', appId: 'app-new-c', route: '/home' })]);
  assert.equal(agent.tasks.length - before, 1);
});
test('reopening a minimized app restores and focuses its existing window', async () => {
  const runtime = new OperatingSystemRuntime(new FakeAgent(), { send() {} });
  await runtime.dispatch({ type: 'open_app', appId: 'app-tetris' }); const first = runtime.snapshot().windows[0]!;
  await runtime.dispatch({ type: 'minimize_window', windowId: first.id });
  await runtime.dispatch({ type: 'open_app', appId: 'app-tetris' });
  assert.equal(runtime.snapshot().windows.length, 1); assert.equal(runtime.snapshot().windows[0]?.state, 'normal'); assert.equal(runtime.snapshot().windows[0]?.focused, true);
});
