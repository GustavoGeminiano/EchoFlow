import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createAcceptanceServer } from './acceptance-server.mjs';
import { gradeDesktopAutonomous } from './grade-desktop-autonomous.mjs';
import { gradeDualDesktopAutonomous } from './grade-dual-desktop-autonomous.mjs';
import { prepareDesktopScenario } from './desktop-autonomous-scenario.mjs';

if (process.platform !== 'linux') throw new Error('This runner has only been prepared for Ubuntu Wayland; Windows model acceptance remains pending');
const dual = process.env.ECHOFLOW_DUAL_MONITOR === '1';
const root = fileURLToPath(new URL('../', import.meta.url));
const dir = resolve(process.argv[2] ?? `artifacts/codex-desktop-${dual ? 'dual-' : ''}autonomous-${Date.now()}`);
await mkdir(dirname(dir), {recursive:true});
await mkdir(dir); // Refuse reused evidence.
const workDir = resolve(dir,'workspace'); await mkdir(workDir);
const auditDir = resolve(dir,'desktop'); await mkdir(auditDir);
const observations = [], events = [], downloads = [], downloadErrors = [];
const report = {timestamp:new Date().toISOString(), platform:process.platform, node:process.version,
 harness:'codex-exec', autonomousModel:true, desktopInput:true, dualMonitor:dual, success:false};
