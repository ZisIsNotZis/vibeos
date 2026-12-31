import { cpSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import type { AgentAdapter } from './runtime.js';
import { createStagedJob, publishCandidate, updateJobRecord, validateCandidateTree } from './generation-harness.js';
import { verifyArtifact } from './artifact-verifier.js';
import { validateGeneratedWorld } from './world-contract.js';
import { jobsRoot, worldRoot } from './paths.js';
import { AppSpec, createRootShell, readAppSpec, validateAppSpec, writeChildPage } from './app-spec.js';

const modelBase = process.env.VIBEOS_MODEL_BASE_URL?.trim().replace(/\/+$/, '') || '';
const endpoint = modelBase ? modelBase + '/responses' : '';
const tokenPath = join(homedir(), '.config/vibeos/model-token');
const requestModel = 'default';
type FileBundle = { files: Array<{ path: string; content: string }>; summary?: string };

export function supportsCapability(capability: string) {
  if (capability === 'app:identity') return true;
  const match = /^surface:[A-Za-z0-9_-]+:(\/.*)$/.exec(capability);
  return Boolean(match && stableRoute(match[1]));
}

function stableRoute(route: string) {
  return route === '/' || (route.startsWith('/') && !route.includes('?') && !route.includes('#') && !route.includes('\\')
    && route.split('/').slice(1).every(part => !!part && part !== '.' && part !== '..' && !/[\u0000-\u001f<>"']/.test(part)));
}

export function parseOutput(body: unknown): FileBundle {
  if (!body || typeof body !== 'object') throw new Error('Responses body was not an object.');
  let text = typeof (body as { output_text?: unknown }).output_text === 'string' ? (body as { output_text: string }).output_text : '';
  if (!text.trim() && Array.isArray((body as { output?: unknown }).output)) {
    const messages = ((body as { output: unknown[] }).output).filter(item => item && typeof item === 'object' && (item as { type?: unknown }).type === 'message' && (item as { role?: unknown }).role === 'assistant');
    const finalMessage = messages.at(-1) as { content?: unknown } | undefined;
    if (Array.isArray(finalMessage?.content)) text = finalMessage.content
      .filter(part => part && typeof part === 'object' && ['output_text', 'text'].includes(String((part as { type?: unknown }).type)))
      .map(part => String((part as { text?: unknown }).text ?? '')).join('');
  }
  if (!text.trim()) throw new Error('Responses body did not contain final assistant output_text.');
  let parsed: Partial<FileBundle> | undefined;
  try { parsed = JSON.parse(text.trim()) as Partial<FileBundle>; }
  catch { throw new Error('Final assistant output_text was not a single JSON object.'); }
  // Some structured-output backends serialize the optional summary label as a
  // trailing standalone files entry. Recognize only that exact final marker.
  // All other entries remain subject to the unchanged strict file-record check.
  if (Array.isArray(parsed?.files) && (parsed.files as unknown[]).at(-1) === 'summary') parsed.files = (parsed.files as unknown[]).slice(0, -1) as FileBundle['files'];
  if (!parsed || !Array.isArray(parsed.files) || parsed.files.length < 1 || parsed.files.length > 16 || parsed.summary !== undefined && typeof parsed.summary !== 'string') throw new Error('Model response did not contain the required file bundle.');
  for (const file of parsed.files) if (!file || typeof file.path !== 'string' || typeof file.content !== 'string') throw new Error('Model returned an invalid file record.');
  return parsed as FileBundle;
}

async function generate(prompt: string, evidence: string): Promise<FileBundle> {
  if (!endpoint) throw new Error('No authorized model deployment configured in the public demo.');
  const token = readFileSync(tokenPath, 'utf8').trim();
  if (!token) throw new Error('The in-memory model credential was empty.');
  const contract = 'FILE-ONLY RESPONSE CONTRACT: You cannot execute commands or call tools. Return one JSON object of shape {"files":[{"path":"relative/path","content":"complete file text"}],"summary":"optional short completion summary"}. The summary may be omitted and must never be invented when absent. Return exactly the file set requested by the prompt. Do not include markdown fences or tool/command requests.';
  const payload = { model: requestModel, input: prompt + '\n\n' + contract, text: { format: { type: 'json_object' } }, tools: [], store: false };
  writeFileSync(join(evidence, 'request.json'), JSON.stringify(payload, null, 2) + '\n');
  const response = await fetch(endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10 * 60_000), headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(payload) });
  const raw = await response.text(); writeFileSync(join(evidence, 'response-body.json'), raw + '\n');
  if (!response.ok) throw new Error(`Authorized model endpoint returned HTTP ${response.status}.`);
  return parseOutput(JSON.parse(raw));
}

export function buildTaskPrompt(task: Parameters<AgentAdapter['fulfill']>[0], staged: ReturnType<typeof createStagedJob>, spec?: AppSpec, route = '') {
  const workOrder = readFileSync(staged.workOrder, 'utf8');
  const acceptance = readFileSync(join(staged.input, 'acceptance.json'), 'utf8');
  const framework = readFileSync(join(staged.framework, 'FRAMEWORK.md'), 'utf8');
  const node = JSON.parse(readFileSync(join(staged.outputApp, 'node.json'), 'utf8')) as Record<string, unknown>;
  const repairError = typeof (task.input as any)?.original?.source?.repairError === 'string' ? String((task.input as any).original.source.repairError).slice(0, 2000) : '';
  if (task.capability === 'app:identity') return [framework,
    'V5 IDENTITY OUTPUT OVERRIDE: Follow this phase contract instead of any generic framework instruction about node fields. Return exactly two files, node.json and icon.svg. node.json must be the JSON object {"title":"the requested canonical app name"} with no other keys. The host merges title into the authoritative staged node and preserves every other field. Return a distinctive local drawable icon.svg. Do not create a page, route, or any other file.',
    'WORK ORDER: ' + workOrder].join('\n\n');
  if (route === '/') return [framework,
    'V5 ROOT OUTPUT OVERRIDE: Ignore legacy surface instructions to produce HTML or node.json. This call returns only the app specification file. The host creates the root shell, child route placeholders, and node metadata from the validated spec.',
    'ACCEPTANCE: ' + acceptance, 'WORK ORDER: ' + workOrder, 'STAGED APP NODE: ' + JSON.stringify(node),
    `ROOT SPECIFICATION ONLY. Return exactly app-spec.json and no HTML or JavaScript. The spec is the complete application plan. The host will generate a generic root navigation shell and shared state runtime from it. Do not place child page content or domain logic in the root shell.

Shape:
{"version":1,"title":"exact installed title","overview":"short welcome and purpose","visualGuide":"specific shared visual direction","state":{"schema":{"type":"object","properties":{},"required":[],"additionalProperties":false},"initial":{}},"routes":[{"path":"/stable-route","label":"View name","responsibility":"complete user workflow for this view"}]}

Declare every view needed for the requested task as a stable absolute path. Root path is reserved for the host shell. Route count must be 1 through 12. Put all user-owned data, working drafts, and submitted results in the shared JSON state schema and initial value. Define a coherent data model with required fields, arrays, enums, and validation limits where useful. Ensure routes describe genuinely distinct parts of the requested task, include the full operation and completion conditions, and use one consistent interface and terminology. Keep behavior and domain rules specific to the user's task in the route responsibilities. The root shell is generic and routes to each view on demand. Do not invent unrelated features.`].join('\n\n');
  const routeSpec = spec?.routes.find(item => item.path === route);
  if (!spec || !routeSpec) throw new Error('Child route has no matching validated application spec.');
  return [framework, 'V5 CHILD PAGE OUTPUT OVERRIDE: Ignore legacy framework directions to write node.json or publish another surface shape. The host owns app-spec.json, node metadata, exact route attachment, navigation shell, and shared-state runtime. Return only the requested route index.html.',
    'ACCEPTANCE: ' + acceptance, 'WORK ORDER: ' + workOrder,
    'VALIDATED APPLICATION SPEC: ' + JSON.stringify(spec),
    `ONLY CURRENT ROUTE: ${routeSpec.path}\nPAGE LABEL: ${routeSpec.label}\nPAGE RESPONSIBILITY: ${routeSpec.responsibility}`,
    'EXISTING ROOT AND PAGE SOURCES: ' + readParentPageSources(staged.outputApp),
    `Implement only this route as a complete responsive index.html. Return exactly index.html. Use the declared shared state schema and keep this route's pending user edits in that state so switching routes, closing, and reopening preserves the draft. Use the host API only: await window.vibeApp.ready before first render, await window.vibeApp.get() for the latest state, await window.vibeApp.update(draft => { ... }) for a synchronous mutation. The host runtime serializes state through the VibeOS app state bridge, validates the declared schema, handles initialization races, and retries revision conflicts without losing other fields. Do not use localStorage, sessionStorage, or invent a ready event. Use window.addEventListener('vibeos:ready', ...) only if necessary; the host runtime already listens on window before your script executes. Keep other routes' state and user data unchanged. Provide a visible Back to workspace control that calls window.vibeOS.navigate('/', 'destination'). Use real form submit handling with event.preventDefault(), visible outcome and error feedback. Never claim a change saved unless the host API call succeeds. Do not create other routes, duplicate other views, or return app-spec.json.`,
    ...(repairError ? [`V5.2 SINGLE SUPPLEMENTAL PAGE ATTEMPT. The prior route attempt failed with this exact diagnostic: ${repairError}. Use this diagnostic only to correct this page. The previous page contents and other route pages are not provided. Do not change the app spec, root, state schema, other routes, or user data. Return the exact normal file set for this page.`] : [])].join('\n\n');
}

export function applyIdentityBundle(root: string, bundle: FileBundle, name: string, description: string) {
  const files = strictFiles(bundle, ['icon.svg', 'node.json']);
  const nodeUpdate = JSON.parse(files.get('node.json')!);
  if (!nodeUpdate || typeof nodeUpdate !== 'object' || Array.isArray(nodeUpdate) || Object.keys(nodeUpdate).length !== 1 || typeof nodeUpdate.title !== 'string' || nodeUpdate.title.trim() !== name.trim()) throw new Error('Identity title must match the requested app name exactly.');
  const icon = files.get('icon.svg')!;
  if (!/<svg\b[^>]*viewBox=/i.test(icon) || !/<(?:path|rect|circle|polygon|g)\b/i.test(icon) || /(?:href|src)\s*=\s*["']\s*https?:|url\(\s*["']?https?:|javascript:|data:text\/html|<script\b|<foreignObject\b/i.test(icon) || /sparkles|lucide|placeholder|generic/i.test(icon)) throw new Error('Identity icon must be a distinctive local drawable SVG.');
  const path = join(root, 'node.json'); const starter = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  if (starter.entry || starter.surface) throw new Error('Identity stage cannot replace a page.');
  writeFileSync(path, JSON.stringify({ ...starter, title: name.trim(), icon: 'icon.svg', description: description.trim() }, null, 2) + '\n');
  writeFileSync(join(root, 'icon.svg'), icon);
}

export function applyRootSpecBundle(root: string, bundle: FileBundle) {
  const files = strictFiles(bundle, ['app-spec.json']);
  const nodePath = join(root, 'node.json'); const starter = JSON.parse(readFileSync(nodePath, 'utf8')) as Record<string, unknown>;
  if (starter.entry || starter.surface) throw new Error('Root surface already exists and is protected from replacement.');
  const specText = files.get('app-spec.json')!;
  if (Buffer.byteLength(specText) > 64 * 1024) throw new Error('Application spec exceeds 64 KiB.');
  const spec = validateAppSpec(JSON.parse(specText), String(starter.title));
  writeFileSync(join(root, 'app-spec.json'), JSON.stringify(spec, null, 2) + '\n');
  writeFileSync(join(root, 'index.html'), createRootShell(String(starter.id), spec));
  writeFileSync(nodePath, JSON.stringify({ ...starter, entry: 'index.html' }, null, 2) + '\n');
  return spec;
}

export function applyChildPageBundle(root: string, bundle: FileBundle, route: string) {
  const files = strictFiles(bundle, ['index.html']);
  const spec = readAppSpec(root);
  if (!spec.routes.some(item => item.path === route)) throw new Error('Requested route is not declared in app-spec.json.');
  const existing = findRoute(root, route);
  if (existing) throw new Error('Requested route already exists and is protected from replacement.');
  const source = files.get('index.html')!;
  const routeSpec = spec.routes.find(item => item.path === route)!;
  if (!(hasVibeAppMethod(source, 'ready') || hasVibeAppMethod(source, 'get'))) throw new Error('Page must initialize through the host-owned vibeApp API.');
  if (isExplicitReadOnlyRoute(routeSpec)) {
    if (!isReadOnlyQueryRoute(routeSpec, source)) throw new Error('A read-only route must read through the host API and avoid host writes.');
  } else if (!hasVibeAppMethod(source, 'update')) throw new Error('A writable route must save user work through the host-owned vibeApp API.');
  writeChildPage(root, spec, route, source);
}

function isExplicitReadOnlyRoute(route: AppSpec['routes'][number]) {
  const intent = `${route.label} ${route.responsibility}`;
  return /(?:\bread[\s-]?only\b|只读|仅查询|不可(?:修改|删除|改写|写入))/i.test(intent);
}

function isReadOnlyQueryRoute(route: AppSpec['routes'][number], source: string) {
  const explicitlyReadOnly = isExplicitReadOnlyRoute(route);
  const writesThroughHost = hasVibeAppMethod(source, 'update') || /(?:window\s*\.\s*)?vibeOS\s*\.\s*(?:state\s*\.\s*write|storage\s*\.\s*write|dispatch|ai\s*\.\s*command|process\s*\.\s*run)\s*\(/i.test(source);
  const readsThroughHost = hasVibeAppMethod(source, 'get') || /(?:window\s*\.\s*)?vibeOS\s*\.\s*state\s*\.\s*read\s*\(/i.test(source);
  return explicitlyReadOnly && readsThroughHost && !writesThroughHost;
}

function hasVibeAppMethod(source: string, method: 'ready' | 'get' | 'update') {
  if (new RegExp(`(?:window\\s*\\.\\s*)?vibeApp\\s*\\.\\s*${method}\\b`).test(source)) return true;
  const aliases = new Set<string>();
  for (const match of source.matchAll(/\b(?:const|let|var)\s+([\w$]+)\s*=\s*(?:window\s*\.\s*)?vibeApp\b/g)) aliases.add(match[1]);
  for (const match of source.matchAll(/\b([\w$]+)\s*=\s*(?:window\s*\.\s*)vibeApp\b/g)) aliases.add(match[1]);
  return [...aliases].some(alias => new RegExp(`\\b${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\.\\s*${method}\\b`).test(source));
}

function readParentPageSources(root: string) {
  const result: string[] = []; let size = 0;
  for (const directory of [root, ...childDirectories(join(root, 'children'))]) {
    let node: Record<string, unknown>; try { node = JSON.parse(readFileSync(join(directory, 'node.json'), 'utf8')); } catch { continue; }
    if (typeof node.entry !== 'string' || node.entry.startsWith('/') || node.entry.includes('..')) continue;
    const path = resolve(directory, node.entry); if (!path.startsWith(resolve(root) + sep) || !/\.(?:html?|js|mjs|css)$/i.test(path)) continue;
    try { const text = stripHostRuntime(readFileSync(path, 'utf8')); const take = text.slice(0, Math.min(40_000, 100_000 - size)); if (!take) break; size += Buffer.byteLength(take); result.push(`ROUTE ${node.route ?? '/'} (${node.entry})\n${take}`); } catch {}
  }
  return result.join('\n\n---\n\n') || '(No parent source exists yet.)';
}
function stripHostRuntime(html: string) {
  return html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, (full, _attributes: string, body: string) => body.includes('window.vibeApp=Object.freeze(api)') ? '' : full);
}
function childDirectories(root: string): string[] { const out: string[] = []; try { for (const name of readdirSync(root)) { const path = join(root, name); if (!lstatSync(path).isDirectory()) continue; out.push(path, ...childDirectories(join(path, 'children'))); } } catch {} return out; }
function findRoute(root: string, route: string) { for (const directory of [root, ...childDirectories(join(root, 'children'))]) { try { const node = JSON.parse(readFileSync(join(directory, 'node.json'), 'utf8')); if (node.route === route || directory === root && route === '/' && node.entry) return node; } catch {} } return undefined; }
function strictFiles(bundle: FileBundle, expected: string[]) { const result = new Map<string, string>(); for (const file of bundle.files) { const path = file.path.replaceAll('\\', '/'); const parts = path.split('/'); if (!path || isAbsolute(path) || parts.some(part => !part || part === '.' || part === '..') || !expected.includes(path) || result.has(path)) throw new Error('Model output contained a disallowed or duplicate file path.'); result.set(path, file.content); } if (result.size !== expected.length || expected.some(path => !result.has(path))) throw new Error('Model output did not return the exact required file set.'); return result; }

const uncoupledSpecFileAgent: AgentAdapter = {
  async fulfill(task) {
    if (!supportsCapability(task.capability)) return { ok: false, message: 'Unsupported capability or unstable route.' };
    const target = resolve(task.target); const world = resolve(worldRoot);
    if (!target.startsWith(join(world, 'apps') + sep)) return { ok: false, message: 'Operation is outside the isolated VibeOS world.' };
    let staged;
    try { staged = createStagedJob(task, { worldRoot, jobsRoot }); } catch (cause) { return { ok: false, message: cause instanceof Error ? cause.message : 'Could not stage the job.' }; }
    try {
      const order = JSON.parse(readFileSync(staged.workOrder, 'utf8')) as Record<string, any>;
      if (order.profile) { order.profile.model = requestModel; order.profile.repairBudget = 0; }
      if (order.context?.settings) order.context.settings.model = requestModel;
      writeFileSync(staged.workOrder, JSON.stringify(order) + '\n');
      updateJobRecord(staged, 'running', { worker: 'default-file-only', model: requestModel, requestAttempts: 1, automaticRepairAttempts: 0, tools: [] });
      const identity = task.capability === 'app:identity';
      const route = identity ? '' : task.capability.split(':').slice(2).join(':');
      const name = String((task.input as any)?.name ?? '').trim();
      const description = String((task.input as any)?.description ?? '').trim();
      if (identity && !name) throw new Error('Install task has no canonical app name.');
      let spec: AppSpec | undefined;
      if (!identity && route !== '/') {
        try { spec = readAppSpec(staged.outputApp); } catch { throw new Error('Child route request arrived before its root app spec was published.'); }
        if (!spec.routes.some(item => item.path === route)) throw new Error('Child route was not declared by the root app spec.');
      }
      const prompt = buildTaskPrompt(task, staged, spec, route);
      writeFileSync(join(staged.evidence, 'prompt.txt'), prompt + '\n');
      writeFileSync(join(staged.evidence, 'request-metadata.json'), JSON.stringify({ endpoint, model: requestModel, tools: [], tokenSource: 'host file only', phase: identity ? 'identity' : route === '/' ? 'root-spec' : 'declared-child-page' }, null, 2) + '\n');
      const bundle = await generate(prompt, staged.evidence);
      if (identity) applyIdentityBundle(staged.outputApp, bundle, name, description);
      else if (route === '/') applyRootSpecBundle(staged.outputApp, bundle);
      else applyChildPageBundle(staged.outputApp, bundle, route);
      const candidate = validateCandidateTree(staged.outputApp);
      if (!candidate.ok) throw new Error('Candidate rejected: ' + candidate.errors.join('; '));
      const verification = await verifyArtifact(staged.outputApp, 'quality', staged.evidence);
      if (!verification.ok) throw new Error('Static artifact verification failed: ' + verification.errors.join('; '));
      const candidateWorld = join(staged.root, 'candidate-world'); mkdirSync(join(candidateWorld, 'apps'), { recursive: true });
      cpSync(staged.outputApp, join(candidateWorld, 'apps', staged.appId), { recursive: true });
      const check = validateGeneratedWorld(candidateWorld, { ...task, target: join(candidateWorld, 'apps', staged.appId) });
      if (!check.ok) throw new Error('Generated world rejected: ' + check.errors.join('; '));
      publishCandidate(staged.outputApp, staged.liveTarget, publishedRoot => {
        const published = validateGeneratedWorld(worldRoot, { ...task, target: publishedRoot });
        if (!published.ok) throw new Error('Published capability failed validation: ' + published.errors.join('; '));
      });
      writeFileSync(join(staged.evidence, 'result.json'), JSON.stringify({ status: 'ready', ...(bundle.summary === undefined ? {} : { summary: bundle.summary }), statePatches: [], value: null }) + '\n');
      updateJobRecord(staged, 'published', { files: candidate.files, bytes: candidate.bytes });
      return { ok: true, capability: task.capability, files: candidate.files, result: { status: 'ready', ...(bundle.summary === undefined ? {} : { summary: bundle.summary }), statePatches: [], value: null } };
    } catch (cause) { const message = cause instanceof Error ? cause.message : 'File-only generation failed.'; updateJobRecord(staged, 'failed', { error: message }); return { ok: false, message }; }
  }
 };

export function createSerializedAppAgent(delegate: AgentAdapter, maxCachedOperations = 4096): AgentAdapter {
  const appQueues = new Map<string, Promise<void>>();
  const operationResults = new Map<string, { fingerprint: string; promise: ReturnType<AgentAdapter['fulfill']>; settled: boolean }>();
  return {
    fulfill(task) {
      const appKey = resolve(task.target);
      const operationId = typeof task.operationId === 'string' ? task.operationId.trim() : '';
      const fingerprint = JSON.stringify([task.capability, task.intent, task.input, task.context]);
      const operationKey = operationId ? `${appKey}\0${operationId}` : '';
      if (operationKey) {
        const cached = operationResults.get(operationKey);
        if (cached) {
          if (cached.fingerprint !== fingerprint) return Promise.resolve({ ok: false, message: 'Operation ID was reused with different task input.' });
          return cached.promise;
        }
      }
      const previous = appQueues.get(appKey) ?? Promise.resolve();
      const promise = previous.catch(() => undefined).then(() => delegate.fulfill(task));
      const tail = promise.then(() => undefined, () => undefined);
      appQueues.set(appKey, tail);
      void tail.finally(() => { if (appQueues.get(appKey) === tail) appQueues.delete(appKey); });
      if (operationKey) {
        const cached = { fingerprint, promise, settled: false };
        operationResults.set(operationKey, cached);
        void promise.then(() => { cached.settled = true; }, () => { cached.settled = true; });
        while (operationResults.size > maxCachedOperations) {
          const oldestSettled = [...operationResults].find(([, entry]) => entry.settled)?.[0];
          if (oldestSettled === undefined) break;
          operationResults.delete(oldestSettled);
        }
      }
      return promise;
    }
  };
}

export const specFileAgent: AgentAdapter = createSerializedAppAgent(uncoupledSpecFileAgent);
