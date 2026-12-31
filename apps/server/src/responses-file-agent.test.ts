import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDraftRecoverySource, createSharedRuntimeSource, readAppSpec, reinstallDraftRecovery, validateAppSpec } from './app-spec.js';
import { applyChildPageBundle, applyIdentityBundle, applyRootSpecBundle, buildTaskPrompt, parseOutput, supportsCapability } from './spec-file-agent.js';
import { createStagedJob } from './generation-harness.js';
import { loadWorld } from './world-loader.js';

const spec = {
  version: 1,
  title: 'Example Workspace',
  overview: 'Organize current work and keep a useful history.',
  visualGuide: 'Quiet editorial panels with a blue accent and clear action hierarchy.',
  state: {
    schema: { type: 'object', properties: { draft: { type: 'string', maxLength: 800 }, items: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, status: { type: 'string', enum: ['open', 'done'] } }, required: ['title', 'status'], additionalProperties: false } } }, required: ['draft', 'items'], additionalProperties: false },
    initial: { draft: '', items: [] }
  },
  routes: [
    { path: '/work', label: 'Current work', responsibility: 'Create, edit, submit, and resume user work.' },
    { path: '/history', label: 'History', responsibility: 'Review and update saved results.' }
  ]
};
const appNode = { id: 'app-example', title: 'Example Workspace', kind: 'app', status: 'placeholder', icon: 'icon.svg', children: [] };
const file = (path: string, content: string) => ({ summary: 'fixture', files: [{ path, content }] });
function fixture() {
  const world = mkdtempSync(join(tmpdir(), 'vibeos-v5-spec-'));
  const app = join(world, 'apps', 'app-example');
  mkdirSync(app, { recursive: true });
  writeFileSync(join(app, 'node.json'), JSON.stringify(appNode));
  writeFileSync(join(app, 'icon.svg'), '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="3"/></svg>');
  return { world, app };
}

test('capability accepts generic stable routes without naming an application', () => {
  assert.equal(supportsCapability('app:identity'), true);
  assert.equal(supportsCapability('surface:app-example:/'), true);
  assert.equal(supportsCapability('surface:app-example:/work'), true);
  assert.equal(supportsCapability('surface:app-example:/work/history'), true);
  assert.equal(supportsCapability('surface:app-example:/../escape'), false);
  assert.equal(supportsCapability('repair:app-example'), false);
});

test('Responses parsing selects final assistant output and ignores reasoning placeholders', () => {
  const reasoning = JSON.stringify({ files: [{ path: 'index.html', content: 'bad' }], summary: 'unfinished' });
  const envelope = { files: [{ path: 'index.html', content: '' }], summary: 'formal page' };
  const finalBytes = Buffer.byteLength(JSON.stringify(envelope));
  const formalContent = 'x'.repeat(13_640 - finalBytes);
  const finalText = JSON.stringify({ files: [{ path: 'index.html', content: formalContent }], summary: 'formal page' });
  assert.equal(Buffer.byteLength(finalText), 13_640);
  const response = {
    output: [
      { type: 'reasoning', content: [{ type: 'reasoning_text', text: reasoning }] },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: finalText }] }
    ]
  };
  assert.deepEqual(parseOutput(response).files[0], { path: 'index.html', content: formalContent });
  assert.equal(parseOutput({ output_text: finalText, output: response.output }).summary, 'formal page');
  const noSummary = parseOutput({ output_text: JSON.stringify({ files: [{ path: 'app-spec.json', content: JSON.stringify(spec) }] }) });
  assert.equal(noSummary.summary, undefined);
  assert.deepEqual(noSummary.files.map(item => item.path), ['app-spec.json']);
  const trailingMarker = parseOutput({ output_text: JSON.stringify({ files: [{ path: 'app-spec.json', content: JSON.stringify(spec) }, 'summary'] }) });
  assert.equal(trailingMarker.summary, undefined);
  assert.deepEqual(trailingMarker.files.map(item => item.path), ['app-spec.json']);
  assert.throws(() => parseOutput({ output_text: JSON.stringify({ files: ['summary', { path: 'app-spec.json', content: JSON.stringify(spec) }] }) }), /invalid file record/);
  assert.throws(() => parseOutput({ output_text: JSON.stringify({ files: [{ path: 'app-spec.json', content: JSON.stringify(spec) }, 'SUMMARY'] }) }), /invalid file record/);
  assert.throws(() => parseOutput({ output_text: JSON.stringify({ files: [{ path: 'app-spec.json', content: JSON.stringify(spec) }, 'summary', { path: 'icon.svg', content: '<svg/>' }] }) }), /invalid file record/);
  assert.throws(() => parseOutput({ output_text: reasoning + '\\n' + finalText }), /single JSON object/);
  assert.throws(() => parseOutput({ output: [{ type: 'reasoning', content: [{ type: 'reasoning_text', text: reasoning }] }] }), /final assistant output_text/);
});

