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

if (process.platform !== 'linux') throw new Error('This runner has only been prepared for Ubuntu Wayland; Windows model acceptance remains pending');
const root = fileURLToPath(new URL('../', import.meta.url));
const dir = resolve(process.argv[2] ?? `artifacts/codex-desktop-autonomous-${Date.now()}`);
await mkdir(dirname(dir), {recursive:true});
await mkdir(dir); // Refuse reused evidence.
const workDir = resolve(dir,'workspace'); await mkdir(workDir);
const auditDir = resolve(dir,'desktop'); await mkdir(auditDir);
const observations = [], events = [], downloads = [], downloadErrors = [];
const report = {timestamp:new Date().toISOString(), platform:process.platform, node:process.version,
 harness:'codex-exec', autonomousModel:true, desktopInput:true, success:false};
const fixture = createAcceptanceServer();
let browser, child, timer, lines, output='', errors='';
let cancelled = false;
const disconnect = () => { if(child?.pid){try{process.kill(-child.pid,'SIGKILL');}catch{}} };
const abort = () => { cancelled = true; disconnect(); };
process.on('SIGINT',abort); process.on('SIGTERM',abort);
try {
 fixture.listen(0,'127.0.0.1'); await once(fixture,'listening');
 const url=`http://127.0.0.1:${fixture.address().port}/desktop`;
 browser=await chromium.launch({headless:false,args:['--start-maximized']});
 const context=await browser.newContext({acceptDownloads:true,viewport:null});
 // Browser is set up and observed externally. The model never gets DOM/selectors or Playwright tools.
 await context.route('**/*',route => new URL(route.request().url()).origin === new URL(url).origin ? route.continue() : route.abort());
 const page=await context.newPage();
 await page.exposeFunction('echoFlowObservation',state=>observations.push({timestamp:new Date().toISOString(),...state}));
 await page.goto(url,{waitUntil:'load'});
 await page.evaluate(() => {
  const read = kind => window.echoFlowObservation({kind,value:document.querySelector('#message').value,
   success:document.querySelector('#result').dataset.success,result:document.querySelector('#result').textContent});
  document.querySelector('#task').addEventListener('submit',()=>{void read('confirmed');});
  document.querySelector('#task').addEventListener('reset',()=>{setTimeout(()=>{void read('reset');},0);});
 });
 page.on('download',download => {
  downloads.push((async()=>{
   if(download.url()!==new URL('/sample.csv',url).href) throw new Error('Unexpected download URL');
   const path=resolve(dir,'echoflow-sample.csv');await download.saveAs(path);
   const bytes=await readFile(path);
   observations.push({kind:'download',timestamp:new Date().toISOString(),sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length});
  })().catch(error=>{downloadErrors.push(String(error));}));
 });
 // Fullscreen keeps personal windows behind the fixture before the portal screenshot.
 await page.evaluate(()=>document.documentElement.requestFullscreen()).catch(()=>{});
 await page.bringToFront();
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
 const prompt='This is a real-desktop EchoFlow acceptance run on Ubuntu, not a coding task. Use ONLY echoflow desktop MCP. Do not use shell, file tools, browsers/DOM, web search, other MCP servers or subagents. The visible local EchoFlow fixture is already open. Goal: fill its confirmation field with exactly EchoFlow OK, confirm and observe the visible success, download the sample CSV using its visible link, then reset and observe the empty initial state. Finally stop the desktop session. Choose coordinates and actions from the screenshots you receive; no selectors or predetermined coordinates are supplied. open requests the Ubuntu portal permission; the human may accept that system dialog, but must not perform the task. Use list_monitors and select_monitor when necessary to find the fixture among the authorized screens. Stay within the fixture window; if it is not visible on any shared screen, stop and report honestly. Selecting a monitor does not focus a window: click the intended field before typing. Do not open other apps/sites or interact with personal desktop content. Summarize only what you observed. The outer harness independently verifies the form, download bytes and reset; do not try to read artifacts or claim you verified their contents yourself.';
 await writeFile(resolve(dir,'prompt.txt'),prompt);
 const codex=process.env.ECHOFLOW_CODEX_BIN??'codex';
 report.codexVersion=execFileSync(codex,['--version'],{encoding:'utf8'}).trim();
 console.log('Modelo iniciando. No diálogo Ubuntu selecione um monitor e permita controle remoto. Durante a execução, deixe mouse/teclado livres; Ctrl+C neste terminal interrompe o teste.');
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
 await page.evaluate(()=>new Promise(r=>setTimeout(r,50))).catch(()=>{});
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
 Object.assign(report,gradeDesktopAutonomous({records,observations,bytes,events,exitCode:report.exitCode,screenshots}));
 if(report.error || report.cancelled || report.timedOut)report.success=false;
 report.openState=records.find(r=>r.ok && r.action==='open')?.result??null;
 report.screenshots=screenshots;
 await writeFile(resolve(dir,'report.json'),JSON.stringify(report,null,2));
}
console.log(JSON.stringify({success:report.success,report:resolve(dir,'report.json'),criteria:report.criteria,error:report.error}));
if(!report.success)process.exitCode=1;
