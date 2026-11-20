import {gradeDesktopAutonomous} from './grade-desktop-autonomous.mjs';
const within=(b,p)=>Boolean(b && p && b.left>=p.x && b.top>=p.y && b.left+b.width<=p.x+p.width && b.top+b.height<=p.y+p.height);

export function gradeDualDesktopAutonomous({fixtures,bytesByFixture,observations,...proof}) {
 const results=fixtures.map(f=>gradeDesktopAutonomous({...proof,
  observations:observations.filter(o=>o.fixture===f.id),bytes:bytesByFixture[f.id]??null}));
 const perFixture=fixtures.map((f,i)=>({id:f.id,success:results[i].success,criteria:results[i].criteria}));
 const monitors=proof.records.find(r=>r.ok && r.action==='open')?.result?.monitors??[];
 const mapping=fixtures.map(f=>monitors.filter(m=>m.position?.[0]===f.physical?.x && m.position?.[1]===f.physical?.y
  && m.logicalWidth===f.physical?.width && m.logicalHeight===f.physical?.height));
 const criteria={
  twoIndependentFixtures:fixtures.length===2 && new Set(fixtures.map(f=>f.id)).size===2
   && new Set(fixtures.map(f=>`${f.physical?.x},${f.physical?.y}`)).size===2,
  bothFixturesPassed:perFixture.length===2 && perFixture.every(f=>f.success),
  twoAuthorizedScreens:monitors.length===2 && mapping.every(m=>m.length===1)
   && new Set(mapping.map(m=>m[0]?.id)).size===2,
  nativeInputOnBothScreens:mapping.length===2 && mapping.every(matches=>matches.length===1
   && ['click','type'].every(action=>proof.records.some(r=>r.ok && r.action===action && r.result?.monitor===matches[0].id))),
  fixturesStayedOnTheirScreens:fixtures.length===2 && fixtures.every(f=>within(f.initialBounds,f.physical)&&within(f.finalBounds,f.physical)),
 };
 return {success:Object.values(criteria).every(Boolean),criteria,perFixture,mcpCalls:results[0]?.mcpCalls??0,
  failedMcpCalls:proof.events.filter(e=>e.type==='item.completed' && e.item?.type==='mcp_tool_call' && e.item.status==='failed').length,
  steps:proof.records.length,failedOpenAttempts:results[0]?.failedOpenAttempts??0,latency:results[0]?.latency??null};
}
