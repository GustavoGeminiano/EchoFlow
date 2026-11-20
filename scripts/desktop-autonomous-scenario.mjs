import {execFileSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';

function readTopology() {
 return JSON.parse(execFileSync(process.env.ECHOFLOW_PYTHON??'/usr/bin/python3',['-c',`
import json
from gi.repository import Gio
b=Gio.bus_get_sync(Gio.BusType.SESSION,None)
s,m,l,p=b.call_sync('org.gnome.Mutter.DisplayConfig','/org/gnome/Mutter/DisplayConfig','org.gnome.Mutter.DisplayConfig','GetCurrentState',None,None,Gio.DBusCallFlags.NONE,5000,None).unpack()
print(json.dumps([{'x':v[0],'y':v[1],'scale':v[2],'connectors':[c[0] for c in v[5]],'width':next(q[1]/v[2] for z in m if z[0][0]==v[5][0][0] for q in z[1] if q[6].get('is-current')),'height':next(q[2]/v[2] for z in m if z[0][0]==v[5][0][0] for q in z[1] if q[6].get('is-current'))} for v in l]))
`],{encoding:'utf8'}));
}

export async function prepareDesktopScenario({browser,url,dir,dual,observations,downloads,downloadErrors}) {
 const topology=dual?readTopology():[null];
 if(dual && topology.length!==2)throw Error('Dual-monitor autonomy requires exactly two active physical monitors');
 const fixtures=[],pages=[];
 for(const [index,physical] of topology.entries()) {
  const id=dual?physical.connectors.join('+'):'default';
  const filename=dual?`sample-${index}.csv`:'echoflow-sample.csv';
  const context=await browser.newContext({acceptDownloads:true,viewport:null});
  await context.route('**/*',route=>new URL(route.request().url()).origin===new URL(url).origin?route.continue():route.abort());
  const page=await context.newPage();pages.push(page);
  await page.exposeFunction('echoFlowObservation',state=>observations.push({...state,fixture:id,timestamp:new Date().toISOString()}));
  await page.goto(url,{waitUntil:'load'});
  await page.evaluate(label=>{
   if(label!=='default'){
    document.title=`EchoFlow — ${label}`;
    document.querySelector('h1').textContent=`EchoFlow — tela ${label}`;
   }
   const read=kind=>window.echoFlowObservation({kind,value:document.querySelector('#message').value,
    success:document.querySelector('#result').dataset.success,result:document.querySelector('#result').textContent});
   document.querySelector('#task').addEventListener('submit',()=>{void read('confirmed');});
   document.querySelector('#task').addEventListener('reset',()=>{setTimeout(()=>{void read('reset');},0);});
  },id);
  page.on('download',download=>{
   downloads.push((async()=>{
    if(download.url()!==new URL('/sample.csv',url).href)throw Error('Unexpected download URL');
    await download.saveAs(resolve(dir,filename));
    const bytes=await readFile(resolve(dir,filename));
    observations.push({kind:'download',fixture:id,timestamp:new Date().toISOString(),bytes:bytes.length,
     sha256:createHash('sha256').update(bytes).digest('hex')});
   })().catch(error=>downloadErrors.push(String(error))));
  });
  const fixture={id,filename,physical};
  if(dual){
   const cdp=await context.newCDPSession(page);const {windowId}=await cdp.send('Browser.getWindowForTarget');
   await cdp.send('Browser.setWindowBounds',{windowId,bounds:{windowState:'normal'}});
   await cdp.send('Browser.setWindowBounds',{windowId,bounds:{left:physical.x+40,top:physical.y+40,width:1000,height:650}});
   fixture.initialBounds=(await cdp.send('Browser.getWindowBounds',{windowId})).bounds;
   fixture.windowId=windowId;
   fixture.getFinalBounds=async()=>{fixture.finalBounds=(await cdp.send('Browser.getWindowBounds',{windowId})).bounds;};
  }else{
   await page.evaluate(()=>document.documentElement.requestFullscreen()).catch(()=>{});
   await page.bringToFront();
  }
  fixtures.push(fixture);
 }
 return {pages,fixtures};
}
