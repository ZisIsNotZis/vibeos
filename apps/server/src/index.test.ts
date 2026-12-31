import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { once, on } from 'node:events';
import type { RuntimeEvent, RuntimeIntent, WorldNode } from '@vibeos/shared';

test('HTTP health and WebSocket upgrade coexist without a duplicate response', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vibeos-http-'));
  const port = 38_000 + Math.floor(Math.random() * 1_000);
  const child = spawn(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), 'index.js')], {
    env: { ...process.env, VIBEOS_AGENT_MODE: 'deterministic', VIBEOS_PORT: String(port), VIBEOS_STATE_FILE: join(root, 'state.json') },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let output = '';
  child.stdout?.on('data', chunk => { output += String(chunk); });
  child.stderr?.on('data', chunk => { output += String(chunk); });
  const url = `http://127.0.0.1:${port}/health`;
  try {
    for (let attempt = 0; attempt < 120; attempt += 1) {
      try { if ((await fetch(url)).ok) break; } catch {}
      await new Promise(resolve => setTimeout(resolve, 50));
      if (attempt === 119) throw new Error(`server did not start: ${output}`);
    }
    assert.equal((await fetch(`http://127.0.0.1:${port}/assets/apps/not-installed/icon.svg`)).status, 404);
    assert.equal((await fetch(`http://127.0.0.1:${port}/generated/apps/not-installed/missing.html`)).status, 404);
    const socket = new WebSocket(`ws://127.0.0.1:${port}`);
    await new Promise<void>((resolve, reject) => { socket.once('open', () => resolve()); socket.once('error', reject); });
    assert.equal((await (await fetch(url)).json()).ok, true);
    await new Promise(resolve => setTimeout(resolve, 80));
    assert.equal(child.exitCode, null, output);
    socket.close();
  } finally {
    child.kill('SIGTERM');
    await new Promise<void>(resolve => child.once('exit', () => resolve()));
    await rm(root, { recursive: true, force: true });
  }
});

// Use a disposable world so the ordinary install/open path writes real artifacts
// without reusing any bundled app or touching the developer's world.
test('deterministic install and first launch serve a durable local note fixture', async () => {
  const root = await mkdtemp(join(tmpdir(), 'vibeos-local-fixture-'));
  const port = 39_000 + Math.floor(Math.random() * 1_000);
  const child = spawn(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), 'index.js')], {
    env: { ...process.env, VIBEOS_AGENT_MODE: 'deterministic', VIBEOS_PORT: String(port), VIBEOS_WORLD_ROOT: root, VIBEOS_STATE_FILE: join(root, 'state.json') },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let output = '';
  child.stdout?.on('data', chunk => { output += String(chunk); });
  child.stderr?.on('data', chunk => { output += String(chunk); });
  const origin = `http://127.0.0.1:${port}`;
  const app = { id: 'app-offline-fixture-test', name: 'Local <Notes> & Ideas', description: 'A local demo', category: 'Productivity', icon: '📝' };
  let socket: WebSocket | undefined;
  try {
    for (let attempt = 0; attempt < 120; attempt += 1) {
      try { if ((await fetch(`${origin}/health`)).ok) break; } catch {}
      await new Promise(resolve => setTimeout(resolve, 50));
      if (attempt === 119) throw new Error(`server did not start: ${output}`);
    }
    socket = new WebSocket(`ws://127.0.0.1:${port}`);
    await once(socket, 'open', { signal: AbortSignal.timeout(5_000) });
    const client = socket;
    async function dispatch<T extends RuntimeEvent['type']>(intent: RuntimeIntent, type: T, accept: (event: Extract<RuntimeEvent, { type: T }>) => boolean) {
      const messages = on(client, 'message', { signal: AbortSignal.timeout(5_000) });
      client.send(JSON.stringify(intent));
      for await (const [data] of messages) {
        const event = JSON.parse(data.toString()) as Extract<RuntimeEvent, { type: T }>;
        if (event.type === type && accept(event)) return event;
      }
      throw new Error(`WebSocket closed while awaiting ${type}`);
    }
    const finished = (event: Extract<RuntimeEvent, { type: 'operation' }>) => event.operation.state !== 'pending';
    const installed = await dispatch({ type: 'install_app', app }, 'operation', finished);
    assert.equal(installed.operation.state, 'ready', installed.operation.message);
    const appRoot = join(root, 'apps', app.id);
    const readNode = async () => JSON.parse(await readFile(join(appRoot, 'node.json'), 'utf8')) as WorldNode;
    assert.equal((await readNode()).status, 'placeholder');
    const opened = await dispatch({ type: 'open_app', appId: app.id }, 'operation', finished);
    assert.equal(opened.operation.state, 'ready', opened.operation.message);
    const node = await readNode();
    assert.equal(node.status, 'available');
    assert.equal(node.title, app.name);
    assert.ok(node.entry);
    const response = await fetch(`${origin}/generated/apps/${app.id}/${node.entry}`);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /Local &lt;Notes&gt; &amp; Ideas/);
    assert.match(html, /Scripted demo/);
    assert.match(html, /vibeOS\.storage\.write/);
    const note = 'One local note, no provider needed.';
    const save = await dispatch({ type: 'bridge_request', appId: app.id, requestId: 'save', operation: { type: 'storage.write', key: 'note', value: note } }, 'bridge_result', event => event.requestId === 'save');
    assert.equal(save.ok, true, save.error);
    assert.equal(JSON.parse(await readFile(join(appRoot, 'data', 'note.json'), 'utf8')), note);
    const load = await dispatch({ type: 'bridge_request', appId: app.id, requestId: 'load', operation: { type: 'storage.read', key: 'note' } }, 'bridge_result', event => event.requestId === 'load');
    assert.equal(load.value, note);
  } finally {
    socket?.terminate();
    if (child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill('SIGTERM');
      await exited;
    }
    await rm(root, { recursive: true, force: true });
  }
});
