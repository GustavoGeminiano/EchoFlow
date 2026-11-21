import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DesktopSession, desktopSchema } from '../dist/desktop.js';
import { gradeDesktopAcceptance } from '../scripts/desktop-acceptance.mjs';
import { collectEvidenceMetrics } from '../scripts/metrics.mjs';
const worker = `const r=require('readline').createInterface({input:process.stdin});r.on('line',l=>{const a=JSON.parse(l);if(a.action==='wait')return;if(a.action==='type')return console.log(JSON.stringify({ok:false,error:'permission revoked'}));console.log(JSON.stringify({ok:true,action:a.action}));});`;
const imgWorker = `const r=require('readline').createInterface({input:process.stdin});const png=Buffer.from('fake-png').toString('base64');r.on('line',l=>{const a=JSON.parse(l);console.log(JSON.stringify({ok:true,action:a.action,image:png}));});`;
const make = (limits={steps:100,sessionMs:5000,requestMs:1000}, auditDir=undefined, harness='test-harness', script=worker) => new DesktopSession(process.execPath,['-e',script],limits,auditDir,harness);
test('rejects invalid desktop commands before input injection', () => {
 for(const a of [{action:'click'},{action:'drag',x:0,y:0},{action:'type'},{action:'key',keys:['shell']},{action:'wait',ms:5001},{action:'scroll'},{action:'click',x:-1,y:0}]) assert.equal(desktopSchema.safeParse(a).success,false);
 assert.equal(desktopSchema.safeParse({action:'key',keys:['Control','a']}).success,true);
});
test('desktop lifecycle, busy rejection and interrupting an in-flight request', async()=>{
 const s=make();
 try {
  await assert.rejects(s.execute({action:'screenshot'}),/open first/);
  assert.equal((await s.execute({action:'open'})).ok,true);
  const wait=s.execute({action:'wait'});
  const rejected=assert.rejects(wait,/Stopped/);
  await assert.rejects(s.execute({action:'click',x:1,y:1}),/busy/);
  await s.execute({action:'stop'}); await rejected;
  await assert.rejects(s.execute({action:'screenshot'}),/open first/);
  assert.equal((await s.execute({action:'open'})).ok,true);
 } finally{s.stop();}
});
test('step limit and worker failure revoke session',async()=>{
 const s=make({steps:1,sessionMs:5000,requestMs:1000});
 try{await s.execute({action:'open'}); await assert.rejects(s.execute({action:'screenshot'}),/action limit/);}finally{s.stop();}
 const failing=make();
 try{await failing.execute({action:'open'});await assert.rejects(failing.execute({action:'type',text:'x'}),/permission revoked/);await assert.rejects(failing.execute({action:'screenshot'}),/open first/);}finally{failing.stop();}
});
test('request timeout and session deadline stop further actions',async()=>{
 const s=make({steps:100,sessionMs:5000,requestMs:250});
 try{await s.execute({action:'open'});await assert.rejects(s.execute({action:'wait'}),/timed out/);await assert.rejects(s.execute({action:'screenshot'}),/open first/);}finally{s.stop();}
 const t=make({steps:100,sessionMs:500,requestMs:2000});
 try{await t.execute({action:'open'});await assert.rejects(t.execute({action:'wait'}),/time limit/);}finally{t.stop();}
});
test('records latency, trajectory jsonl, screenshots and stop/limit reasons', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'echoflow-desktop-'));
 const s = make({ steps: 2, sessionMs: 5000, requestMs: 1000 }, dir, 'antigravity-test', imgWorker);
 try {
  const openRes = await s.execute({ action: 'open' });
  assert.equal(typeof openRes.durationMs, 'number');
  assert.equal(openRes.step, 1);
  assert.equal(openRes.screenshot, '001-open.png');
  const clickRes = await s.execute({ action: 'click', x: 10, y: 20 });
  assert.equal(clickRes.step, 2);
  assert.equal(clickRes.screenshot, '002-click.png');
  await assert.rejects(s.execute({ action: 'screenshot' }), /action limit/);
  const reopenRes = await s.execute({ action: 'open' });
  assert.equal(reopenRes.step, 1);
  assert.equal(reopenRes.screenshot, '003-open.png');
  const stopRes = await s.execute({ action: 'stop' });
  assert.equal(stopRes.reason, 'Stopped by caller');
  const lines = (await readFile(join(dir, 'desktop.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(lines.length, 5);
  assert.equal(lines[0].before, null);
  assert.equal(lines[0].after, '001-open.png');
  assert.equal(lines[1].before, '001-open.png');
  assert.equal(lines[1].after, '002-click.png');
  assert.equal(lines[1].platform, process.platform);
  assert.equal(lines[1].harness, 'antigravity-test');
  assert.equal(typeof lines[1].durationMs, 'number');
  assert.equal(lines[1].result.screenshot, '002-click.png');
  assert.equal(lines[2].ok, false);
  assert.equal(lines[2].stopReason, 'Desktop action limit reached');
  assert.equal(lines[4].ok, true);
  assert.equal(lines[4].stopReason, 'Stopped by caller');
  const img = await readFile(join(dir, '001-open.png'), 'utf8');
  assert.equal(img, 'fake-png');
 } finally {
  s.stop();
  await rm(dir, { recursive: true, force: true });
 }
});
test('gradeDesktopAcceptance requires permission, all actions, 20 targets, download, reset and stop', () => {
 const actions = ['open','move','click','double_click','right_click','type','key','scroll','drag','wait','screenshot'];
 const auditRecords = [
  ...actions.map((action, i) => ({ action, ok: true, after: `${String(i + 1).padStart(3, '0')}-${action}.png`, durationMs: action === 'open' ? 2500 : 180 })),
  { action: 'stop', ok: true, durationMs: 1, stopReason: 'Stopped by caller' },
  { action: 'screenshot', ok: false, durationMs: 0, stopReason: 'Stopped by caller', error: 'Desktop is stopped; call open first' },
 ];
 const base = {
  openState: { inputGranted: true, grantedDevices: 3 },
  domState: {
   confirmedValue: 'EchoFlow OK',
   confirmedSuccess: 'true',
   resetValue: '',
   resetSuccess: 'false',
   hits: Array.from({ length: 20 }, (_, i) => i),
   events: { dblclick: true, contextmenu: true, drag: true, scroll: true },
  },
  downloadBytes: Buffer.from('id,name\n1,EchoFlow\n'),
  auditRecords,
  postStopError: true,
 };
 const ok = gradeDesktopAcceptance(base);
 assert.equal(ok.success, true);
 assert.equal(ok.targetsHit, 20);
 assert.equal(ok.latency.openDurationMs, 2500);
 assert.equal(ok.latency.count, actions.length - 1);
 assert.equal(ok.latency.underOneSecondCount, actions.length - 1);
 assert.equal(gradeDesktopAcceptance({ ...base, openState: { inputGranted: false, grantedDevices: 0 } }).success, false);
 assert.equal(gradeDesktopAcceptance({ ...base, domState: { ...base.domState, hits: Array.from({ length: 19 }, (_, i) => i) } }).success, false);
 assert.equal(gradeDesktopAcceptance({ ...base, postStopError: false }).success, false);
});
test('collectEvidenceMetrics summarizes all versioned reports and builds markdown table', async () => {
 const { rows, markdown } = await collectEvidenceMetrics();
 assert.equal(rows.length, 27);
 assert.equal(rows.filter(r => r.success).length, 25);
 const scale125 = rows.find(r => r.id === 'desktop-ubuntu-125');
 assert.equal(rows.find(r=>r.id==='codex-desktop-autonomous-ubuntu').mode, 'xdg-desktop-portal (autônomo)');
 assert.equal(rows.filter(r=>r.id.startsWith('desktop-repeat-')).length, 10);
 assert.equal(rows.find(r=>r.id==='codex-dual-autonomous-ubuntu').mode,'xdg-desktop-portal (autônomo, 2 telas)');
 const dualRepeat = rows.filter(r=>r.id.startsWith('dual-repeat-'));
 assert.equal(dualRepeat.length, 10);
 assert.equal(dualRepeat.filter(r=>r.success).length, 9);
 assert.equal(rows.find(r=>r.id==='dual-repeat-10').success,false);
 assert.ok(dualRepeat.every(r=>r.mode==='xdg-desktop-portal (autônomo, 2 telas)'));
 assert.equal(scale125.steps, 42);
 assert.equal(scale125.avgActionMs, 261);
 assert.match(markdown, /\| Execução \| Data \(UTC\) \|/);
 assert.match(markdown, /\| desktop-ubuntu-100 \|/);
});
test('windows desktop worker script exists and passes PowerShell parser and unit suite on Windows', async () => {
 await access('scripts/desktop/windows.ps1');
 await access('test/windows-desktop.ps1');
 if (process.platform === 'win32') {
  const psCmd = "$e=$null; [void][System.Management.Automation.Language.Parser]::ParseFile('scripts/desktop/windows.ps1',[ref]$null,[ref]$e); if($e.Count){throw ($e -join '; ')}";
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psCmd], { stdio: 'pipe' });
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', 'test/windows-desktop.ps1'], { stdio: 'pipe' });
 }
});

