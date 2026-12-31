import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type JsonSchema = {
  type?: string | string[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  additionalProperties?: boolean | JsonSchema;
  enum?: unknown[];
  const?: unknown;
  minLength?: number; maxLength?: number; pattern?: string;
  minimum?: number; maximum?: number;
  minItems?: number; maxItems?: number;
  minProperties?: number; maxProperties?: number;
};
export type AppSpec = {
  version: 1;
  title: string;
  overview: string;
  visualGuide: string;
  state: { schema: JsonSchema; initial: Record<string, unknown> };
  routes: Array<{ path: string; label: string; responsibility: string }>;
};

export function validateAppSpec(value: unknown, expectedTitle: string): AppSpec {
  if (!isRecord(value) || value.version !== 1 || value.title !== expectedTitle || !shortText(value.overview, 500) || !shortText(value.visualGuide, 1200))
    throw new Error('Application spec must define version 1, the installed app title, an overview, and a visual guide.');
  const state = value.state;
  if (!isRecord(state) || !isRecord(state.schema) || !isRecord(state.initial))
    throw new Error('Application spec must define an object state schema and object initial state.');
  validateSchemaDefinition(state.schema, 0);
  const stateErrors = validateJsonValue(state.schema as JsonSchema, state.initial, '$');
  if (stateErrors.length) throw new Error('Initial state does not satisfy the shared schema: ' + stateErrors.join('; '));
  if (!Array.isArray(value.routes) || value.routes.length < 1 || value.routes.length > 12)
    throw new Error('Application spec must define between one and twelve child routes.');
  const seen = new Set<string>();
  const routes = value.routes.map((item, index) => {
    if (!isRecord(item) || !stableRoute(item.path) || !shortText(item.label, 100) || !shortText(item.responsibility, 2000))
      throw new Error(`Route ${index + 1} is missing a stable path, label, or clear page responsibility.`);
    if (seen.has(item.path)) throw new Error(`Duplicate route in application spec: ${item.path}`);
    seen.add(item.path);
    return { path: item.path, label: item.label, responsibility: item.responsibility };
  });
  return { version: 1, title: value.title, overview: value.overview, visualGuide: value.visualGuide,
    state: { schema: state.schema as JsonSchema, initial: structuredClone(state.initial) }, routes };
}

export function validateJsonValue(schema: JsonSchema, value: unknown, path = '$'): string[] {
  const errors: string[] = [];
  if (Array.isArray(schema.enum) && !schema.enum.some(option => JSON.stringify(option) === JSON.stringify(value))) errors.push(`${path} is outside enum`);
  if ('const' in schema && JSON.stringify(schema.const) !== JSON.stringify(value)) errors.push(`${path} does not match const`);
  const types = schema.type === undefined ? [] : Array.isArray(schema.type) ? schema.type : [schema.type];
  if (types.length && !types.some(type => matchesType(type, value))) {
    errors.push(`${path} must have type ${types.join('|')}`);
    return errors;
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) errors.push(`${path} is too short`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) errors.push(`${path} is too long`);
    if (schema.pattern) { try { if (!new RegExp(schema.pattern).test(value)) errors.push(`${path} does not match pattern`); } catch { errors.push(`${path} has an invalid pattern`); } }
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${path} is below minimum`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${path} exceeds maximum`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) errors.push(`${path} has too few items`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) errors.push(`${path} has too many items`);
    if (schema.items) value.forEach((item, index) => errors.push(...validateJsonValue(schema.items!, item, `${path}[${index}]`)));
  }
  if (isRecord(value)) {
    const keys = Object.keys(value);
    if (schema.minProperties !== undefined && keys.length < schema.minProperties) errors.push(`${path} has too few properties`);
    if (schema.maxProperties !== undefined && keys.length > schema.maxProperties) errors.push(`${path} has too many properties`);
    for (const required of schema.required ?? []) if (!(required in value)) errors.push(`${path} is missing ${required}`);
    for (const [key, item] of Object.entries(value)) {
      const child = schema.properties?.[key];
      if (child) errors.push(...validateJsonValue(child, item, `${path}.${key}`));
      else if (schema.additionalProperties === false) errors.push(`${path} has undeclared property ${key}`);
      else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') errors.push(...validateJsonValue(schema.additionalProperties, item, `${path}.${key}`));
    }
  }
  return errors;
}

