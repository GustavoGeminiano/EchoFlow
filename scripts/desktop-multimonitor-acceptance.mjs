import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {chromium} from 'playwright';
import {once} from 'node:events';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {createAcceptanceServer} from './acceptance-server.mjs';
import {parseJsonlSafe} from './jsonl.mjs';

if(process.platform!=='linux')throw Error('Native multi-monitor validation requires Ubuntu');
const dir=resolve(process.argv[2]??`artifacts/desktop-multimonitor-${Date.now()}`);
await mkdir(dir,{recursive:false});
const topology=JSON.parse(execFileSync(process.env.ECHOFLOW_PYTHON??'/usr/bin/python3',['-c',`
import json
from gi.repository import Gio
b=Gio.bus_get_sync(Gio.BusType.SESSION,None)
s,m,l,p=b.call_sync('org.gnome.Mutter.DisplayConfig','/org/gnome/Mutter/DisplayConfig','org.gnome.Mutter.DisplayConfig','GetCurrentState',None,None,Gio.DBusCallFlags.NONE,5000,None).unpack()
print(json.dumps([{'x':v[0],'y':v[1],'scale':v[2],'connectors':[c[0] for c in v[5]],'width':next(q[1]/v[2] for z in m if z[0][0]==v[5][0][0] for q in z[1] if q[6].get('is-current')),'height':next(q[2]/v[2] for z in m if z[0][0]==v[5][0][0] for q in z[1] if q[6].get('is-current'))} for v in l]))
`],{encoding:'utf8'}));
if(topology.length!==2)throw Error('This acceptance scenario requires exactly two physical monitors');
const client=new Client({name:'echoflow-multimonitor-acceptance',version:'0.1.0'});
const transport=new StdioClientTransport({command:process.execPath,args:[fileURLToPath(new URL('../dist/index.js',import.meta.url))],
 env:{...process.env,ECHOFLOW_DESKTOP:'1',ECHOFLOW_AUDIT_DIR:dir,ECHOFLOW_HARNESS:'multimonitor-acceptance'},stderr:'inherit'});
