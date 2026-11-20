import test from 'node:test';
import assert from 'node:assert/strict';
import { gradeRepeatability } from '../scripts/desktop-repeatability.mjs';
const attempts=Array.from({length:10},(_,i)=>({index:i+1,success:i!==3,exitCode:i===3?1:0}));
test('repeatability requires ten independent recorded attempts and at least nine successes',()=>{
 assert.equal(gradeRepeatability(attempts).meetsTarget,true);
 assert.equal(gradeRepeatability(attempts.slice(0,9)).meetsTarget,false);
 assert.equal(gradeRepeatability(attempts.map(a=>({...a,index:1}))).meetsTarget,false);
 assert.equal(gradeRepeatability(attempts.map(a=>a.index===2?{...a,success:false,exitCode:1}:a)).meetsTarget,false);
 assert.equal(gradeRepeatability(attempts.map(a=>({...a,exitCode:1}))).meetsTarget,false);
 assert.deepEqual(gradeRepeatability([]),{planned:10,required:9,attempted:0,successes:0,failures:0,complete:false,meetsTarget:false});
});

test('dual-screen batch cannot pass by mixing or reusing single-screen results',()=>{
 const dual=attempts.map(a=>({...a,dualMonitor:true}));
 assert.equal(gradeRepeatability(dual,{dualMonitor:true}).meetsTarget,true);
 assert.equal(gradeRepeatability(attempts,{dualMonitor:true}).meetsTarget,false);
 assert.equal(gradeRepeatability(dual).meetsTarget,false);
 assert.equal(gradeRepeatability(dual.map(a=>a.index===1?{...a,dualMonitor:false}:a),{dualMonitor:true}).meetsTarget,false);
 assert.equal(gradeRepeatability(dual.slice(0,9),{dualMonitor:true}).complete,false);
});
