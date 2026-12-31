import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentAdapter } from './runtime.js';
import type { AgentTask } from '@vibeos/shared';
import { createSerializedAppAgent } from './spec-file-agent.js';

function makeTask(appId: string, route: string, operationId: string, input: unknown = { appId, route }) : AgentTask {
  return {
    operationId,
    capability: `surface:${appId}:${route}`,
    intent: { type: 'open_surface', appId, route },
    input,
    target: join(tmpdir(), 'vibeos-concurrency-regression', appId),
    context: { acceptance: ['synthetic route task'] }
  };
}

const delay = (milliseconds: number) => new Promise<void>(resolve => setTimeout(resolve, milliseconds));

test('same-app child operations serialize while preserving both distinct routes', async () => {
  const calls: string[] = [];
  const activePerApp = new Map<string, number>();
  let maxActivePerApp = 0;
  const fake: AgentAdapter = { async fulfill(task) {
    const appId = String((task.input as { appId: string }).appId);
    const active = (activePerApp.get(appId) ?? 0) + 1;
    activePerApp.set(appId, active);
    maxActivePerApp = Math.max(maxActivePerApp, active);
    await delay(15);
    calls.push(String((task.input as { route: string }).route));
    activePerApp.set(appId, active - 1);
    return { ok: true, capability: task.capability, result: { status: 'ready' } };
  } };
  const agent = createSerializedAppAgent(fake);
  const [alpha, beta] = await Promise.all([
    agent.fulfill(makeTask('serial-app', '/alpha', 'op-alpha')),
    agent.fulfill(makeTask('serial-app', '/beta', 'op-beta'))
  ]);
  assert.equal(alpha.ok, true);
  assert.equal(beta.ok, true);
  assert.equal(maxActivePerApp, 1);
  assert.deepEqual(new Set(calls), new Set(['/alpha', '/beta']));
});

test('identical same-app operation IDs share one fulfillment and changed task reuse is rejected', async () => {
  let callCount = 0;
  const fake: AgentAdapter = { async fulfill(task) {
    callCount++;
    await delay(15);
    return { ok: true, capability: task.capability, result: { status: 'ready' } };
  } };
  const agent = createSerializedAppAgent(fake);
  const original = makeTask('dedup-app', '/same', 'operation-1');
  const first = agent.fulfill(original);
  const duplicate = agent.fulfill(makeTask('dedup-app', '/same', 'operation-1'));
  assert.equal(first, duplicate);
  const [a, b] = await Promise.all([first, duplicate]);
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);
  assert.equal(callCount, 1);
  const mismatch = await agent.fulfill(makeTask('dedup-app', '/same', 'operation-1', { appId: 'dedup-app', route: '/different' }));
  assert.equal(mismatch.ok, false);
  assert.equal(callCount, 1);
});

test('different apps keep independent concurrent queues', async () => {
  const active = new Map<string, number>();
  let maxActive = 0;
  const fake: AgentAdapter = { async fulfill(task) {
    const key = String((task.input as { appId: string }).appId);
    active.set(key, (active.get(key) ?? 0) + 1);
    maxActive = Math.max(maxActive, [...active.values()].reduce((sum, count) => sum + count, 0));
    await delay(15);
    active.set(key, active.get(key)! - 1);
    return { ok: true, capability: task.capability, result: { status: 'ready' } };
  } };
  const agent = createSerializedAppAgent(fake);
  const [a, b] = await Promise.all([
    agent.fulfill(makeTask('independent-a', '/one', 'op-a')),
    agent.fulfill(makeTask('independent-b', '/one', 'op-b'))
  ]);
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);
  assert.equal(maxActive, 2);
});