export function readAppSpec(appRoot: string, expectedTitle?: string) {
  const spec = validateAppSpec(JSON.parse(readFileSync(join(appRoot, 'app-spec.json'), 'utf8')), expectedTitle ?? readTitle(appRoot));
  return spec;
}

export function createRootShell(appId: string, spec: AppSpec) {
  const routeCards = spec.routes.map(route => `<button class="route" type="button" data-vibe-route="${escapeHtml(route.path)}"><span class="route-label">${escapeHtml(route.label)}</span><span class="route-purpose">${escapeHtml(route.responsibility)}</span><span class="route-open">Open view →</span></button>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(spec.title)}</title><style>${shellCss}</style><script>${createSharedRuntimeSource(appId, spec, '/') }</script></head><body><main class="shell"><header><div class="eyebrow">YOUR WORKSPACE</div><h1>${escapeHtml(spec.title)}</h1><p>${escapeHtml(spec.overview)}</p></header><section class="views" aria-label="Workspace views">${routeCards}</section><footer><span>Changes are saved in this app's shared workspace.</span></footer></main><script>document.querySelectorAll('[data-vibe-route]').forEach(button=>button.addEventListener('click',()=>window.vibeOS.navigate(button.dataset.vibeRoute,'destination')));</script></body></html>`;
}

export function createSharedRuntimeSource(appId: string, spec: AppSpec, route: string) {
  const config = JSON.stringify({ appId, route, spec }).replaceAll('<', '\\u003c').replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029');
  return `(()=>{const config=${config};const clone=value=>JSON.parse(JSON.stringify(value));const isRecord=${runtimeIsRecord.toString()};const matchesType=${runtimeMatchesType.toString()};const validateJsonValue=${validateJsonValue.toString()};const validate=(schema,value)=>validateJsonValue(schema,value,'$');let operationTail=Promise.resolve(),lastWrite=Promise.resolve();const enqueue=operation=>{const result=operationTail.then(operation,operation);operationTail=result.then(()=>undefined,()=>undefined);return result};let resolveReady,rejectReady;const ready=new Promise((resolve,reject)=>{resolveReady=resolve;rejectReady=reject});async function initialize(){try{let current=await window.vibeOS.state.read();if(current.revision===0){try{current=await window.vibeOS.state.write({version:1,value:clone(config.spec.state.initial)},current.revision)}catch(error){if(!String(error&&error.message||error).includes('changed'))throw error;current=await window.vibeOS.state.read()}}if(!current.state||current.state.version!==1||!('value'in current.state))throw Error('Saved workspace state has an unsupported version.');const errors=validate(config.spec.state.schema,current.state.value);if(errors.length)throw Error('Saved workspace state does not match this app spec: '+errors.join('; '));resolveReady(api)}catch(error){rejectReady(error)}}window.addEventListener('vibeos:ready',initialize,{once:true});const api={appId:config.appId,route:config.route,spec:config.spec,ready,get:()=>{const priorWrite=lastWrite;return enqueue(async()=>{await ready;try{await priorWrite}catch(error){if(lastWrite===priorWrite)lastWrite=Promise.resolve();throw error}const latest=await window.vibeOS.state.read();const errors=validate(config.spec.state.schema,latest.state.value);if(errors.length)throw Error('Saved workspace state does not match this app spec.');return clone(latest.state.value)})},update:change=>{const result=enqueue(async()=>{await ready;if(typeof change!=='function')throw Error('Update must be a synchronous state mutator.');for(let attempt=0;attempt<5;attempt++){const latest=await window.vibeOS.state.read();const next=clone(latest.state);change(next.value);const errors=validate(config.spec.state.schema,next.value);if(errors.length)throw Error('State update rejected: '+errors.join('; '));try{await window.vibeOS.state.write(next,latest.revision);return clone(next.value)}catch(error){if(!String(error&&error.message||error).includes('changed'))throw error}}throw Error('Workspace changed repeatedly. Retry the update.')});lastWrite=result;return result},subscribe:listener=>window.vibeOS.state.subscribe(next=>{if(!next.state||next.state.version!==1)return;const errors=validate(config.spec.state.schema,next.state.value);if(errors.length)return;listener(clone(next.state.value))})};window.vibeApp=Object.freeze(api)})();`;
}

export function writeChildPage(appRoot: string, spec: AppSpec, route: string, html: string) {
  const routeSpec = spec.routes.find(item => item.path === route);
  if (!routeSpec) throw new Error('Requested child route is not declared in the validated app spec.');
  const rootNode = JSON.parse(readFileSync(join(appRoot, 'node.json'), 'utf8')) as Record<string, unknown>;
  const routeId = createHash('sha256').update(route).digest('hex').slice(0, 20);
  const childId = `${String(rootNode.id)}-route-${routeId}`;
  const relative = join('children', `route-${routeId}`);
  const childRoot = join(appRoot, relative);
  mkdirSync(childRoot, { recursive: true });
  const page = injectDraftRecovery(injectPageRuntime(html, createSharedRuntimeSource(String(rootNode.id), spec, route)), String(rootNode.id), route);
  writeFileSync(join(childRoot, 'index.html'), page);
  writeFileSync(join(childRoot, 'node.json'), JSON.stringify({ id: childId, title: routeSpec.label, kind: 'surface', status: 'available', parentId: rootNode.id, route, children: [], entry: 'index.html' }, null, 2) + '\n');
  const children = Array.isArray(rootNode.children) ? rootNode.children as Array<Record<string, unknown>> : [];
  if (!children.some(child => child.id === childId)) {
    rootNode.children = [...children, { id: childId, title: routeSpec.label, kind: 'surface', path: relative }];
    writeFileSync(join(appRoot, 'node.json'), JSON.stringify(rootNode, null, 2) + '\n');
  }
}

/** Reinstall only the host draft helper in an isolated app copy, preserving authored page and domain data. */
export function reinstallDraftRecovery(appRoot: string, route: string) {
  const spec = readAppSpec(appRoot);
  if (!spec.routes.some(item => item.path === route)) throw new Error('Requested child route is not declared in the validated app spec.');
  const routeId = createHash('sha256').update(route).digest('hex').slice(0, 20);
  const childIndex = join(appRoot, 'children', `route-${routeId}`, 'index.html');
  const source = readFileSync(childIndex, 'utf8');
  writeFileSync(childIndex, injectDraftRecovery(source, String(JSON.parse(readFileSync(join(appRoot, 'node.json'), 'utf8')).id), route));
}

/** Host-owned form draft recovery. Data is kept in bridge storage, separate from app domain state. */
export function createDraftRecoverySource(appId: string, route: string) {
  const config = JSON.stringify({ appId, route }).replaceAll('<', '\\u003c');
  return `(()=>{const cfg=${config};const denied=/password|secret|private|token|payment|card|cvv|ssn|social.?security|file|upload|billing|credit|email|phone|address|birth|dob|account|identity/i;const norm=value=>String(value||'').normalize('NFKC').replace(/\\s+/g,' ').trim();const fieldId=el=>norm(el.id||el.name||el.getAttribute('aria-label')||Array.from(el.labels||[]).map(label=>label.textContent||'').join(' ')||el.getAttribute('placeholder'));const safe=(el,id)=>{if(!el||!el.matches||!el.matches('input,textarea,select'))return false;const type=String(el.type||'').toLowerCase();if(['password','hidden','file','image','button','submit','reset','checkbox','radio'].includes(type))return false;if(String(el.autocomplete||'').toLowerCase()==='off')return false;const hints=[el.id,el.name,el.getAttribute('aria-label'),el.getAttribute('placeholder'),el.autocomplete].join(' ');const labels=Array.from(el.labels||[]).map(label=>label.textContent||'').join(' ');return !!id&&id.length<=128&&!denied.test(hints+' '+labels)&&String(el.value||'').length<=4000};const fields=form=>Array.from(form.querySelectorAll('input,textarea,select')).map(el=>({el,id:fieldId(el),value:el.value})).filter(x=>safe(x.el,x.id)).slice(0,64);const encoded=(value)=>Array.from({length:value.length},(_,index)=>value.charCodeAt(index).toString(16).padStart(4,'0')).join('');const context=form=>String(form.getAttribute('data-vibeos-draft-context')||form.getAttribute('data-record-id')||'new').slice(0,128);const hash=value=>{let a=2166136261,b=2246822519;for(let i=0;i<value.length;i++){const c=value.charCodeAt(i);a=Math.imul(a^c,16777619);b=Math.imul(b+c,3266489917)}return (a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0')};const formId=form=>{const direct=norm(form.id||form.getAttribute('name'));if(direct)return direct.slice(0,128);const shape=fields(form).map(x=>x.id).join('|');if(!shape)return '';const label=norm(form.getAttribute('aria-label')||form.getAttribute('title'));const index=Array.from(document.querySelectorAll('form')).indexOf(form);return 'anonymous-'+hash(cfg.route+'|'+label+'|'+shape+'|'+index)};const manualOnly=form=>String(form.autocomplete||'').toLowerCase()==='off';const key=form=>'draft-v1-'+hash(cfg.route)+'-'+hash(formId(form))+'-'+hash(context(form));const install=()=>{const forms=Array.from(document.querySelectorAll('form')).filter(f=>!f.__vibeDraftInstalled&&formId(f)&&!denied.test(String(f.id||f.getAttribute('name')||f.getAttribute('aria-label')||'')));for(const form of forms){const initial=fields(form);if(!initial.length)continue;form.__vibeDraftInstalled=true;(window.__vibeDraftForms||(window.__vibeDraftForms=[])).push(form);let generation=0,loaded=null,loadedKey=null,baseline=0,blockedRestore=false,queued=false,timer,resolvePending,pendingWrite=Promise.resolve();const status=document.createElement('section');status.setAttribute('data-vibeos-draft-ui','');status.setAttribute('aria-live','polite');status.style.cssText='display:none;margin:12px 0;padding:12px;border:1px solid #8b98a8;border-radius:8px;background:#f4f7fa;color:#18212b;font:14px system-ui';const message=document.createElement('span');const restore=document.createElement('button');restore.type='button';restore.textContent='Restore saved draft';const discard=document.createElement('button');discard.type='button';discard.textContent='Discard saved draft';restore.style.margin='8px';discard.style.margin='8px';status.append(message,restore,discard);form.prepend(status);const save=document.createElement('button');save.type='button';save.textContent='Save draft';save.style.margin='8px';if(manualOnly(form))form.append(save);const read=async targetKey=>{try{return await window.vibeOS.storage.read(targetKey)}catch{return null}};const write=async(targetKey,snapshot)=>{const values=Object.create(null);for(const x of snapshot)values[x.id]=x.value;try{await window.vibeOS.storage.write(targetKey,{version:1,route:cfg.route,form:formId(form),values,at:Date.now()});return true}catch{return false}};const cancelQueued=()=>{if(timer){clearTimeout(timer);timer=undefined;queued=false;const finish=resolvePending;resolvePending=undefined;finish?.()}};const clear=async targetKey=>{cancelQueued();await pendingWrite;try{await window.vibeOS.storage.write(targetKey,null)}catch{}};const changed=()=>{generation++;if(manualOnly(form))return;const targetKey=key(form);const snapshot=fields(form).map(x=>({id:x.id,value:x.value}));cancelQueued();queued=true;pendingWrite=new Promise(resolve=>{resolvePending=resolve;timer=setTimeout(()=>{timer=undefined;queued=false;const finish=resolvePending;resolvePending=undefined;void write(targetKey,snapshot).finally(()=>finish?.())},120)})};form.addEventListener('input',changed,true);form.addEventListener('change',changed,true);form.addEventListener('reset',()=>{generation++;loaded=null;status.style.display='none';void clear(key(form))},true);form.addEventListener('submit',()=>{form.__vibeDraftSubmitGeneration=generation;form.__vibeDraftSubmitKey=key(form)},true);restore.addEventListener('click',()=>{if(!loaded)return;if(blockedRestore||loadedKey!==key(form)||generation!==baseline){message.textContent='The form has changed since this draft was offered. Keep the newer edits or reload this page to review the saved draft.';restore.disabled=true;return}for(const x of fields(form)){if(Object.prototype.hasOwnProperty.call(loaded.values,x.id))x.el.value=String(loaded.values[x.id])}generation++;message.textContent='Draft restored. Review it before submitting.';restore.disabled=true});discard.addEventListener('click',()=>{const targetKey=loadedKey||key(form);loaded=null;loadedKey=null;status.style.display='none';void clear(targetKey)});save.addEventListener('click',()=>{const targetKey=key(form);const snapshot=fields(form).map(x=>({id:x.id,value:x.value}));void write(targetKey,snapshot).then(ok=>{message.textContent=ok?'Draft saved. It will remain available until you submit or discard it.':'Draft could not be saved. Try again.';restore.disabled=true;status.style.display='block';if(ok){loaded={version:1,route:cfg.route,form:formId(form),values:Object.fromEntries(snapshot.map(x=>[x.id,x.value]))};loadedKey=targetKey;baseline=generation;blockedRestore=false}})});const requestKey=key(form);void read(requestKey).then(value=>{if(key(form)!==requestKey||!value||value.version!==1||value.route!==cfg.route||value.form!==formId(form)||!value.values||typeof value.values!=='object')return;loaded=value;loadedKey=requestKey;baseline=generation;blockedRestore=generation!==0;message.textContent=blockedRestore?'A saved draft exists, but this form changed while it was being checked. Keep these newer edits or reload to review the saved draft.':'A saved draft is available for this form.';restore.disabled=blockedRestore;status.style.display='block'});form.__vibeDraftClear=targetKey=>{loaded=null;loadedKey=null;status.style.display='none';return clear(targetKey)};form.__vibeDraftGeneration=()=>generation}};const original=window.vibeApp;const start=()=>{const begin=()=>{install();if(window.MutationObserver&&document.documentElement)new window.MutationObserver(install).observe(document.documentElement,{childList:true,subtree:true})};if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',begin,{once:true});else begin()};if(original&&typeof original.update==='function'){const wrapped={appId:original.appId,route:original.route,spec:original.spec,ready:original.ready,get:(...args)=>original.get(...args),subscribe:(...args)=>original.subscribe(...args),update:async change=>{const before=Array.from(window.__vibeDraftForms||[]).filter(f=>f.__vibeDraftSubmitGeneration!==undefined).map(f=>({f,g:f.__vibeDraftSubmitGeneration,k:f.__vibeDraftSubmitKey}));try{const result=await original.update(change);for(const {f,g,k} of before)if(f.__vibeDraftGeneration&&f.__vibeDraftGeneration()===g&&key(f)===k)void f.__vibeDraftClear(k);return result}catch(error){throw error}}};try{Object.defineProperty(window,'vibeApp',{value:Object.freeze(wrapped),configurable:true,writable:true})}catch{try{window.vibeApp=Object.freeze(wrapped)}catch{}}}if(original&&original.ready&&typeof original.ready.then==='function')Promise.resolve(original.ready).then(start,()=>{});else start();
})();`;
}

function injectDraftRecovery(html: string, appId: string, route: string) {
  const clean = html.replace(/<script\s+data-vibeos-host-drafts="v1">[\s\S]*?<\/script>/gi, '');
  const script = `<script data-vibeos-host-drafts="v1">${createDraftRecoverySource(appId, route)}</script>`;
  return /<\/head>/i.test(clean) ? clean.replace(/<\/head>/i, `${script}</head>`) : `${script}${clean}`;
}

export function validateAppState(spec: AppSpec, state: unknown) {
  const errors = validateJsonValue(spec.state.schema, state, '$');
  if (errors.length) throw new Error('State update rejected: ' + errors.join('; '));
}

function injectPageRuntime(html: string, source: string) {
  if (html.includes('window.vibeApp=Object.freeze(api)')) throw new Error('Generated page may not replace the host-owned shared state runtime.');
  const script = `<script>${source}</script>`;
  const head = html.match(/<head(?:\s[^>]*)?>/i);
  if (head?.index !== undefined) return html.slice(0, head.index + head[0].length) + script + html.slice(head.index + head[0].length);
  return `<!doctype html><html><head>${script}</head><body>${html}</body></html>`;
}
function validateSchemaDefinition(schema: unknown, depth: number) {
  if (depth > 16 || !isRecord(schema)) throw new Error('State schema must be a bounded JSON Schema object.');
  const allowed = new Set(['type','properties','required','items','additionalProperties','enum','const','minLength','maxLength','pattern','minimum','maximum','minItems','maxItems','minProperties','maxProperties','description']);
  if (Object.keys(schema).some(key => !allowed.has(key))) throw new Error('State schema uses an unsupported keyword.');
  if (schema.type !== undefined && !(['object','array','string','number','integer','boolean','null'].includes(String(schema.type)) || Array.isArray(schema.type) && schema.type.every(type => ['object','array','string','number','integer','boolean','null'].includes(String(type))))) throw new Error('State schema has an unsupported type.');
  if (schema.properties !== undefined) { if (!isRecord(schema.properties)) throw new Error('Schema properties must be an object.'); for (const child of Object.values(schema.properties)) validateSchemaDefinition(child, depth + 1); }
  if (schema.required !== undefined && (!Array.isArray(schema.required) || schema.required.some(key => typeof key !== 'string'))) throw new Error('Schema required must be a string array.');
  if (schema.items !== undefined) validateSchemaDefinition(schema.items, depth + 1);
  if (schema.additionalProperties && typeof schema.additionalProperties === 'object') validateSchemaDefinition(schema.additionalProperties, depth + 1);
  for (const key of ['minLength','maxLength','minItems','maxItems','minProperties','maxProperties'] as const) if (schema[key] !== undefined && (!Number.isSafeInteger(schema[key]) || schema[key]! < 0)) throw new Error(`Schema ${key} must be a nonnegative integer.`);
  for (const key of ['minimum','maximum'] as const) if (schema[key] !== undefined && typeof schema[key] !== 'number') throw new Error(`Schema ${key} must be numeric.`);
  if (schema.description !== undefined && (typeof schema.description !== 'string' || schema.description.length > 1000)) throw new Error('Schema description must be a string no longer than 1000 characters.');
  if (schema.pattern !== undefined && (typeof schema.pattern !== 'string' || schema.pattern.length > 256)) throw new Error('Schema pattern is invalid or too long.');
  if (schema.pattern) { try { new RegExp(schema.pattern); } catch { throw new Error('Schema pattern is invalid.'); } }
}
function matchesType(type: string, value: unknown) {
  return type === 'object' ? isRecord(value) : type === 'array' ? Array.isArray(value) : type === 'integer' ? Number.isInteger(value) : type === 'number' ? typeof value === 'number' && Number.isFinite(value) : type === 'null' ? value === null : typeof value === type;
}
function runtimeIsRecord(value: unknown) { return !!value && typeof value === 'object' && !Array.isArray(value); }
function runtimeMatchesType(type: string, value: unknown) { return type === 'object' ? !!value && typeof value === 'object' && !Array.isArray(value) : type === 'array' ? Array.isArray(value) : type === 'integer' ? Number.isInteger(value) : type === 'number' ? typeof value === 'number' && Number.isFinite(value) : type === 'null' ? value === null : typeof value === type; }
function isRecord(value: unknown): value is Record<string, any> { return !!value && typeof value === 'object' && !Array.isArray(value); }
function shortText(value: unknown, max: number): value is string { return typeof value === 'string' && !!value.trim() && value.length <= max; }
function stableRoute(value: unknown): value is string { return typeof value === 'string' && value !== '/' && value.length <= 180 && /^\/[\p{L}\p{N}._~%+-]+(?:\/[\p{L}\p{N}._~%+-]+)*$/u.test(value) && value.split('/').slice(1).every(part => part !== '.' && part !== '..'); }
function escapeHtml(value: string) { return value.replace(/[&<>"']/g, char => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' })[char]!); }
function readTitle(root: string) { return (JSON.parse(readFileSync(join(root, 'node.json'), 'utf8')) as { title: string }).title; }
const shellCss = `:root{color-scheme:dark;--bg:#171922;--panel:#20232d;--border:#343846;--text:#f3f4f8;--muted:#aeb4c2;--accent:#a6a0fb;font:14px/1.5 system-ui,sans-serif;color:var(--text);background:var(--bg)}*{box-sizing:border-box}body{margin:0;min-height:100vh}.shell{max-width:900px;margin:auto;padding:32px 24px}.eyebrow{font-size:11px;letter-spacing:.14em;color:var(--accent);font-weight:700}h1{margin:8px 0;font-size:clamp(24px,5vw,38px)}header p{max-width:680px;color:var(--muted);margin:0}.views{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;margin-top:28px}.route{display:flex;flex-direction:column;gap:9px;min-height:160px;padding:18px;text-align:left;color:var(--text);background:var(--panel);border:1px solid var(--border);border-radius:12px;cursor:pointer}.route:hover{border-color:var(--accent)}.route-label{font-size:17px;font-weight:700}.route-purpose{flex:1;color:var(--muted)}.route-open{color:var(--accent);font-size:12px}footer{margin-top:20px;color:var(--muted);font-size:12px}@media(prefers-color-scheme:light){:root{color-scheme:light;--bg:#f6f7fb;--panel:white;--border:#e0e2ea;--text:#202432;--muted:#626b7b;--accent:#5c55bf}}`;
