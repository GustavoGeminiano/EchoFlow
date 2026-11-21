import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export function gradeRepeatability(attempts, {dualMonitor=false}={}) {
 const planned=10,required=9;
 const validIndices=new Set(attempts.map(a=>a.index));
 const complete=attempts.length===planned && validIndices.size===planned
  && attempts.every(a=>Number.isInteger(a.index) && a.index>=1 && a.index<=planned);
 const successes=attempts.filter(a=>a.success===true && a.exitCode===0 && Boolean(a.dualMonitor)===dualMonitor).length;
 return {planned,required,attempted:attempts.length,successes,failures:attempts.length-successes,
  complete,meetsTarget:complete && successes>=required};
}

async function run() {
 const args=process.argv.slice(2);
 const hi=args.indexOf('--harness');
 // --harness claude|agy: browser-fixture battery via harness-autonomous.mjs; default: Codex desktop Ubuntu (legacy).
 const harness=hi>=0?args.splice(hi,2)[1]:null;
 const di=args.indexOf('--desktop');const desktop=di>=0&&Boolean(args.splice(di,1));
 if(harness && !['claude','agy'].includes(harness))throw Error('--harness must be claude or agy');
 if(!harness && process.platform!=='linux')throw Error('Native repeatability runner requires Ubuntu');
 const dualMonitor=!harness && process.env.ECHOFLOW_DUAL_MONITOR==='1';
 const root=fileURLToPath(new URL('../',import.meta.url));
 const dir=resolve(args[0]??`artifacts/${harness??(dualMonitor?'desktop-dual':'desktop')}${desktop?'-desktop':''}-repeatability-${Date.now()}`);
 await mkdir(dirname(dir),{recursive:true});await mkdir(dir);
 const batch={timestamp:new Date().toISOString(),platform:process.platform,harness:harness??'codex-exec',
  backend:harness&&!desktop?'playwright-browser':process.platform==='win32'?'win32-user32':'xdg-desktop-portal',autonomousModel:true,
  ...(dualMonitor?{dualMonitor:true}:{}),attempts:[],cancelled:false};
 const runner=!harness?['scripts/codex-desktop-autonomous.mjs']
  :[desktop?'scripts/harness-desktop-autonomous.mjs':'scripts/harness-autonomous.mjs','--harness',harness];
 let child;
 const abort=()=>{batch.cancelled=true;child?.kill('SIGTERM');};
 process.on('SIGINT',abort);process.on('SIGTERM',abort);
 const save=async()=>{
  Object.assign(batch,gradeRepeatability(batch.attempts,{dualMonitor}));
  await writeFile(resolve(dir,'report.json'),JSON.stringify(batch,null,2));
 };
 try {
  await save();
  for(let index=1;index<=10 && !batch.cancelled;index++) {
   const attemptDir=resolve(dir,`attempt-${String(index).padStart(2,'0')}`);
   console.log(harness?`EchoFlow: rodada ${index}/10 (${harness}, ${desktop?'desktop real; deixe mouse/teclado livres':'navegador isolado'}).`:`EchoFlow: rodada ${index}/10; autorize o diálogo Ubuntu e deixe os controles livres.`);
   let exitCode=null,error;
   try {
    child=spawn(process.execPath,[resolve(root,runner[0]),...runner.slice(1),attemptDir],{cwd:root,stdio:'inherit',env:{...process.env,...(dualMonitor?{ECHOFLOW_DUAL_MONITOR:'1'}:{})}});
    [exitCode]=await once(child,'close');
   }catch(e){error=String(e);}finally{child=undefined;}
   let report;
   try{report=JSON.parse(await readFile(resolve(attemptDir,'report.json'),'utf8'));}catch(e){error??=String(e);}
   batch.attempts.push({index,directory:`attempt-${String(index).padStart(2,'0')}`,exitCode,
    success:report?.success===true && exitCode===0 && Boolean(report?.dualMonitor)===dualMonitor,dualMonitor:report?.dualMonitor===true,error:error??report?.error??null,
    criteria:report?.criteria??null,mcpCalls:report?.mcpCalls??0,
    failedOpenAttempts:report?.failedOpenAttempts??0,usage:report?.usage??null});
   await save();
   console.log(JSON.stringify({attempted:batch.attempted,successes:batch.successes,failures:batch.failures}));
   // Two failures make >=9/10 impossible. Preserve the partial sample, never label it a pass.
   if(batch.failures>=2){batch.stopReason='Two failures: target >=9/10 is no longer reachable';break;}
  }
 }finally{
  process.off('SIGINT',abort);process.off('SIGTERM',abort);
  await save();console.log(JSON.stringify({report:resolve(dir,'report.json'),complete:batch.complete,meetsTarget:batch.meetsTarget}));
 }
 if(!batch.meetsTarget)process.exitCode=1;
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)await run();
