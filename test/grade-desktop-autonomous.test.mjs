import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gradeDesktopAutonomous } from '../scripts/grade-desktop-autonomous.mjs';

function fixture() {
 const actions=[{action:'open'},{action:'click',x:10,y:10},{action:'type',text:'EchoFlow OK'},
  {action:'click',x:50,y:10},{action:'click',x:80,y:10},{action:'click',x:100,y:10},{action:'stop'}];
 const records=actions.map((params,i)=>({action:params.action,params,ok:true,
  after:params.action==='stop'?null:`${i}.png`,result:{width:1440,height:900,...(i===0?{inputGranted:true,grantedDevices:3}:{})}}));
 const bytes=Buffer.from('id,name\n1,EchoFlow\n');
 return {records,bytes,exitCode:0,
  observations:[{kind:'confirmed',value:'EchoFlow OK',success:'true',result:'SUCESSO: EchoFlow OK'},
   {kind:'download',sha256:createHash('sha256').update(bytes).digest('hex')},
   {kind:'reset',value:'',success:'false',result:'Aguardando confirmação'}],
  screenshots:records.filter(r=>r.after).map(r=>({file:r.after,validPng:true,width:1440,height:900})),
  events:[...actions.map(arguments_=>({type:'item.completed',item:{type:'mcp_tool_call',server:'echoflow',tool:'desktop',
   arguments:arguments_,status:'completed',result:{content:[]}}})),{type:'turn.completed'}]};
}

test('native autonomy requires observed outcomes, exact download, real model calls and fresh images',()=>{
 const f=fixture(); assert.equal(gradeDesktopAutonomous(f).success,true);
 for(const delta of [
  {events:[{type:'turn.completed'},{item:{type:'agent_message',text:'I did everything'}}]},
  {exitCode:1},{bytes:Buffer.from('tampered')},{observations:[]},
  {observations:[f.observations[2],f.observations[0],f.observations[1]]},
  {screenshots:f.screenshots.slice(1)},
  {records:[...f.records.slice(0,3),f.records[2],...f.records.slice(3)]},
  {screenshots:f.screenshots.map(s=>({...s,width:720}))},
  {records:f.records.map(r=>r.action==='open'?{...r,result:{inputGranted:false,grantedDevices:0}}:r)},
  {records:f.records.map(r=>r.action==='type'?{...r,params:{action:'type',text:'forged'}}:r)},
  {events:f.events.filter(e=>e.item?.arguments?.action!=='stop')},
  {events:f.events.map(e=>e.item?{...e,item:{...e.item,error:{message:'denied'},status:'failed'}}:e)},
 ]) assert.equal(gradeDesktopAutonomous({...f,...delta}).success,false,JSON.stringify(delta).slice(0,150));
});
test('native autonomy rejects shortcuts through shell, browser MCP, web and file changes',()=>{
 const f=fixture();
 for(const item of [{type:'command_execution'},{type:'file_change'},{type:'web_search'},{type:'collab_tool_call'},
  {type:'mcp_tool_call',server:'echoflow',tool:'browser'},{type:'mcp_tool_call',server:'other',tool:'desktop'}]) {
  assert.equal(gradeDesktopAutonomous({...f,events:[...f.events,{type:'item.completed',item}]}).success,false);
 }
});
