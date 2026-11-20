import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright';
import {createAcceptanceServer} from '../scripts/acceptance-server.mjs';
import {prepareDesktopScenario} from '../scripts/desktop-autonomous-scenario.mjs';

test('shared observer preserves single-screen confirmation/download/reset and exact file contract', {timeout:30000}, async()=>{
 const dir=await mkdtemp(join(tmpdir(),'echoflow-observer-'));
 const server=createAcceptanceServer();server.listen(0,'127.0.0.1');await once(server,'listening');
 const browser=await chromium.launch({headless:true});
 const observations=[],downloads=[],downloadErrors=[];
 try{
  const url=`http://127.0.0.1:${server.address().port}/desktop`;
  const scenario=await prepareDesktopScenario({browser,url,dir,dual:false,observations,downloads,downloadErrors});
  assert.equal(scenario.fixtures.length,1);assert.equal(scenario.fixtures[0].filename,'echoflow-sample.csv');
  const page=scenario.pages[0];
  // Test only the external observer; these Playwright actions are not native input evidence.
  await page.fill('#message','EchoFlow OK');await page.click('#submit-btn');
  const downloaded=page.waitForEvent('download');await page.click('#download-link');await downloaded;await Promise.all(downloads);
  await page.click('#reset-btn');
  for(let i=0;i<100 && observations.length<3;i++)await delay(20);
  assert.deepEqual(observations.map(o=>o.kind),['confirmed','download','reset']);
  assert.ok(observations.every(o=>o.fixture==='default'));
  assert.equal(observations[0].value,'EchoFlow OK');assert.equal(observations[0].success,'true');
  assert.equal(observations[2].value,'');assert.equal(observations[2].success,'false');
  assert.deepEqual(await readFile(join(dir,'echoflow-sample.csv')),Buffer.from('id,name\n1,EchoFlow\n'));
  assert.deepEqual(downloadErrors,[]);
 }finally{await browser.close();await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});}
});