test('identity keeps the optional Shop request and root model output validates as an app specification', () => {
  const { world, app } = fixture();
  try {
    applyIdentityBundle(app, { summary: 'identity', files: [
      { path: 'node.json', content: JSON.stringify({ title: 'Example Workspace' }) },
      { path: 'icon.svg', content: '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="3"/></svg>' }
    ] }, 'Example Workspace', 'Track tasks and preserve unsent drafts.');
    assert.equal(JSON.parse(readFileSync(join(app, 'node.json'), 'utf8')).description, 'Track tasks and preserve unsent drafts.');
    const root = applyRootSpecBundle(app, file('app-spec.json', JSON.stringify(spec)));
    assert.equal(root.routes.length, 2);
    assert.deepEqual(readAppSpec(app), root);
    const html = readFileSync(join(app, 'index.html'), 'utf8');
    assert.match(html, /data-vibe-route="\/work"/);
    assert.match(html, /data-vibe-route="\/history"/);
    assert.match(html, /window\.vibeOS\.navigate/);
    assert.doesNotMatch(html, /localStorage|sessionStorage/);
    assert.deepEqual(loadWorld(world).surfaces.map(surface => surface.route), ['/']);
  } finally { rmSync(world, { recursive: true, force: true }); }
});

test('spec rejects duplicate routes, unsafe state schema keywords, and initial state outside schema', () => {
  assert.throws(() => validateAppSpec({ ...spec, routes: [spec.routes[0], spec.routes[0]] }, spec.title), /Duplicate route/);
  assert.throws(() => validateAppSpec({ ...spec, state: { schema: { $ref: 'host-data' }, initial: {} } }, spec.title), /unsupported keyword/);
  assert.throws(() => validateAppSpec({ ...spec, state: { schema: { type: 'object', required: ['draft'] }, initial: {} } }, spec.title), /does not satisfy/);
});

test('schema accepts bounded standard descriptions as annotations without relaxing unknown-key rejection', () => {
  const documented = structuredClone(spec);
  (documented.state.schema.properties.draft as any).description = 'A short, unsaved plan title.';
  const validated = validateAppSpec(documented, spec.title);
  assert.deepEqual(validated.state.initial, spec.state.initial);
  const unknown = structuredClone(documented); (unknown.state.schema as any).mystery = true;
  assert.throws(() => validateAppSpec(unknown, spec.title), /unsupported keyword/);
  const badType = structuredClone(documented); (badType.state.schema.properties.draft as any).description = 5;
  assert.throws(() => validateAppSpec(badType, spec.title), /description must be a string/);
  const tooLong = structuredClone(documented); (tooLong.state.schema.properties.draft as any).description = 'd'.repeat(1001);
  assert.throws(() => validateAppSpec(tooLong, spec.title), /no longer than 1000/);
});

