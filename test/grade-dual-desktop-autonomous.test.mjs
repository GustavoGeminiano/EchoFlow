import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {gradeDualDesktopAutonomous} from '../scripts/grade-dual-desktop-autonomous.mjs';
function fixture(){
 const bytes=Buffer.from('id,name\n1,EchoFlow\n');
 const fixtures=[
  {id:'HDMI-1',physical:{x:0,y:0,width:1440,height:900},initialBounds:{left:45,top:40,width:1000,height:650},finalBounds:{left:45,top:40,width:1000,height:650}},
  {id:'DP-1',physical:{x:1440,y:132,width:1360,height:768},initialBounds:{left:1480,top:172,width:1000,height:650},finalBounds:{left:1480,top:172,width:1000,height:650}},
 ];
 const monitors=fixtures.map((f,id)=>({id,position:[f.physical.x,f.physical.y],logicalWidth:f.physical.width,logicalHeight:f.physical.height}));
 const actions=[{action:'open'},{action:'click',monitor:0,x:10,y:10},{action:'type',monitor:0,text:'EchoFlow OK'},
  {action:'select_monitor',monitor:1},{action:'click',monitor:1,x:10,y:10},{action:'type',monitor:1,text:'EchoFlow OK'},{action:'stop'}];
 const records=actions.map((params,i)=>({ok:true,action:params.action,params,after:params.action==='stop'?null:`${i}.png`,
  result:{monitor:params.monitor??0,width:params.monitor===1?1360:1440,height:params.monitor===1?768:900,
   ...(i===0?{inputGranted:true,grantedDevices:3,monitors}:{} )}}));
 const events=[...actions.map(arguments_=>({type:'item.completed',item:{type:'mcp_tool_call',server:'echoflow',tool:'desktop',arguments:arguments_,status:'completed',result:{content:[]}}})),{type:'turn.completed'}];
 const observations=fixtures.flatMap(f=>[
  {fixture:f.id,kind:'confirmed',value:'EchoFlow OK',success:'true',result:'SUCESSO: EchoFlow OK'},
  {fixture:f.id,kind:'download',sha256:createHash('sha256').update(bytes).digest('hex')},
  {fixture:f.id,kind:'reset',value:'',success:'false',result:'Aguardando confirmação'},
 ]);
 return {fixtures,records,events,observations,bytesByFixture:{'HDMI-1':bytes,'DP-1':bytes},exitCode:0,
  screenshots:records.filter(r=>r.after).map(r=>({file:r.after,validPng:true,width:r.result.width,height:r.result.height}))};
}
test('dual autonomy requires two complete observed workflows, two real streams and independent downloads',()=>{
 const f=fixture();assert.equal(gradeDualDesktopAutonomous(f).success,true);
 for(const delta of [
  {observations:f.observations.filter(o=>o.fixture==='HDMI-1')},
  {bytesByFixture:{'HDMI-1':f.bytesByFixture['HDMI-1']}},
  {bytesByFixture:{...f.bytesByFixture,'DP-1':Buffer.from('tampered')}},
  {observations:f.observations.filter(o=>!(o.fixture==='DP-1'&&o.kind==='reset'))},
  {fixtures:[f.fixtures[0],{...f.fixtures[1],id:'HDMI-1'}]},
  {fixtures:[f.fixtures[0],{...f.fixtures[1],finalBounds:f.fixtures[0].finalBounds}]},
  {records:f.records.map(r=>r.action==='type'?{...r,result:{...r.result,monitor:0}}:r)},
  {records:f.records.map(r=>r.action==='open'?{...r,result:{...r.result,monitors:r.result.monitors.slice(0,1)}}:r)},
  {screenshots:f.screenshots.slice(0,3)},
  {events:[{type:'turn.completed'},{item:{type:'agent_message',text:'done on both screens'}}]},
  {events:[...f.events,{item:{type:'command_execution'}}]},
 ])assert.equal(gradeDualDesktopAutonomous({...f,...delta}).success,false,JSON.stringify(delta).slice(0,120));
});