const fixture = createAcceptanceServer();
let browser, child, timer, lines, output='', errors='';
let scenario={pages:[],fixtures:[]};
let cancelled = false;
const disconnect = () => { if(child?.pid){try{process.kill(-child.pid,'SIGKILL');}catch{}} };
const abort = () => { cancelled = true; disconnect(); };
process.on('SIGINT',abort); process.on('SIGTERM',abort);
try {
 fixture.listen(0,'127.0.0.1'); await once(fixture,'listening');
 const url=`http://127.0.0.1:${fixture.address().port}/desktop`;
 browser=await chromium.launch({headless:false,args:dual?['--ozone-platform=x11','--window-size=1000,650']:['--start-maximized']});
 scenario=await prepareDesktopScenario({browser,url,dir,dual,observations,downloads,downloadErrors});
 report.fixtures=scenario.fixtures;
 const env={ ECHOFLOW_DESKTOP:'1',ECHOFLOW_BROWSER:'0',ECHOFLOW_AUDIT_DIR:auditDir,ECHOFLOW_HARNESS:'codex-exec-desktop' };
 for(const key of ['DISPLAY','WAYLAND_DISPLAY','DBUS_SESSION_BUS_ADDRESS','XDG_RUNTIME_DIR','XDG_SESSION_TYPE','ECHOFLOW_PYTHON']) if(process.env[key])env[key]=process.env[key];
 const config={
  'mcp_servers.echoflow.command':JSON.stringify(process.execPath),
  'mcp_servers.echoflow.args':JSON.stringify([resolve(root,'dist/index.js')]),
  'mcp_servers.echoflow.enabled_tools':'["desktop"]',
  'mcp_servers.echoflow.tools.desktop.approval_mode':'"approve"',
  'mcp_servers.echoflow.tool_timeout_sec':'60',
  'mcp_servers.echoflow.env':`{ ${Object.entries(env).map(([k,v])=>`${k} = ${JSON.stringify(v)}`).join(', ')} }`,
 };
 const singlePrompt='This is a real-desktop EchoFlow acceptance run on Ubuntu, not a coding task. Use ONLY echoflow desktop MCP. Do not use shell, file tools, browsers/DOM, web search, other MCP servers or subagents. The visible local EchoFlow fixture is already open. Goal: fill its confirmation field with exactly EchoFlow OK, confirm and observe the visible success, download the sample CSV using its visible link, then reset and observe the empty initial state. Finally stop the desktop session. Choose coordinates and actions from the screenshots you receive; no selectors or predetermined coordinates are supplied. open requests the Ubuntu portal permission; the human may accept that system dialog, but must not perform the task. Use list_monitors and select_monitor when necessary to find the fixture among the authorized screens. Stay within the fixture window; if it is not visible on any shared screen, stop and report honestly. Selecting a monitor does not focus a window: click the intended field before typing. Do not open other apps/sites or interact with personal desktop content. Summarize only what you observed. The outer harness independently verifies the form, download bytes and reset; do not try to read artifacts or claim you verified their contents yourself.';
 const prompt=dual
  ? "This is a real two-monitor EchoFlow acceptance run on Ubuntu, not a coding task. Use ONLY echoflow desktop MCP and its screenshots. Do not use shell, files, DOM/browser tools, web search, other MCP servers or subagents. Two local fixture windows are already visible, one on EACH physical monitor, labelled with their screen connector names. Goal: in BOTH windows separately, fill exactly EchoFlow OK, confirm and observe the visible success, download that window's sample CSV through its visible link, then reset and observe the empty initial state. Finally stop the desktop session. Choose your own actions and coordinates from observations; none are predetermined. Discover/select the granted monitors as necessary. A monitor ID is session-local; coordinates belong to its screenshot. Selecting a screen does not focus its window: click the intended field before typing. Human interaction is limited to accepting the Ubuntu portal dialog, granting BOTH screens and remote interaction; the human will not do the task. Stay within the two fixture windows; do not move them, open apps/sites or interact with personal desktop content. If a fixture is not visible on its shared screen, stop and explain. The outer harness independently checks each window, both actual downloads, input on both streams and reset. Do not read artifacts or claim you verified file bytes. Finish with a truthful concise summary."
  : singlePrompt;
 await writeFile(resolve(dir,'prompt.txt'),prompt);
 const codex=process.env.ECHOFLOW_CODEX_BIN??'codex';
 report.codexVersion=execFileSync(codex,['--version'],{encoding:'utf8'}).trim();
 console.log(dual?'Modelo iniciando nas DUAS telas. Autorize ambas e interação remota no Ubuntu; depois deixe os controles livres.':'Modelo iniciando. Autorize um monitor e interação remota no Ubuntu; depois deixe os controles livres.');
 const args=['exec','--ignore-user-config','--ephemeral','--json','--skip-git-repo-check','--sandbox','read-only',
  '--disable','shell_tool','--disable','multi_agent','-C',workDir,
  ...Object.entries(config).flatMap(([k,v])=>['-c',`${k}=${v}`]),'-'];
 if(cancelled) throw new Error('Cancelled before model start');
 child=spawn(codex,args,{cwd:workDir,stdio:['pipe','pipe','pipe'],detached:true});
 timer=setTimeout(()=>{report.timedOut=true;disconnect();},240000);
 child.stdin.on('error',()=>{});child.stdin.end(prompt);
 child.stderr.on('data',b=>{errors=(errors+b).slice(-12000);});
 lines=createInterface({input:child.stdout});
 lines.on('line',line=>{
  output+=line+'\n';
  try{
   const event=JSON.parse(line);events.push(event);
   if(event.type==='item.completed' && event.item?.type==='mcp_tool_call')console.log(JSON.stringify({tool:event.item.tool,action:event.item.arguments?.action,status:event.item.status,error:event.item.error}));
  }catch{}
 });
 const [exitCode]=await once(child,'close');report.exitCode=exitCode;
 // Flush outer observations and downloads after the model's last action.
 await Promise.all(scenario.pages.map(page=>page.evaluate(()=>new Promise(r=>setTimeout(r,50))).catch(()=>{})));
 await Promise.all(scenario.fixtures.map(f=>f.getFinalBounds?.()));
 await Promise.all(downloads);
 if(downloadErrors.length)throw new Error(downloadErrors.join("; "));
 report.usage=events.find(e=>e.type==='turn.completed')?.usage??null;
} catch(error) {report.error=String(error);}
finally {
 clearTimeout(timer); lines?.close();
 disconnect();
 await browser?.close().catch(()=>{});
 await new Promise(r=>fixture.close(r));
 process.off('SIGINT',abort);process.off('SIGTERM',abort);
 report.cancelled=cancelled;
 await writeFile(resolve(dir,'events.jsonl'),output);
 await writeFile(resolve(dir,'stderr.txt'),errors);
 await writeFile(resolve(dir,'observations.json'),JSON.stringify(observations,null,2));
 const text=await readFile(resolve(auditDir,'desktop.jsonl'),'utf8').catch(()=>'');
 const records=text.trim().split('\n').filter(Boolean).map(JSON.parse);
 const bytes=await readFile(resolve(dir,'echoflow-sample.csv')).catch(()=>null);
 const screenshots=[];
 for(const file of new Set(records.filter(r=>r.ok && r.after).map(r=>r.after))){
  if(basename(file)!==file)continue;
  const data=await readFile(resolve(auditDir,file)).catch(()=>null);
  const validPng=Boolean(data && data.length>24 && data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])));
  screenshots.push({file,validPng,width:validPng?data.readUInt32BE(16):null,height:validPng?data.readUInt32BE(20):null,
   sha256:data?createHash('sha256').update(data).digest('hex'):null});
 }
 const proof={records,observations,events,exitCode:report.exitCode,screenshots};
 if(dual){
  const bytesByFixture=Object.fromEntries(await Promise.all(scenario.fixtures.map(async f=>[f.id,await readFile(resolve(dir,f.filename)).catch(()=>null)])));
  Object.assign(report,gradeDualDesktopAutonomous({...proof,fixtures:scenario.fixtures,bytesByFixture}));
 }else Object.assign(report,gradeDesktopAutonomous({...proof,bytes}));
 if(report.error || report.cancelled || report.timedOut)report.success=false;
 report.openState=records.find(r=>r.ok && r.action==='open')?.result??null;
 report.screenshots=screenshots;
 await writeFile(resolve(dir,'report.json'),JSON.stringify(report,null,2));
}
console.log(JSON.stringify({success:report.success,report:resolve(dir,'report.json'),criteria:report.criteria,error:report.error}));
if(!report.success)process.exitCode=1;
