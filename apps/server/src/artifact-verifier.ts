import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { Script } from "node:vm";
import type { EffortLevel } from "@vibeos/shared";

export type VerificationReport = { ok: boolean; errors: string[]; warnings: string[]; scenarios: string[] };
const textExtensions = new Set([".html", ".htm", ".css", ".js", ".mjs"]);
export async function verifyArtifact(root: string, effort: EffortLevel, evidence: string): Promise<VerificationReport> {
  const errors: string[] = []; const warnings: string[] = []; const scenarios: string[] = [];
  const files = walk(root); const known = new Set(files.map(file => resolve(file)));
  for (const file of files) {
    if (!textExtensions.has(extname(file))) continue;
    const text = readFileSync(file, "utf8");
    for (const script of inlineScripts(text)) {
      try { new Script(script.source, { filename: file }); }
      catch (cause) { errors.push(file + ": invalid JavaScript syntax" + (cause instanceof Error ? ` (${cause.message})` : "")); }
    }
    // Static assets are declared in markup and CSS. JavaScript often contains
    // runtime URLs (Blob, object URLs, fetch targets), which are not files that
    // must exist in the artifact tree.
    for (const source of localReferences(text, extname(file))) {
      const clean = source.split(/[?#]/)[0]; if (!clean || clean.startsWith("#") || /^(data:|blob:|https?:|mailto:|javascript:)/i.test(clean)) continue;
      const target = resolve(dirname(file), clean);
      if (!target.startsWith(resolve(root)) || !known.has(target)) errors.push(file + ": missing local asset " + source);
    }
    if (/<script[^>]+src=["']https?:/i.test(text) || /<link[^>]+href=["']https?:/i.test(text)) warnings.push(file + ": external runtime dependency");
    if (effort !== "fast") {
      const behavior = text + linkedScriptText(text, file, known);
      for (const control of visibleButtons(text)) {
        if (!hasControlBehavior(control, behavior, text)) errors.push(file + ": dead visible control" + (control.id ? ` #${control.id}` : ""));
      }
    }
  }
  const report = { ok: errors.length === 0, errors, warnings, scenarios }; mkdirSync(evidence, { recursive: true }); writeFileSync(join(evidence, "verification.json"), JSON.stringify(report, null, 2) + "\n"); return report;
}
function walk(root: string): string[] { const files: string[] = []; for (const entry of readdirSync(root, { withFileTypes: true })) { if (entry.name === "data") continue; const path = join(root, entry.name); if (entry.isDirectory()) files.push(...walk(path)); else if (entry.isFile()) files.push(path); } return files; }
function localReferences(text: string, extension: string) {
  if (extension === '.js' || extension === '.mjs') return [];
  const values: string[] = [];
  const pattern = extension === '.css'
    ? /url\(\s*["']?([^"')]+)["']?\s*\)/gi
    : /(?:src|href)\s*=\s*["']([^"']+)["']/gi;
  for (const match of text.matchAll(pattern)) values.push(match[1]);
  return values;
}

type VisibleButton = { id?: string; attributes: string; index: number };
function visibleButtons(text: string): VisibleButton[] {
  const buttons: VisibleButton[] = [];
  for (const match of text.matchAll(/<button\b([^>]*)>/gi)) {
    const attributes = match[1];
    if (/\bhidden\b|aria-hidden\s*=\s*["']true["']|display\s*:\s*none|visibility\s*:\s*hidden/i.test(attributes)) continue;
    const id = attributes.match(/\bid\s*=\s*["']([^"']+)["']/i)?.[1];
    if (!/\bdisabled\b|aria-disabled\s*=\s*["']true["']/i.test(attributes)) buttons.push({ id, attributes, index: match.index ?? 0 });
  }
  return buttons;
}

function isAssociatedNativeReset(control: VisibleButton, html: string): boolean {
  const type = control.attributes.match(/\btype\s*=\s*["']?([\w-]+)/i)?.[1]?.toLowerCase();
  if (type !== 'reset') return false;
  const formId = control.attributes.match(/\bform\s*=\s*["']([^"']+)["']/i)?.[1];
  if (formId) return [...html.matchAll(/<form\b([^>]*)>/gi)].some(match => match[1].match(/\bid\s*=\s*["']([^"']+)["']/i)?.[1] === formId);
  const before = html.slice(0, control.index);
  const lastOpen = [...before.matchAll(/<form\b[^>]*>/gi)].at(-1);
  const lastClose = [...before.matchAll(/<\/form\s*>/gi)].at(-1);
  return Boolean(lastOpen && (!lastClose || (lastOpen.index ?? -1) > (lastClose.index ?? -1)));
}

function linkedScriptText(html: string, file: string, known: Set<string>): string {
  const source: string[] = [];
  for (const match of html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
    const target = resolve(dirname(file), match[1].split(/[?#]/)[0]);
    if (known.has(target)) {
      try { source.push(readFileSync(target, "utf8")); } catch {}
    }
  }
  return source.join("\n");
}

function inlineScripts(html: string) {
  const scripts: Array<{ source: string; type: string }> = [];
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (/\bsrc\s*=/.test(match[1])) continue;
    const type = match[1].match(/\btype\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase() ?? "";
    if (type && !['text/javascript', 'application/javascript', 'module'].includes(type)) continue;
    if (match[2].trim()) scripts.push({ source: match[2], type });
  }
  return scripts;
}

function hasControlBehavior(control: VisibleButton, source: string, html: string): boolean {
  if (isAssociatedNativeReset(control, html)) return true;
  if (hasFormSubmitBehavior(control, source, html)) return true;
  if (/\bonclick\s*=\s*["'][^"']+/.test(control.attributes) || /\.onclick\s*=/.test(source)) return true;
  if (!/(addEventListener\s*\(|\.onclick\s*=)/i.test(source)) return false;
  if (!control.id) return true;
  const id = escapeRegExp(control.id);
  if (new RegExp(`getElementById\\(\\s*["']${id}["']\\s*\\)|querySelector(?:All)?\\(\\s*["'][^"']*#${id}(?:["'])`, "i").test(source)
    || new RegExp(`(?:data-[\\w-]+|class)\\s*=\\s*["'][^"']*${id}[^"']*["']`, "i").test(source)) return true;
  // Accept a local, explicit selector helper when a control is bound through
  // a variable, such as clearButton = $('#clear'). This covers common compact
  // generated code without treating an unrelated event listener as proof.
  const selectorHelper = /function\s+\$\s*\([^)]*\)\s*\{\s*return\s+document\.querySelector\s*\(/i.test(source)
    || /(?:const|let|var)\s+\$\s*=\s*(?:\([^)]*\)|[\w$]+)\s*=>\s*document\.querySelector\s*\(/i.test(source)
    || /(?:const|let|var)\s+\$\s*=\s*(?:async\s*)?function(?:\s+[\w$]+)?\s*\([^)]*\)\s*\{\s*return\s+document\.querySelector\s*\(/i.test(source);
  const idHelper = /function\s+\$\s*\([^)]*\)\s*\{\s*return\s+document\.getElementById\s*\(/i.test(source)
    || /(?:const|let|var)\s+\$\s*=\s*(?:\([^)]*\)|[\w$]+)\s*=>\s*document\.getElementById\s*\(/i.test(source)
    || /(?:const|let|var)\s+\$\s*=\s*(?:async\s*)?function(?:\s+[\w$]+)?\s*\([^)]*\)\s*\{\s*return\s+document\.getElementById\s*\(/i.test(source);
  const helper = selectorHelper || idHelper;
  if (!helper) return hasInlineClosestControlBehavior(id, source) || hasDelegatedControlBehavior(id, source);
  const selector = selectorHelper ? `#${control.id}` : control.id;
  const alias = new RegExp(`(?:^|[\\s,;{])\\s*(?:let\\s+|const\\s+|var\\s+)?([\\w$]+)\\s*=\\s*\\$\\(\\s*["']${escapeRegExp(selector)}["']\\s*\\)`, "im").exec(source)?.[1];
  const directTarget = `\\$\\(\\s*["']${escapeRegExp(selector)}["']\\s*\\)`;
  const direct = selectorBoundListenerHasEffect(source, directTarget, 'click');
  const aliasTarget = alias ? `\\b${escapeRegExp(alias)}\\b` : '';
  return direct || Boolean(alias && selectorBoundListenerHasEffect(source, aliasTarget, 'click'))
    || hasInlineClosestControlBehavior(id, source)
    || hasDelegatedControlBehavior(id, source);
}

function selectorBoundListenerHasEffect(source: string, targetPattern: string, eventName: string, requirePreventDefault = false) {
  const binding = new RegExp(`${targetPattern}\\.addEventListener\\s*\\(\\s*["']${eventName}["']\\s*,`, 'gi');
  for (const match of source.matchAll(binding)) {
    const start = (match.index ?? 0) + match[0].length;
    const tail = source.slice(start, start + 320);
    const fn = /^\s*(?:async\s*)?function(?:\s+[\w$]+)?\s*\([^)]*\)\s*/.exec(tail);
    if (fn) {
      const open = start + fn[0].length;
      const body = source[open] === '{' ? balancedBlock(source, open) : undefined;
      if (body !== undefined && (!requirePreventDefault || /\bpreventDefault\s*\(/.test(body)) && hasEventActionEffect(body, source)) return true;
      continue;
    }
    const arrow = /^\s*(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*=>\s*/.exec(tail);
    if (!arrow) continue;
    const open = start + arrow[0].length;
    if (source[open] === '{') {
      const body = balancedBlock(source, open);
      if (body !== undefined && (!requirePreventDefault || /\bpreventDefault\s*\(/.test(body)) && hasEventActionEffect(body, source)) return true;
    } else { const body = tail.slice(arrow[0].length).split(/[;)]/)[0]; if ((!requirePreventDefault || /\bpreventDefault\s*\(/.test(body)) && hasEventActionEffect(body, source)) return true; }
  }
  return false;
}

function hasFormSubmitBehavior(control: VisibleButton, source: string, html: string) {
  const open = html.toLowerCase().lastIndexOf('<form', control.index);
  if (open < 0) return false;
  const close = html.toLowerCase().indexOf('</form', control.index);
  if (close < 0) return false;
  const form = html.slice(open, html.indexOf('>', open) + 1);
  if (/\btype\s*=\s*["'](?:button|reset)["']/i.test(control.attributes)) return false;
  const inline = form.match(/\bonsubmit\s*=\s*["']([^"']+)/i)?.[1];
  if (inline) return /(?:return\s+false|preventDefault\s*\()/i.test(inline) && /\w+\s*\(/.test(inline);
  const id = form.match(/\bid\s*=\s*["']([^"']+)["']/i)?.[1];
  if (!id) return false;
  const escaped = escapeRegExp(id);
  const selector = `document\\.(?:getElementById\\(\\s*["']${escaped}["']\\s*\\)|querySelector\\(\\s*["']#${escaped}["']\\s*\\))`;
  let target = new RegExp(`(${selector})\\.addEventListener\\(\\s*["']submit["']\\s*,`, 'i').test(source) ? selector : '';
  if (!target) {
    const alias = new RegExp(`(?:const|let|var)\\s+([\\w$]+)\\s*=\\s*${selector}\\s*;`, 'i').exec(source)?.[1];
    if (alias && new RegExp(`\\b${escapeRegExp(alias)}\\.addEventListener\\(\\s*["']submit["']\\s*,`, 'i').test(source)) target = escapeRegExp(alias);
  }
  if (!target) {
    const selectorHelper = /function\s+\$\s*\([^)]*\)\s*\{\s*return\s+document\.querySelector\s*\(/i.test(source)
      || /(?:const|let|var)\s+\$\s*=\s*(?:async\s*)?function(?:\s+[\w$]+)?\s*\([^)]*\)\s*\{\s*return\s+document\.querySelector\s*\(/i.test(source)
      || /(?:const|let|var)\s+\$\s*=\s*(?:\([^)]*\)|[\w$]+)\s*=>\s*document\.querySelector\s*\(/i.test(source);
    const idHelper = /function\s+\$\s*\([^)]*\)\s*\{\s*return\s+document\.getElementById\s*\(/i.test(source)
      || /(?:const|let|var)\s+\$\s*=\s*(?:async\s*)?function(?:\s+[\w$]+)?\s*\([^)]*\)\s*\{\s*return\s+document\.getElementById\s*\(/i.test(source)
      || /(?:const|let|var)\s+\$\s*=\s*(?:\([^)]*\)|[\w$]+)\s*=>\s*document\.getElementById\s*\(/i.test(source);
    if (selectorHelper || idHelper) {
      const argument = selectorHelper ? `#${id}` : id;
      const targetPattern = `\\$\\(\\s*["']${escapeRegExp(argument)}["']\\s*\\)`;
      if (selectorBoundListenerHasEffect(source, targetPattern, 'submit', true)) return true;
      const alias = new RegExp(`(?:^|[\\s,;{])\\s*(?:const\\s+|let\\s+|var\\s+)?([\\w$]+)\\s*=\\s*${targetPattern}`, 'im').exec(source)?.[1];
      if (alias) {
        const aliasTarget = `\\b${escapeRegExp(alias)}\\b`;
        if (new RegExp(`${aliasTarget}\\.addEventListener\\s*\\(\\s*["']submit["']`, 'i').test(source)
          && selectorBoundListenerHasEffect(source, aliasTarget, 'submit', true)) return true;
      }
    }
    return delegatedSubmitBody(source, id);
  }
  const binding = new RegExp(`${target}\\.addEventListener\\(\\s*["']submit["']\\s*,\\s*([\\w$]+|(?:async\\s*)?(?:\\([^)]*\\)|[\\w$]+)\\s*=>)`, 'i').exec(source);
  if (!binding) return false;
  const callback = binding[1];
  let body = '';
  if (/^[\\w$]+$/.test(callback)) {
    const named = new RegExp(`(?:function\\s+${escapeRegExp(callback)}\\s*\\([^)]*\\)|(?:const|let|var)\\s+${escapeRegExp(callback)}\\s*=\\s*(?:async\\s*)?(?:\\([^)]*\\)|[\\w$]+)\\s*=>)\\s*\\{`, 'm').exec(source);
    if (!named) return false;
    body = balancedBlock(source, named.index + named[0].lastIndexOf('{')) ?? '';
  } else {
    const callbackStart = binding.index + binding[0].length;
    const openBody = source.indexOf('{', callbackStart);
    if (openBody < 0 || openBody - callbackStart > 32) return false;
    body = balancedBlock(source, openBody) ?? '';
  }
  const durablyUpdates = hasVibeAppUpdate(body, source);
  if (/preventDefault\s*\(/.test(body) && durablyUpdates) return true;
  return delegatedSubmitBody(source, id);
}

function hasVibeAppUpdate(body: string, completeSource: string) {
  if (/(?:window\s*\.\s*)?vibeApp\s*\.\s*update\s*\(/.test(body)) return true;
  const aliases = new Set<string>();
  for (const match of completeSource.matchAll(/\b(?:const|let|var)\s+([\w$]+)\s*=\s*(?:window\s*\.\s*)?vibeApp\b/g)) aliases.add(match[1]);
  for (const match of completeSource.matchAll(/\b([\w$]+)\s*=\s*window\s*\.\s*vibeApp\b/g)) aliases.add(match[1]);
  return [...aliases].some(alias => new RegExp(`\\b${escapeRegExp(alias)}\\s*\\.\\s*update\\s*\\(`).test(body));
}

function inlineListenerBodies(source: string, eventName: 'click' | 'pointerup' | 'change' | 'submit') {
  const result: Array<{ parameter: string; body: string }> = [];
  const listener = new RegExp(`\\baddEventListener\\s*\\(\\s*["']${eventName}["']\\s*,`, 'gi');
  for (const match of source.matchAll(listener)) {
    const tailStart = (match.index ?? 0) + match[0].length;
    const tail = source.slice(tailStart, tailStart + 240);
    const arrow = /^(?:\s*async\s*)?(?:\(\s*([\w$]+)[^)]*\)|([\w$]+))\s*=>\s*/.exec(tail);
    if (arrow) {
      const parameter = arrow[1] ?? arrow[2];
      const open = tailStart + arrow[0].length;
      if (source[open] !== '{') continue;
      const body = balancedBlock(source, open);
      if (body !== undefined) result.push({ parameter, body });
      continue;
    }
    const fn = /^\s*(?:async\s*)?function(?:\s+[\w$]+)?\s*\(\s*([\w$]+)[^)]*\)\s*/.exec(tail);
    if (!fn) continue;
    const parameter = fn[1];
    const open = tailStart + fn[0].length;
    if (source[open] !== '{') continue;
    const body = balancedBlock(source, open);
    if (body !== undefined) result.push({ parameter, body });
  }
  return result;
}

function hasInlineClosestControlBehavior(id: string, source: string) {
  const escapedId = escapeRegExp(id);
  for (const { parameter, body } of inlineListenerBodies(source, 'click')) {
    const direct = new RegExp(`if\\s*\\(\\s*${escapeRegExp(parameter)}\\.target\\.closest\\(\\s*["']#${escapedId}["']\\s*\\)\\s*\\)\\s*\\{`).exec(body);
    if (direct) {
      const open = direct.index + direct[0].lastIndexOf('{');
      const action = balancedBlock(body, open);
      if (action && hasEventActionEffect(action, source)) return true;
    }
    const alias = new RegExp(`(?:const|let|var)\\s+([\\w$]+)\\s*=\\s*${escapeRegExp(parameter)}\\.target\\.closest\\(\\s*["']#${escapedId}["']\\s*\\)`).exec(body)?.[1];
    if (!alias) continue;
    const branch = new RegExp(`if\\s*\\(\\s*${escapeRegExp(alias)}\\s*\\)\\s*\\{`).exec(body);
    if (!branch) continue;
    const open = branch.index + branch[0].lastIndexOf('{');
    const action = balancedBlock(body, open);
    if (action && hasEventActionEffect(action, source)) return true;
  }
  return false;
}

function delegatedSubmitBody(source: string, formId: string) {
  const escapedId = escapeRegExp(formId);
  for (const { parameter, body } of inlineListenerBodies(source, 'submit')) {
    const targetAlias = new RegExp(`(?:const|let|var)\\s+([\\w$]+)\\s*=\\s*${escapeRegExp(parameter)}\\.target\\b`).exec(body)?.[1];
    const exactId = targetAlias && new RegExp(`\\b${escapeRegExp(targetAlias)}\\.id\\s*(?:===|==|!==|!=)\\s*["']${escapedId}["']`).test(body);
    const exactClosest = new RegExp(`${escapeRegExp(parameter)}\\.target\\.closest\\(\\s*["']#${escapedId}["']\\s*\\)`).test(body);
    if ((!exactId && !exactClosest) || !/preventDefault\s*\(/.test(body) || !hasEventActionEffect(body, source)) continue;
    return true;
  }
  return false;
}

function hasDirectUiEffect(body: string) {
  return /\.\s*(?:reset|submit|focus|scrollIntoView)\s*\(/.test(body)
    || /\.\s*classList\s*\.\s*(?:add|remove|toggle)\s*\(/.test(body)
    || /\.\s*(?:textContent|innerHTML|value|disabled|checked|scrollTop)\s*(?:=(?!=)|\+=)/.test(body);
}

function hasEventActionEffect(body: string, completeSource: string): boolean {
  if (hasVibeAppUpdate(body, completeSource) || /(?:window\s*\.\s*)?vibeOS\s*\.\s*(?:navigate|dispatch|notify)\s*\(/.test(body) || hasDirectUiEffect(body)) return true;
  if (/\b(?:ui|state|draft)\s*\.\s*[\w$]+\s*(?:\+\+|--|=(?!=))/.test(body) && /\b(?:render|setMsg|toast)\s*\(/.test(body)) return true;
  const callNames = [...body.matchAll(/\b([\w$]+)\s*\(/g)].map(match => match[1]);
  for (const name of new Set(callNames)) {
    const declaration = new RegExp(`(?:async\\s+)?function\\s+${escapeRegExp(name)}\\s*\\([^)]*\\)\\s*\\{`, 'm').exec(completeSource);
    if (!declaration) continue;
    const open = declaration.index + declaration[0].lastIndexOf('{');
    const action = balancedBlock(completeSource, open);
    if (action && (hasVibeAppUpdate(action, completeSource) || /(?:window\s*\.\s*)?vibeOS\s*\.\s*(?:navigate|dispatch|notify)\s*\(/.test(action) || hasDirectUiEffect(action))) return true;
  }
  return false;
}

function hasDelegatedControlBehavior(id: string, source: string) {
  const escapedId = escapeRegExp(id);
  for (const binding of source.matchAll(/\baddEventListener\s*\(\s*['"](?:click|pointerup|change)['"]\s*,\s*([\w$]+)\s*\)/gi)) {
    const name = binding[1];
    const declaration = new RegExp(`(?:function\\s+${escapeRegExp(name)}\\s*\\(([^)]*)\\)|(?:const|let|var)\\s+${escapeRegExp(name)}\\s*=\\s*\\(([^)]*)\\)\\s*=>)\\s*\\{`, 'm').exec(source);
    if (!declaration) continue;
    const open = declaration.index + declaration[0].lastIndexOf('{');
    const body = balancedBlock(source, open);
    if (!body) continue;
    const parameter = (declaration[1] ?? declaration[2] ?? '').trim().split(',')[0]?.trim();
    if (!parameter) continue;
    const targets = new Set([parameter]);
    for (const match of body.matchAll(new RegExp(`(?:const|let|var)\\s+([\\w$]+)\\s*=\\s*${escapeRegExp(parameter)}\\.target\\b`, 'g'))) targets.add(match[1]);
    for (const target of targets) {
      const check = new RegExp(`(?:\\b${escapeRegExp(target)}\\.id\\s*={1,3}\\s*["']${escapedId}["']|\\b${escapeRegExp(target)}\\.(?:matches|closest)\\s*\\(\\s*["']#${escapedId}["']\\s*\\))`, 'i').exec(body);
      if (!check) continue;
      const tail = body.slice(check.index + check[0].length, check.index + check[0].length + 1000);
      const branch = /^\s*\{([\s\S]*?)\}/.exec(tail)?.[1] ?? tail.slice(0, 300);
      if (/\b[\w$]+\s*\(/.test(branch) || /(?:\+\+|--|(?<![=!<>])=(?!=))/.test(branch)) return true;
    }
  }
  return false;
}

function balancedBlock(source: string, open: number) {
  let depth = 0;
  let quote = '';
  let escaped = false;
  for (let index = open; index < source.length; index++) {
    const character = source[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === quote) quote = '';
      continue;
    }
    if (character === '"' || character === "'" || character === '`') { quote = character; continue; }
    if (character === '{') depth++;
    else if (character === '}' && --depth === 0) return source.slice(open + 1, index);
  }
  return undefined;
}

function escapeRegExp(value: string): string { return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