test('child output implements one declared route and receives host-owned shared runtime', () => {
  const { world, app } = fixture();
  try {
    applyRootSpecBundle(app, file('app-spec.json', JSON.stringify(spec)));
    const html = '<!doctype html><html><head><title>Current work</title></head><body><form id="work-form"><label>Draft<input id="draft"></label><button type="submit" id="submit">Save</button></form><output id="status"></output><script>const app=window.vibeApp;app.ready.then(async()=>{const draft=document.getElementById("draft");const form=document.getElementById("work-form");form.addEventListener("submit",async event=>{event.preventDefault();await app.update(state=>{state.draft=draft.value;});document.getElementById("status").textContent="Saved";});});</script></body></html>';
    applyChildPageBundle(app, file('index.html', html), '/work');
    const surfaces = loadWorld(world).surfaces;
    assert.deepEqual(surfaces.map(surface => surface.route).sort(), ['/', '/work']);
    const child = surfaces.find(surface => surface.route === '/work')!;
    const generated = readFileSync(join(app, child.entry!), 'utf8');
    assert.match(generated, /window\.addEventListener\('vibeos:ready'/);
    assert.match(generated, /window\.vibeOS\.state\.read/);
    assert.match(generated, /window\.vibeOS\.state\.write/);
    assert.match(generated, /app\.update/);
    assert.match(generated, /data-vibeos-host-drafts="v1"/);
    assert.match(generated, /Restore saved draft/);
    assert.doesNotMatch(generated, /dispatchEvent\(new Event\(['"]vibeos:ready/);
    assert.throws(() => applyChildPageBundle(app, file('index.html', html), '/unplanned'), /not declared/);
  } finally { rmSync(world, { recursive: true, force: true }); }
});

test('clearly read-only query routes may use get without update, while writable routes still require durable updates', () => {
  const { world, app } = fixture();
  try {
    const routedSpec = { ...spec, routes: [
      { path: '/lookup', label: 'Lookup', responsibility: 'Read-only query of saved records with filtering and sorting.' },
      { path: '/create', label: 'Create', responsibility: 'Create, edit, and save a user record.' },
      { path: '/audit', label: 'Audit', responsibility: '只读展示历史记录，不允许修改或删除。' }
    ] };
    applyRootSpecBundle(app, file('app-spec.json', JSON.stringify(routedSpec)));
    const query = '<!doctype html><html><body><button id="back">Back</button><input id="query"><output id="count"></output><script>const app=window.vibeApp;app.ready.then(async()=>{const records=await app.get();document.getElementById("query").addEventListener("input",event=>{document.getElementById("count").textContent=String(records.items.filter(item=>item.title.includes(event.target.value)).length)});document.getElementById("back").addEventListener("click",()=>window.vibeOS.navigate("/","destination"));});</script></body></html>';
    assert.doesNotThrow(() => applyChildPageBundle(app, file('index.html', query), '/lookup'));
    assert.deepEqual(loadWorld(world).surfaces.map(item => item.route).sort(), ['/', '/lookup']);
    const writableWithoutUpdate = '<!doctype html><html><body><form id="create"><input id="title"><button type="submit">Save</button></form><script>window.vibeApp.ready.then(()=>document.getElementById("create").addEventListener("submit",event=>{event.preventDefault();document.getElementById("title").value=""}));</script></body></html>';
    assert.throws(() => applyChildPageBundle(app, file('index.html', writableWithoutUpdate), '/create'), /writable route must save user work/);
    const readonlyWithWrite = '<!doctype html><html><body><output id="count"></output><script>const app=window.vibeApp;app.ready.then(async()=>{await app.get();await app.update(state=>{state.items.push({title:"x",status:"open"})})});</script></body></html>';
    assert.throws(() => applyChildPageBundle(app, file('index.html', readonlyWithWrite), '/audit'), /read-only route must read through the host API and avoid host writes/);
    const readonlyWithoutRead = '<!doctype html><html><body><p>Static placeholder</p><script>window.vibeApp.ready.then(()=>{});</script></body></html>';
    assert.throws(() => applyChildPageBundle(app, file('index.html', readonlyWithoutRead), '/audit'), /read-only route must read through the host API and avoid host writes/);
  } finally { rmSync(world, { recursive: true, force: true }); }
});

test('host draft helper persists only eligible fields by route and stable form, with explicit non-overwriting restore', async () => {
  class Element {
    type = 'text'; value = ''; id = ''; name = ''; autocomplete = ''; textContent = ''; disabled = false;
    style: Record<string, string> = {}; attributes: Record<string, string> = {}; listeners = new Map<string, Function[]>(); children: Element[] = [];
    constructor(public tag: string) {}
    matches(selector: string) { return selector.split(',').includes(this.tag); }
    getAttribute(key: string) { return this.attributes[key] ?? null; }
    setAttribute(key: string, value: string) { this.attributes[key] = value; }
    append(...children: Element[]) { this.children.push(...children); }
    prepend(child: Element) { this.children.unshift(child); }
    querySelectorAll(selector: string): Element[] { if (selector === 'input,textarea,select') return this.children.filter(child => child.matches(selector)); return []; }
    addEventListener(name: string, callback: Function) { const list = this.listeners.get(name) ?? []; list.push(callback); this.listeners.set(name, list); }
    dispatch(name: string) { for (const callback of this.listeners.get(name) ?? []) callback({ preventDefault() {} }); }
  }
  const form = new Element('form'); form.id = 'request-form';
  const topic = new Element('input'); topic.id = 'topic'; topic.value = '';
  const secret = new Element('input'); secret.id = 'password'; secret.type = 'password'; secret.value = 'do-not-store';
  const disabled = new Element('input'); disabled.id = 'local-only'; disabled.autocomplete = 'off'; disabled.value = 'also-no';
  form.children = [topic, secret, disabled];
  const values = new Map<string, unknown>();
  const storage = { async read(key: string) { return values.get(key) ?? null; }, async write(key: string, value: unknown) { if (value === null) values.delete(key); else values.set(key, structuredClone(value)); return true; } };
  const document = { querySelectorAll(selector: string) { return selector === 'form' ? [form] : []; }, createElement(tag: string) { return new Element(tag); } };
  let rejectUpdate = false, resolveReady!: () => void;
  const api = Object.freeze({ appId: 'app-example', route: '/work', spec: {}, ready: new Promise<void>(resolve => { resolveReady = resolve; }), async get() { return {}; }, subscribe() { return () => undefined; }, async update(change: (state: any) => void) { if (rejectUpdate) throw new Error('simulated write failure'); change({}); return {}; } });
  const window: any = { vibeOS: { storage }, vibeApp: api };
  const helper = createDraftRecoverySource('app-example', '/work');
  new Function('window', 'document', 'setTimeout', helper)(window, document, (callback: Function) => { callback(); return 1; });
  assert.equal(Object.isFrozen(api), true); assert.notEqual(window.vibeApp, api); assert.equal(Object.getPrototypeOf(window.vibeApp), Object.prototype, 'wrapped methods are own properties around the frozen API');
  assert.equal(form.listeners.get('input'), undefined, 'draft tracking waits for the original app readiness promise'); resolveReady(); await new Promise(resolve => setTimeout(resolve, 0));
  topic.value = 'Mina request'; form.dispatch('input'); await new Promise(resolve => setTimeout(resolve, 0));
  const key = 'draft-v1-0f884e03c91faca1-7d7ca0af54e76da9-289996114b3fac01';
  const savedDraft = values.get(key) as any;
  assert.equal(savedDraft.version, 1); assert.equal(savedDraft.route, '/work'); assert.equal(savedDraft.form, 'request-form');
  assert.deepEqual(savedDraft.values, { topic: 'Mina request' }); assert.equal(typeof savedDraft.at, 'number');
  assert.equal([...values.keys()].some(key => key.includes('password') || key.includes('local-only')), false);
  assert.equal(values.has('draft-v1-e66e56fcc568220c-7d7ca0af54e76da9-289996114b3fac01'), false);

  topic.value = ''; const reopened = new Element('form'); reopened.id = form.id;
  const reopenedTopic = new Element('input'); reopenedTopic.id = 'topic'; reopenedTopic.value = ''; reopened.children = [reopenedTopic];
  const rebootedDocument = { querySelectorAll(selector: string) { return selector === 'form' ? [reopened] : []; }, createElement(tag: string) { return new Element(tag); } };
  new Function('window', 'document', 'setTimeout', helper)(window, rebootedDocument, (callback: Function) => { callback(); return 1; });
  await new Promise(resolve => setTimeout(resolve, 0));
  const panel = reopened.children[0];
  assert.equal(panel.attributes['data-vibeos-draft-ui'], '');
  const restore = panel.children[1]; restore.dispatch('click');
  assert.equal(reopenedTopic.value, 'Mina request');

  const anotherRecord = new Element('form'); anotherRecord.id = form.id; anotherRecord.setAttribute('data-vibeos-draft-context', 'synthetic-record-2');
  const otherRecordField = new Element('input'); otherRecordField.id = 'topic'; otherRecordField.value = ''; anotherRecord.children = [otherRecordField];
  new Function('window', 'document', 'setTimeout', helper)(window, { querySelectorAll: () => [anotherRecord], createElement: (tag: string) => new Element(tag) }, (callback: Function) => { callback(); return 1; });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(anotherRecord.children[0].children[0].textContent, '', 'a distinct record context cannot see the previous record draft');

  const conflictForm = new Element('form'); conflictForm.id = form.id;
  const conflictField = new Element('input'); conflictField.id = 'topic'; conflictField.value = 'newer edit'; conflictForm.children = [conflictField];
  new Function('window', 'document', 'setTimeout', helper)(window, { querySelectorAll: () => [conflictForm], createElement: (tag: string) => new Element(tag) }, (callback: Function) => { callback(); return 1; });
  await new Promise(resolve => setTimeout(resolve, 0));
  const conflictRestore = conflictForm.children[0].children[1]; conflictForm.dispatch('input'); conflictRestore.dispatch('click');
  assert.equal(conflictField.value, 'newer edit');

  conflictForm.dispatch('submit'); rejectUpdate = true;
  assert.notEqual((conflictForm as any).__vibeDraftSubmitGeneration, undefined, 'submit handler marks the form for successful-update cleanup');
  assert.match(String(window.vibeApp.update), /vibeDraftSubmitGeneration/);
  await assert.rejects(window.vibeApp.update(() => undefined), /simulated write failure/);
  assert.equal(values.has(key), true, 'failed app writes leave the draft recoverable');
  rejectUpdate = false; await window.vibeApp.update(() => undefined);
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal(values.has(key), false, 'successful app writes after submit clear the saved draft');

  conflictField.value = 'reset me'; conflictForm.dispatch('input'); await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal(values.has(key), true);
  conflictForm.dispatch('reset'); await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal(values.has(key), false, 'form reset clears its draft');
});

test('host draft helper clears only after successful real app update or reset, and reinstall preserves generated page content', async () => {
  const { world, app } = fixture();
  try {
    applyRootSpecBundle(app, file('app-spec.json', JSON.stringify(spec)));
    const routeId = (await import('node:crypto')).createHash('sha256').update('/work').digest('hex').slice(0, 20);
    mkdirSync(join(app, 'children', `route-${routeId}`), { recursive: true });
    const page = '<!doctype html><html><head><title>Authored</title></head><body><form id="work-form"><input id="draft"></form></body></html>';
    writeFileSync(join(app, 'children', `route-${routeId}`, 'index.html'), page);
    writeFileSync(join(app, 'node.json'), JSON.stringify({ ...appNode, children: [{ id: `app-example-route-${routeId}`, title: 'Current work', kind: 'surface', path: `children/route-${routeId}` }] }));
    reinstallDraftRecovery(app, '/work');
    const installed = readFileSync(join(app, 'children', `route-${routeId}`, 'index.html'), 'utf8');
    assert.match(installed, /<title>Authored<\/title>/);
    assert.match(installed, /data-vibeos-host-drafts="v1"/);
    assert.equal((installed.match(/data-vibeos-host-drafts="v1"/g) ?? []).length, 1);
    assert.match(createDraftRecoverySource('app-example', '/work'), /window\.vibeOS\.storage\.write/);
  } finally { rmSync(world, { recursive: true, force: true }); }
});

test('draft debounce preserves input-time record context and hashes long routes into bounded keys', async () => {
  class Field {
    type = 'text'; value = ''; autocomplete = ''; attributes: Record<string, string> = {}; listeners = new Map<string, Function[]>(); children: Field[] = []; style: Record<string, string> = {}; textContent = ''; disabled = false;
    constructor(public id: string, public tag = 'input') {}
    matches(selector: string) { return selector.split(',').includes(this.tag); }
    getAttribute(key: string) { return this.attributes[key] ?? null; }
    setAttribute(key: string, value: string) { this.attributes[key] = value; }
    addEventListener(name: string, callback: Function) { const list = this.listeners.get(name) ?? []; list.push(callback); this.listeners.set(name, list); }
    querySelectorAll(selector: string) { return this.tag === 'form' ? this.children.filter(child => child.matches(selector)) : []; }
    append(...children: Field[]) { this.children.push(...children); }
    prepend(child: Field) { this.children.unshift(child); }
    dispatch(name: string) { for (const callback of this.listeners.get(name) ?? []) callback({}); }
  }
  const form = new Field('stable-form', 'form'); form.setAttribute('data-vibeos-draft-context', 'synthetic-record-A');
  const topic = new Field('topic'); form.children = [topic];
  const stored = new Map<string, unknown>(), timers: Function[] = [];
  const window: any = { vibeOS: { storage: { async read(key: string) { return stored.get(key) ?? null; }, async write(key: string, value: unknown) { if (value === null) stored.delete(key); else stored.set(key, structuredClone(value)); } } }, vibeApp: Object.freeze({ appId: 'isolated', route: '/' + 'x'.repeat(500), spec: {}, ready: Promise.resolve(), async get() { return {}; }, subscribe() { return () => undefined; }, async update(change: Function) { change({}); } }) };
  const document = { readyState: 'complete', documentElement: {}, querySelectorAll(selector: string) { return selector === 'form' ? [form] : []; }, createElement(tag: string) { return new Field('', tag); } };
  new Function('window', 'document', 'setTimeout', createDraftRecoverySource(window.vibeApp.appId, window.vibeApp.route))(window, document, (callback: Function) => { timers.push(callback); return timers.length; });
  await new Promise(resolve => setTimeout(resolve, 0));
  topic.value = 'draft under record A'; form.dispatch('input');
  form.setAttribute('data-vibeos-draft-context', 'synthetic-record-B'); topic.value = 'newer text for record B';
  timers[0](); await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(stored.size, 1);
  const [[key, value]] = [...stored.entries()] as [string, any][];
  assert.equal(value.values.topic, 'draft under record A');
  assert.equal(key.length < 100, true);
  assert.equal(key.includes('synthetic-record-A'), false);
});

test('autocomplete-off forms require an explicit save click and restore stable label-only fields without form IDs', async () => {
  class Field {
    id = ''; name = ''; type = 'text'; value = ''; autocomplete = ''; textContent = ''; disabled = false;
    style: Record<string, string> = {}; attrs: Record<string, string> = {}; listeners = new Map<string, Function[]>(); children: Field[] = [];
    constructor(public tag: string) {}
    matches(selector: string) { return selector.split(',').includes(this.tag); }
    getAttribute(name: string) { return this.attrs[name] ?? null; }
    setAttribute(name: string, value: string) { this.attrs[name] = value; }
    append(...items: Field[]) { this.children.push(...items); }
    prepend(item: Field) { this.children.unshift(item); }
    querySelectorAll(selector: string) { return selector === 'input,textarea,select' ? this.children.filter(item => item.matches(selector)) : []; }
    addEventListener(name: string, callback: Function) { const items = this.listeners.get(name) ?? []; items.push(callback); this.listeners.set(name, items); }
    dispatch(name: string) { for (const callback of this.listeners.get(name) ?? []) callback({ preventDefault() {} }); }
  }
  const makeForm = () => {
    const form = new Field('form');
    form.autocomplete = 'off';
    form.setAttribute('aria-label', 'Book loan form');
    const title = new Field('input'); title.setAttribute('aria-label', 'Book title'); title.value = '';
    const borrower = new Field('input'); borrower.setAttribute('aria-label', 'Borrower name'); borrower.value = '';
    form.children = [title, borrower];
    return { form, title, borrower };
  };
  const stored = new Map<string, unknown>();
  const window: any = { vibeOS: { storage: { async read(key: string) { return stored.get(key) ?? null; }, async write(key: string, value: unknown) { if (value === null) stored.delete(key); else stored.set(key, structuredClone(value)); return true; } } }, vibeApp: Object.freeze({ appId: 'app-example', route: '/work', spec: {}, ready: Promise.resolve(), async get() { return {}; }, subscribe() { return () => undefined; }, async update(change: Function) { change({}); } }) };
  const helper = createDraftRecoverySource('app-example', '/work');
  const boot = (parts: ReturnType<typeof makeForm>) => {
    const document: any = { readyState: 'complete', documentElement: {}, querySelectorAll(selector: string) { return selector === 'form' ? [parts.form] : []; }, createElement(tag: string) { return new Field(tag); } };
    new Function('window', 'document', 'setTimeout', 'clearTimeout', helper)(window, document, () => { throw new Error('autocomplete-off form must not schedule an automatic draft write'); }, () => undefined);
  };
  const first = makeForm(); boot(first); await new Promise(resolve => setTimeout(resolve, 0));
  first.title.value = 'A private-by-default draft'; first.borrower.value = 'Mina'; first.form.dispatch('input');
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(stored.size, 0, 'typing in autocomplete-off does not write any data');
  const save = first.form.children.find(item => item.tag === 'button' && item.textContent === 'Save draft');
  assert.ok(save, 'an explicit opt-in save button is available');
  save!.dispatch('click'); await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(stored.size, 1, 'draft is written only after the user clicks save');

  const reopened = makeForm(); boot(reopened); await new Promise(resolve => setTimeout(resolve, 0));
  const panel = reopened.form.children.find(item => item.getAttribute('data-vibeos-draft-ui') !== null);
  assert.ok(panel, 'saved draft prompt is offered after reopen');
  const restore = panel!.children.find(item => item.tag === 'button' && item.textContent === 'Restore saved draft');
  assert.ok(restore);
  restore!.dispatch('click');
  assert.equal(reopened.title.value, 'A private-by-default draft');
  assert.equal(reopened.borrower.value, 'Mina');
  assert.equal(stored.size, 1, 'restore leaves the saved draft until submit or discard');
});

test('shared runtime uses window readiness and revision-aware state writes', () => {
  const source = createSharedRuntimeSource('app-example', validateAppSpec(spec, spec.title), '/work');
  assert.match(source, /window\.addEventListener\('vibeos:ready'/);
  assert.match(source, /window\.vibeOS\.state\.write\(next,latest\.revision\)/);
  assert.match(source, /State update rejected/);
  assert.doesNotMatch(source, /localStorage|sessionStorage/);
});

test('shared runtime initializes through the real window event and merges concurrent edits across reopened routes', async () => {
  const validated = validateAppSpec(spec, spec.title);
  let persisted = { revision: 0, state: {} as any };
  function boot(route: string) {
    let readyListener: (() => void) | undefined;
    const bridge = {
      state: {
        async read() { return structuredClone(persisted); },
        async write(state: unknown, expectedRevision?: number) {
          await new Promise(resolve => setTimeout(resolve, 0));
          if (expectedRevision !== persisted.revision) throw new Error('App state changed; reload before writing.');
          persisted = { revision: persisted.revision + 1, state: structuredClone(state) };
          return structuredClone(persisted);
        },
        subscribe() { return () => undefined; }
      }
    };
    const window = {
      vibeOS: bridge,
      addEventListener(event: string, callback: () => void) {
        assert.equal(event, 'vibeos:ready');
        readyListener = callback;
      }
    };
    const source = createSharedRuntimeSource('app-example', validated, route);
    new Function('window', source)(window);
    assert.ok(readyListener);
    return { api: (window as any).vibeApp, dispatchReady: () => readyListener!() };
  }
  const first = boot('/work');
  assert.equal(persisted.revision, 0);
  first.dispatchReady();
  await first.api.ready;
  assert.equal(persisted.revision, 1);
  await Promise.all([
    first.api.update((state: any) => { state.draft = 'kept for later'; }),
    first.api.update((state: any) => { state.items.push({ title: 'Submitted work', status: 'open' }); })
  ]);
  const reopened = boot('/history');
  reopened.dispatchReady();
  await reopened.api.ready;
  assert.deepEqual(await reopened.api.get(), {
    draft: 'kept for later',
    items: [{ title: 'Submitted work', status: 'open' }]
  });
});

test('identity, root, and child prompts each have one unambiguous V5 output contract', () => {
  const { world, app } = fixture();
  try {
    const harness = { worldRoot: world, jobsRoot: join(world, '.jobs') };
    const identityTask: any = { operationId: 'identity', capability: 'app:identity', intent: { type: 'install_app', app: { id: 'app-example', name: spec.title } }, input: { id: 'app-example', name: spec.title, description: 'A workspace.' }, target: app };
    const identityStage = createStagedJob(identityTask, harness);
    const identityPrompt = buildTaskPrompt(identityTask, identityStage);
    assert.match(identityPrompt, /node\.json must be the JSON object/);
    assert.match(identityPrompt, /The host merges title/);
    assert.doesNotMatch(identityPrompt, /Return exactly app-spec\.json/);
    applyRootSpecBundle(app, file('app-spec.json', JSON.stringify(spec)));
    const rootTask: any = { operationId: 'root', capability: 'surface:app-example:/', intent: { type: 'open_surface', appId: 'app-example', route: '/', userRequest: 'Create a useful workspace.' }, input: { appId: 'app-example', route: '/', original: { source: { userRequest: 'Create a useful workspace.' } } }, target: app };
    const rootStage = createStagedJob(rootTask, harness);
    const rootPrompt = buildTaskPrompt(rootTask, rootStage, undefined, '/');
    assert.match(rootPrompt, /V5 ROOT OUTPUT OVERRIDE/);
    assert.match(rootPrompt, /Return exactly app-spec\.json/);
    const childTask: any = { ...rootTask, operationId: 'child', capability: 'surface:app-example:/work', intent: { type: 'open_surface', appId: 'app-example', route: '/work' }, input: { appId: 'app-example', route: '/work' } };
    const childStage = createStagedJob(childTask, harness);
    const childPrompt = buildTaskPrompt(childTask, childStage, readAppSpec(app), '/work');
    assert.match(childPrompt, /V5 CHILD PAGE OUTPUT OVERRIDE/);
    assert.match(childPrompt, /Return exactly index\.html/);
    assert.match(childPrompt, /window\.vibeApp\.update/);
    assert.doesNotMatch(childPrompt, /window\.vibeApp=Object\.freeze\(api\)/);
    assert.doesNotMatch(childPrompt, /const config=\{\"appId\":\"app-example\"/);
    assert.match(childPrompt, /Do not use localStorage, sessionStorage/);
  } finally { rmSync(world, { recursive: true, force: true }); }
});