test('stop delivers graceful stop JSON on stdin so worker can release held inputs before termination', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'echoflow-stop-graceful-'));
 const marker = join(dir, 'released.txt');
 const gracefulWorker = `
  const fs = require('node:fs');
  const r = require('node:readline').createInterface({ input: process.stdin });
  r.on('line', l => {
   const a = JSON.parse(l);
   if (a.action === 'stop') { fs.writeFileSync(${JSON.stringify(marker)}, 'released'); process.exit(0); }
   console.log(JSON.stringify({ ok: true, action: a.action }));
  });
 `;
 const s = make({ steps: 100, sessionMs: 5000, requestMs: 1000 }, undefined, 'test-harness', gracefulWorker);
 try {
  assert.equal((await s.execute({ action: 'open' })).ok, true);
  const stopRes = await s.execute({ action: 'stop' });
  assert.equal(stopRes.ok, true);
  let released = '';
  for (let i = 0; i < 40; i++) {
   released = await readFile(marker, 'utf8').catch(() => '');
   if (released === 'released') break;
   await new Promise(r => setTimeout(r, 15));
  }
  assert.equal(released, 'released');
 } finally {
  s.stop();
  await rm(dir, { recursive: true, force: true });
 }
});

test('serializes input through screenshot persistence and rejects stale results after stop', async()=>{
 const {writeFile} = await import('node:fs/promises');
 const dir=await mkdtemp(join(tmpdir(),'echo-slow-audit-'));
 let enter,release;
 const entered=new Promise(r=>{enter=r;});
 const gate=new Promise(r=>{release=r;});
 const slowWrite=async(...args)=>{enter();await gate;return writeFile(...args);};
 const s=new DesktopSession(process.execPath,['-e',imgWorker],{steps:100,sessionMs:5000,requestMs:1000},dir,'test',slowWrite);
 try {
  const opening=s.execute({action:'open'});
  const interrupted=assert.rejects(opening,/Stopped/);
  await entered; // Worker replied, but the screenshot is still being persisted.
  await assert.rejects(s.execute({action:'click',x:1,y:1}),/busy/);
  await s.execute({action:'stop'});
  await assert.rejects(s.execute({action:'open'}),/busy/);
  release();await interrupted;
  await assert.rejects(s.execute({action:'screenshot'}),/open first/);
  assert.equal((await s.execute({action:'open'})).ok,true);
 } finally{release();s.stop();await rm(dir,{recursive:true,force:true});}
});

test('storage failure revokes input session instead of leaving an unreported action active',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'echo-failed-audit-'));
 const s=new DesktopSession(process.execPath,['-e',imgWorker],{steps:100,sessionMs:5000,requestMs:1000},dir,'test',async()=>{throw Error('disk full');});
 try {
  await assert.rejects(s.execute({action:'open'}),/disk full/);
  await assert.rejects(s.execute({action:'click',x:1,y:1}),/open first/);
  const records=(await readFile(join(dir,'desktop.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(records[0].ok,false);assert.equal(records[0].stopReason,'disk full');
 } finally{s.stop();await rm(dir,{recursive:true,force:true});}
});
