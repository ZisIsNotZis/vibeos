import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { verifyArtifact } from "./artifact-verifier.js";

test("artifact verifier rejects broken local assets before publication", async () => {
  const root = mkdtempSync(join(tmpdir(), "vibeos-verify-"));
  writeFileSync(join(root, "node.json"), JSON.stringify({ id: "app-example", title: "Example", kind: "app", entry: "entry.html", children: [] }));
  writeFileSync(join(root, "entry.html"), "<!doctype html><html><body><img src=\"missing.png\"></body></html>");
  const report = await verifyArtifact(root, "fast", join(root, "evidence"));
  assert.equal(report.ok, false);
  assert.match(report.errors.join(" "), /missing local asset/);
});

test("artifact verifier accepts a loadable identity artifact without browser work", async () => {
  const root = mkdtempSync(join(tmpdir(), "vibeos-verify-")); mkdirSync(join(root, "evidence"));
  writeFileSync(join(root, "node.json"), JSON.stringify({ id: "app-example", title: "Example", kind: "app", children: [] }));
  const report = await verifyArtifact(root, "quality", join(root, "evidence"));
  assert.deepEqual(report, { ok: true, errors: [], warnings: [], scenarios: [] });
});

test("artifact verifier permits browser-native Blob export code while checking static assets", async () => {
  const root = mkdtempSync(join(tmpdir(), "vibeos-verify-")); mkdirSync(join(root, "evidence"));
  writeFileSync(join(root, "node.json"), JSON.stringify({ id: "app-example", title: "Example", kind: "app", entry: "entry.html", children: [] }));
  writeFileSync(join(root, "entry.html"), '<!doctype html><html><head><script src="app.js"></script></head><body><img src="icon.svg"></body></html>');
  writeFileSync(join(root, "icon.svg"), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><path d="M0 0h1v1z"/></svg>');
  writeFileSync(join(root, "app.js"), 'const blob=new Blob(["ok"],{type:"text/plain"}); const url=URL.createObjectURL(blob); const a=document.createElement("a"); a.href=url; a.download="note.txt"; a.click();');
  const report = await verifyArtifact(root, "quality", join(root, "evidence"));
  assert.equal(report.ok, true, report.errors.join("\n"));
});

test("quality verifier catches malformed generated inline JavaScript without executing it", async () => {
  const root = mkdtempSync(join(tmpdir(), "vibeos-verify-syntax-")); mkdirSync(join(root, "evidence"));
  writeFileSync(join(root, "node.json"), JSON.stringify({ id: "app-example", title: "Example", kind: "app", entry: "entry.html", children: [] }));
  writeFileSync(join(root, "entry.html"), '<!doctype html><html><body><button id="save">Save</button><script>const answer = ; window.sideEffect = true;</script></body></html>');
  const report = await verifyArtifact(root, "quality", join(root, "evidence"));
  assert.equal(report.ok, false);
  assert.match(report.errors.join(" "), /invalid JavaScript syntax/);
  assert.equal((globalThis as any).sideEffect, undefined);
});

test("quality verification rejects a visible control with no behavior", async () => {
  const root = mkdtempSync(join(tmpdir(), "vibeos-verify-")); mkdirSync(join(root, "evidence"));
  writeFileSync(join(root, "node.json"), JSON.stringify({ id: "app-example", title: "Example", kind: "app", entry: "entry.html", children: [] }));
  writeFileSync(join(root, "entry.html"), '<!doctype html><html><body><button id="next">Open next</button></body></html>');
  const report = await verifyArtifact(root, "quality", join(root, "evidence"));
  assert.equal(report.ok, false);
  assert.match(report.errors.join(" "), /dead visible control/);
});

test("quality verification accepts a control wired to child navigation", async () => {
  const root = mkdtempSync(join(tmpdir(), "vibeos-verify-")); mkdirSync(join(root, "evidence"));
  writeFileSync(join(root, "node.json"), JSON.stringify({ id: "app-example", title: "Example", kind: "app", entry: "entry.html", children: [] }));
  writeFileSync(join(root, "entry.html"), '<!doctype html><html><body><button id="next">Open next</button><script>document.getElementById("next").addEventListener("click", () => window.vibeOS.navigate("/next", "destination"));</script></body></html>');
  const report = await verifyArtifact(root, "quality", join(root, "evidence"));
  assert.equal(report.ok, true, report.errors.join("\n"));
});

test("quality verification accepts a control wired to an app-owned AI command", async () => {
  const root = mkdtempSync(join(tmpdir(), "vibeos-verify-")); mkdirSync(join(root, "evidence"));
  writeFileSync(join(root, "node.json"), JSON.stringify({ id: "app-example", title: "Example", kind: "app", entry: "entry.html", children: [] }));
  writeFileSync(join(root, "entry.html"), '<!doctype html><html><body><button id="ask">Ask</button><script>document.getElementById("ask").addEventListener("click", () => window.vibeOS.ai.command("help", { scope: "app", output: "result" }));</script></body></html>');
  const report = await verifyArtifact(root, "quality", join(root, "evidence"));
  assert.equal(report.ok, true, report.errors.join("\n"));
});

test("quality verification accepts an exact control bound through a local selector helper alias", async () => {
  const root = mkdtempSync(join(tmpdir(), "vibeos-verify-")); mkdirSync(join(root, "evidence"));
  writeFileSync(join(root, "node.json"), JSON.stringify({ id: "app-example", title: "Example", kind: "app", entry: "entry.html", children: [] }));
  writeFileSync(join(root, "entry.html"), '<!doctype html><html><body><button id="clear-checked">Clear checked</button><button id="empty">Empty</button><script>function $(s){return document.querySelector(s);} var clearButton=$("#clear-checked"); clearButton.addEventListener("click",function(){window.vibeApp.update(state=>{state.items=[]})});</script></body></html>');
  const report = await verifyArtifact(root, "quality", join(root, "evidence"));
  assert.equal(report.ok, false);
  assert.deepEqual(report.errors, [`${join(root, "entry.html")}: dead visible control #empty`]);
});

test("quality verification rejects a selector alias without an event binding", async () => {
  const root = mkdtempSync(join(tmpdir(), "vibeos-verify-")); mkdirSync(join(root, "evidence"));
  writeFileSync(join(root, "node.json"), JSON.stringify({ id: "app-example", title: "Example", kind: "app", entry: "entry.html", children: [] }));
  writeFileSync(join(root, "entry.html"), '<!doctype html><html><body><button id="clear">Clear</button><script>function $(s){return document.querySelector(s);} var clearButton=$("#clear");</script></body></html>');
  const report = await verifyArtifact(root, "quality", join(root, "evidence"));
  assert.equal(report.ok, false);
  assert.match(report.errors.join(" "), /dead visible control #clear/);
});

test("quality verification accepts getElementById helper bindings for back and dynamic controls", async () => {
  const root = mkdtempSync(join(tmpdir(), "vibeos-verify-")); mkdirSync(join(root, "evidence"));
  writeFileSync(join(root, "node.json"), JSON.stringify({ id: "app-example", title: "Example", kind: "app", entry: "entry.html", children: [] }));
  writeFileSync(join(root, "entry.html"), `<!doctype html><html><body><button id="back">Back</button><div id="detail"></div><script>const $=id=>document.getElementById(id);$("back").addEventListener("click",()=>window.vibeOS.navigate("/","destination"));function render(){$("detail").innerHTML='<button id="open-requests">Open requests</button>';const open=$("open-requests");if(open)open.addEventListener("click",()=>window.vibeOS.navigate("/requests","destination"));}</script></body></html>`);
  const report = await verifyArtifact(root, "quality", join(root, "evidence"));
  assert.equal(report.ok, true, report.errors.join("\n"));
});

test("quality verification accepts an inline delegated target branch for the exact visible control", async () => {
  const root = mkdtempSync(join(tmpdir(), "vibeos-verify-")); mkdirSync(join(root, "evidence"));
  writeFileSync(join(root, "node.json"), JSON.stringify({ id: "app-example", title: "Example", kind: "app", entry: "entry.html", children: [] }));
  writeFileSync(join(root, "entry.html"), '<!doctype html><html><body><button id="back">Back</button><script>document.addEventListener("click",async event=>{const back=event.target.closest("#back");if(back){window.vibeOS.navigate("/","destination");return}});</script></body></html>');
  const report = await verifyArtifact(root, "quality", join(root, "evidence"));
  assert.equal(report.ok, true, report.errors.join("\n"));
});

test("quality verification rejects an inline delegated branch for a different control", async () => {
  const root = mkdtempSync(join(tmpdir(), "vibeos-verify-")); mkdirSync(join(root, "evidence"));
  writeFileSync(join(root, "node.json"), JSON.stringify({ id: "app-example", title: "Example", kind: "app", entry: "entry.html", children: [] }));
  writeFileSync(join(root, "entry.html"), '<!doctype html><html><body><button id="back">Back</button><script>document.addEventListener("click",async event=>{const cancel=event.target.closest("#cancel");if(cancel){window.vibeOS.navigate("/","destination");return}});</script></body></html>');
  const report = await verifyArtifact(root, "quality", join(root, "evidence"));
  assert.equal(report.ok, false);
  assert.match(report.errors.join(" "), /dead visible control #back/);
});

test("quality verification accepts a visible control handled by an explicit delegated target-id branch", async () => {
  const root = mkdtempSync(join(tmpdir(), "vibeos-verify-")); mkdirSync(join(root, "evidence"));
  writeFileSync(join(root, "node.json"), JSON.stringify({ id: "app-example", title: "Example", kind: "app", entry: "entry.html", children: [] }));
  writeFileSync(join(root, "entry.html"), '<!doctype html><html><body><button id="confirmBtn">Confirm</button><script>function onMainClick(ev){var t=ev.target;if(t.id==="confirmBtn"){state.confirmed=true;render();}}document.getElementById("main").addEventListener("click",onMainClick);</script></body></html>');
  const report = await verifyArtifact(root, "quality", join(root, "evidence"));
  assert.equal(report.ok, true, report.errors.join("\n"));
});

test("quality verification rejects delegated listeners that do not act on the visible control", async () => {
  const root = mkdtempSync(join(tmpdir(), "vibeos-verify-")); mkdirSync(join(root, "evidence"));
  writeFileSync(join(root, "node.json"), JSON.stringify({ id: "app-example", title: "Example", kind: "app", entry: "entry.html", children: [] }));
  writeFileSync(join(root, "entry.html"), '<!doctype html><html><body><button id="confirmBtn">Confirm</button><script>function onClick(ev){if(ev.target.id==="cancelBtn"){cancel();}}document.addEventListener("click",onClick);function confirm(){state.confirmed=true;}</script></body></html>');
  const report = await verifyArtifact(root, "quality", join(root, "evidence"));
  assert.equal(report.ok, false);
  assert.match(report.errors.join(" "), /dead visible control #confirmBtn/);
});

test("quality verification accepts a submit control bound to its form and durable update", async () => {
  const root = mkdtempSync(join(tmpdir(), "vibeos-verify-")); mkdirSync(join(root, "evidence"));
  writeFileSync(join(root, "node.json"), JSON.stringify({ id: "app-example", title: "Example", kind: "app", entry: "entry.html", children: [] }));
  writeFileSync(join(root, "entry.html"), '<!doctype html><html><body><form id="record-form"><input id="record"><button id="submit" type="submit">Save record</button></form><script>const form=document.getElementById("record-form");form.addEventListener("submit",async event=>{event.preventDefault();await window.vibeApp.update(state=>{state.record=document.getElementById("record").value;});});</script></body></html>');
  const report = await verifyArtifact(root, "quality", join(root, "evidence"));
  assert.equal(report.ok, true, report.errors.join("\n"));
});

test("quality verification rejects a submit handler registered on a different form", async () => {
  const root = mkdtempSync(join(tmpdir(), "vibeos-verify-")); mkdirSync(join(root, "evidence"));
  writeFileSync(join(root, "node.json"), JSON.stringify({ id: "app-example", title: "Example", kind: "app", entry: "entry.html", children: [] }));
  writeFileSync(join(root, "entry.html"), '<!doctype html><html><body><form id="record-form"><input id="record"><button id="submit" type="submit">Save record</button></form><form id="other-form"></form><script>const other=document.getElementById("other-form");other.addEventListener("submit",event=>{event.preventDefault();window.vibeApp.update(state=>{state.ok=true;});});</script></body></html>');
  const report = await verifyArtifact(root, "quality", join(root, "evidence"));
  assert.equal(report.ok, false);
  assert.match(report.errors.join(" "), /dead visible control #submit/);
});

test("disabled submit controls remain exempt from live action checks", async () => {
  const root = mkdtempSync(join(tmpdir(), "vibeos-verify-")); mkdirSync(join(root, "evidence"));
  writeFileSync(join(root, "node.json"), JSON.stringify({ id: "app-example", title: "Example", kind: "app", entry: "entry.html", children: [] }));
  writeFileSync(join(root, "entry.html"), '<!doctype html><html><body><form id="record-form"><button type="submit" disabled>Save record</button></form></body></html>');
  const report = await verifyArtifact(root, "quality", join(root, "evidence"));
  assert.equal(report.ok, true, report.errors.join("\n"));
});

test("quality verification accepts an exact delegated form branch and aliased host update", async () => {
  const root = mkdtempSync(join(tmpdir(), "vibeos-verify-")); mkdirSync(join(root, "evidence"));
  writeFileSync(join(root, "node.json"), JSON.stringify({ id: "app-example", title: "Example", kind: "app", entry: "entry.html", children: [] }));
  writeFileSync(join(root, "entry.html"), '<!doctype html><html><body><form id="record-form"><button type="submit">Save</button></form><script>const app=window.vibeApp;document.addEventListener("submit",async event=>{const form=event.target;if(!form||form.id!=="record-form")return;event.preventDefault();await app.update(draft=>{draft.saved=true})});</script></body></html>');
  const report = await verifyArtifact(root, "quality", join(root, "evidence"));
  assert.equal(report.ok, true, report.errors.join("\n"));
});

test("quality verification rejects a delegated submit branch for a different form", async () => {
  const root = mkdtempSync(join(tmpdir(), "vibeos-verify-")); mkdirSync(join(root, "evidence"));
  writeFileSync(join(root, "node.json"), JSON.stringify({ id: "app-example", title: "Example", kind: "app", entry: "entry.html", children: [] }));
  writeFileSync(join(root, "entry.html"), '<!doctype html><html><body><form id="record-form"><button id="submit" type="submit">Save</button></form><script>const app=window.vibeApp;document.addEventListener("submit",async event=>{const form=event.target;if(!form||form.id!=="other-form")return;event.preventDefault();await app.update(draft=>{draft.saved=true})});</script></body></html>');
  const report = await verifyArtifact(root, "quality", join(root, "evidence"));
  assert.equal(report.ok, false);
  assert.match(report.errors.join(" "), /dead visible control/);
});

test("quality verifier accepts exact anonymous delegated handlers and keeps selector, effect, and form negative controls", async () => {
  const create = (html: string, label: string) => {
    const root = mkdtempSync(join(tmpdir(), `vibeos-delegated-${label}-`));
    writeFileSync(join(root, "node.json"), JSON.stringify({ id: `app-${label}`, title: "Diagnostic", kind: "app", entry: "index.html", children: [] }));
    writeFileSync(join(root, "index.html"), html);
    return root;
  };
  const verify = (root: string) => verifyArtifact(root, "quality", join(root, "evidence"));
  const positive = create(`<!doctype html><html><body><button id="back">Back</button><button id="suggestBtn">Suggest</button><form id="propForm"><button id="confirmBtn" type="submit">Confirm</button></form><script>var app=window.vibeApp;document.addEventListener('click', function(event){if(event.target.closest('#back')){window.vibeOS.navigate('/','destination');return;}if(event.target.closest('#suggestBtn')){suggest();return;}});document.addEventListener('submit', function(event){if(!event.target.closest('#propForm'))return;event.preventDefault();confirmBooking();});function suggest(){app.update(function(draft){draft.x=1;});}function confirmBooking(){app.update(function(draft){draft.x=2;});}</script></body></html>`, "delegated-positive");
  const wrongSelector = create(`<!doctype html><html><body><button id="suggestBtn">Suggest</button><script>var app=window.vibeApp;document.addEventListener('click', function(event){if(event.target.closest('#different')){save();}});function save(){app.update(function(draft){draft.x=1;});}</script></body></html>`, "delegated-wrong-selector");
  const noEffect = create(`<!doctype html><html><body><button id="suggestBtn">Suggest</button><script>document.addEventListener('click', function(event){if(event.target.closest('#suggestBtn')){logOnly();}});function logOnly(){console.log('only');}</script></body></html>`, "delegated-no-effect");
  const wrongForm = create(`<!doctype html><html><body><form id="propForm"><button id="confirmBtn" type="submit">Confirm</button></form><script>document.addEventListener('submit', function(event){if(!event.target.closest('#otherForm'))return;event.preventDefault();confirmBooking();});function confirmBooking(){window.vibeApp.update(function(draft){draft.x=1;});}</script></body></html>`, "delegated-wrong-form");
  assert.equal((await verify(positive)).ok, true);
  assert.equal((await verify(wrongSelector)).ok, false);
  assert.equal((await verify(noEffect)).ok, false);
  assert.equal((await verify(wrongForm)).ok, false);
});

test("quality verifier resolves exact id helper function expressions while rejecting empty handlers and non-selector aliases", async () => {
  const create = (html: string, label: string) => {
    const root = mkdtempSync(join(tmpdir(), `vibeos-id-helper-${label}-`));
    writeFileSync(join(root, "node.json"), JSON.stringify({ id: `app-${label}`, title: "Diagnostic", kind: "app", entry: "index.html", children: [] }));
    writeFileSync(join(root, "index.html"), html);
    return root;
  };
  const verify = (root: string) => verifyArtifact(root, "quality", join(root, "evidence"));
  const positive = create(`<!doctype html><html><body><button id="backBtn">Back</button><button id="resetBtn">Reset</button><script>var $=function(id){return document.getElementById(id)};$('backBtn').addEventListener('click',function(){window.vibeOS.navigate('/','destination')});$('resetBtn').addEventListener('click',function(){document.getElementById('targetForm').reset();document.getElementById('notice').classList.add('hidden')});</script></body></html>`, "positive");
  const emptyHandler = create(`<!doctype html><html><body><button id="emptyBtn">Empty</button><script>var $=function(id){return document.getElementById(id)};$('emptyBtn').addEventListener('click',function(){});</script></body></html>`, "empty");
  const nonSelector = create(`<!doctype html><html><body><button id="fakeBtn">Fake</button><script>var $=function(id){return ({fakeBtn:{}})[id]};$('fakeBtn').addEventListener('click',function(){console.log('noop')});</script></body></html>`, "non-selector");
  assert.equal((await verify(positive)).ok, true);
  assert.equal((await verify(emptyHandler)).ok, false);
  assert.equal((await verify(nonSelector)).ok, false);
});


test('quality verifier accepts native reset controls only when associated with a form', async () => {
  const root = mkdtempSync(join(tmpdir(), 'vibeos-reset-check-'));
  try {
    const app = join(root, 'app'); mkdirSync(app, { recursive: true });
    writeFileSync(join(app, 'index.html'), '<form id="filters"><input id="q"><button type="reset" id="reset">Reset</button></form>');
    const associated = await verifyArtifact(app, 'quality', join(root, 'evidence-associated'));
    assert.equal(associated.ok, true, associated.errors.join('; '));
    writeFileSync(join(app, 'index.html'), '<form id="filters"><input id="q"></form><button type="reset" id="reset">Reset</button>');
    const detached = await verifyArtifact(app, 'quality', join(root, 'evidence-detached'));
    assert.equal(detached.ok, false);
    assert.match(detached.errors.join('; '), /dead visible control #reset/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});


test("quality verifier accepts a form submit handler bound through an exact `$()` form alias", async () => {
  const create = (html: string, label: string) => {
    const root = mkdtempSync(join(tmpdir(), `vibeos-form-alias-${label}-`));
    writeFileSync(join(root, "node.json"), JSON.stringify({ id: `app-${label}`, title: "Form alias", kind: "app", entry: "index.html", children: [] }));
    writeFileSync(join(root, "index.html"), html);
    return root;
  };
  const verify = (root: string) => verifyArtifact(root, "quality", join(root, "evidence"));
  const positive = create(`<!doctype html><html><body><form id="reg-form"><input id="name"><button type="submit" id="submit">Register</button></form><script>var $=function(id){return document.getElementById(id)};var form=$('reg-form'),name=$('name');form.addEventListener('submit',async function(ev){ev.preventDefault();await window.vibeApp.update(function(d){d.items=d.items||[];d.items.push({name:name.value})})});</script></body></html>`, "valid");
  const wrongForm = create(`<!doctype html><html><body><form id="reg-form"><input id="name"><button type="submit" id="submit">Register</button></form><form id="other-form"></form><script>var $=function(id){return document.getElementById(id)};var form=$('other-form');form.addEventListener('submit',async function(ev){ev.preventDefault();await window.vibeApp.update(function(d){d.saved=true})});</script></body></html>`, "wrong-form");
  const noEffect = create(`<!doctype html><html><body><form id="reg-form"><button type="submit" id="submit">Register</button></form><script>var $=function(id){return document.getElementById(id)};var form=$('reg-form');form.addEventListener('submit',function(ev){ev.preventDefault();console.log('noop')});</script></body></html>`, "noop");
  const missingPreventDefault = create(`<!doctype html><html><body><form id="reg-form"><button type="submit" id="submit">Register</button></form><script>var $=function(id){return document.getElementById(id)};var form=$('reg-form');form.addEventListener('submit',async function(ev){await window.vibeApp.update(function(d){d.saved=true})});</script></body></html>`, "default-submit");
  assert.equal((await verify(positive)).ok, true, "real form submit should be accepted");
  assert.equal((await verify(wrongForm)).ok, false, "a different form must not satisfy this control");
  assert.equal((await verify(noEffect)).ok, false, "preventDefault without a real effect must stay rejected");
  assert.equal((await verify(missingPreventDefault)).ok, false, "the submit handler must prevent native navigation");
});