const fixture=createAcceptanceServer();
let browser,stopped=false,connected=false;
const report={timestamp:new Date().toISOString(),platform:process.platform,scenario:'native-ubuntu-multimonitor',topology,monitors:[],success:false};
const call=async input=>{
 const res=await client.callTool({name:'desktop',arguments:input},undefined,{timeout:60000});
 const text=res.content?.find(c=>c.type==='text')?.text??'';
 if(res.isError)throw Error(`${input.action}: ${text}`);
 return JSON.parse(text);
};
try{
 fixture.listen(0,'127.0.0.1');await once(fixture,'listening');
 const url=`http://127.0.0.1:${fixture.address().port}/desktop`;
 browser=await chromium.launch({headless:false,args:['--ozone-platform=x11','--window-size=1000,650']});
 const windows=[];
 for(const physical of topology){
  const context=await browser.newContext({viewport:null});
  await context.route('**/*',r=>new URL(r.request().url()).origin===new URL(url).origin?r.continue():r.abort());
  const page=await context.newPage();await page.goto(url);
  await page.evaluate(label=>{document.title=`EchoFlow — teste ${label}`;},physical.connectors.join('/'));
  const cdp=await context.newCDPSession(page);
  const {windowId}=await cdp.send('Browser.getWindowForTarget');
  await cdp.send('Browser.setWindowBounds',{windowId,bounds:{windowState:'normal'}});
  await cdp.send('Browser.setWindowBounds',{windowId,bounds:{left:physical.x+40,top:physical.y+40,width:1000,height:650}});
  windows.push({page,cdp,windowId,physical});
 }
 await client.connect(transport);connected=true;
 console.log('Selecione AS DUAS TELAS no diálogo Ubuntu e permita interação remota; depois deixe os controles livres.');
 const opened=await call({action:'open'});
 report.inputGranted=opened.inputGranted;
 if(opened.monitors?.length!==2 || !opened.inputGranted)throw Error('Both screen sources and keyboard/pointer must be granted');
 report.portalMonitors=opened.monitors;
 const listed=await call({action:'list_monitors'});
 if(listed.monitors.length!==2)throw Error('Monitor discovery did not return two sources');
 const mapped=[];
 for(const monitor of opened.monitors){
  const candidates=windows.filter(w=>w.physical.width===monitor.logicalWidth && w.physical.height===monitor.logicalHeight
    && (!monitor.position || (w.physical.x===monitor.position[0] && w.physical.y===monitor.position[1])));
  if(candidates.length!==1)throw Error('Cannot unambiguously map granted monitor to physical test window');
  const window=candidates[0];mapped.push({monitor,window});
  const frame=await call({action:'select_monitor',monitor:monitor.id});
  if(frame.monitor!==monitor.id)throw Error('Selected monitor does not match returned screenshot');
  const sx=frame.width/frame.logicalWidth,sy=frame.height/frame.logicalHeight;
  const center={x:Math.round(frame.width/2),y:Math.round(frame.height/2)};
  const {bounds}=await window.cdp.send('Browser.getWindowBounds',{windowId:window.windowId});
  const globalCenter={x:window.physical.x+center.x/sx,y:window.physical.y+center.y/sy};
  if(!(globalCenter.x>bounds.left+20 && globalCenter.x<bounds.left+bounds.width-20 && globalCenter.y>bounds.top+100 && globalCenter.y<bounds.top+bounds.height-20))throw Error('Fixture window does not cover calibration point; no click injected');
  await call({action:'click',monitor:monitor.id,...center});
  const p1=await window.page.evaluate(()=>window.__echoflow.lastPointer);
  if(!p1)throw Error('Calibration pointer did not reach expected monitor fixture');
  await call({action:'move',x:center.x+80,y:center.y+40});
  const p2=await window.page.evaluate(()=>window.__echoflow.lastPointer);
  const pxX=80/(p2.clientX-p1.clientX),pxY=40/(p2.clientY-p1.clientY);
  if(!Number.isFinite(pxX)||!Number.isFinite(pxY)||pxX<=0||pxY<=0)throw Error('Invalid per-monitor calibration');
  const centerOf=async selector=>{
   const box=await window.page.locator(selector).boundingBox();if(!box)throw Error('Missing fixture target');
   return {x:Math.round(center.x+(box.x+box.width/2-p1.clientX)*pxX),y:Math.round(center.y+(box.y+box.height/2-p1.clientY)*pxY)};
  };
  await call({action:'click',...(await centerOf('#message'))});
  await call({action:'type',text:'EchoFlow OK'});
  await call({action:'click',...(await centerOf('#submit-btn'))});
  const confirmed=await window.page.evaluate(()=>({value:document.querySelector('#message').value,success:document.querySelector('#result').dataset.success}));
  for(let i=0;i<20;i++)await call({action:'click',...(await centerOf(`#target-${i}`))});
  await call({action:'click',...(await centerOf('#reset-btn'))});
  const final=await window.page.evaluate(()=>({value:document.querySelector('#message').value,success:document.querySelector('#result').dataset.success,hits:window.__echoflow.hits}));
  const result={id:monitor.id,connectors:window.physical.connectors,position:monitor.position,physical:{width:frame.width,height:frame.height},logical:{width:frame.logicalWidth,height:frame.logicalHeight},calibration:{pxX,pxY},confirmed,final};
  result.success=confirmed.value==='EchoFlow OK' && confirmed.success==='true' && final.value==='' && final.success==='false'
    && new Set(final.hits.filter(i=>Number.isInteger(i)&&i>=0&&i<20)).size===20;
  report.monitors.push(result);console.log(JSON.stringify({monitor:monitor.id,connectors:result.connectors,success:result.success,targetsHit:final.hits.length}));
 }
 // Drag the first TEST window across screens by its title bar; verify its actual geometry.
 const from=mapped[0],to=mapped[1];
 const startFrame=await call({action:'screenshot',monitor:from.monitor.id});
 const targetFrame=await call({action:'screenshot',monitor:to.monitor.id});
 const {bounds:before}=await from.window.cdp.send('Browser.getWindowBounds',{windowId:from.window.windowId});
 const x=(before.left+before.width-200-from.window.physical.x)*startFrame.width/startFrame.logicalWidth;
 // Chromium CSD bounds include an invisible resize/shadow band. Aim inside its visible title strip.
 const y=(before.top+40-from.window.physical.y)*startFrame.height/startFrame.logicalHeight;
 const end={x:(to.monitor.logicalWidth-220)*targetFrame.width/targetFrame.logicalWidth,y:100*targetFrame.height/targetFrame.logicalHeight};
 await call({action:'drag',monitor:from.monitor.id,x,y,toMonitor:to.monitor.id,toX:end.x,toY:end.y});
 const {bounds:after}=await from.window.cdp.send('Browser.getWindowBounds',{windowId:from.window.windowId});
 report.crossMonitorDrag={before,after,success:after.left>=to.window.physical.x && after.top>=to.window.physical.y
  && after.left+after.width<=to.window.physical.x+to.window.physical.width
  && after.top+after.height<=to.window.physical.y+to.window.physical.height};
 await call({action:'stop'});stopped=true;
 const post=await client.callTool({name:'desktop',arguments:{action:'screenshot'}},undefined,{timeout:60000});
 report.postStopRejected=post.isError===true;
 report.success=report.monitors.length===2 && report.monitors.every(m=>m.success) && report.crossMonitorDrag.success && report.postStopRejected;
}catch(e){report.error=String(e);}
finally{
 if(connected && !stopped)await call({action:'stop'}).catch(()=>{});
 await client.close().catch(()=>{});await browser?.close().catch(()=>{});await new Promise(r=>fixture.close(r));
 const raw=await readFile(resolve(dir,'desktop.jsonl'),'utf8').catch(()=>'');const records=parseJsonlSafe(raw);
 report.steps=records.length;report.successfulActions=records.filter(r=>r.ok).length;
 report.capturesByMonitor=Object.fromEntries([0,1].map(id=>[id,records.filter(r=>r.ok&&r.result?.monitor===id&&r.after).length]));
 await writeFile(resolve(dir,'report.json'),JSON.stringify(report,null,2));
}
console.log(JSON.stringify({success:report.success,report:resolve(dir,'report.json'),error:report.error}));
if(!report.success)process.exitCode=1;
