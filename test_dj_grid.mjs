import test from "node:test";
import assert from "node:assert/strict";
import {beatAt, timeAtBeat, readPreparation, matchesRecording} from "./web/dj-grid.js";
import {beatPosition, gridTicks, snapTime, transitionLoop} from "./web/beatgrid.js";
import {exportDesign,importDesign} from "./web/track-design.js";
import {emptyPlan} from "./web/rehearsal.js";
const sample={id:411,filename:"Mix.mp3",duration:85,sizeBytes:123,incoming:true,
  grid:[{at:.2,bpm:120},{at:16.2,bpm:90}],hotCues:[{slot:6,at:16.2,name:"Release",color:"magenta"}]};
test("multi-tempo DJ grid shares phase across display, snaps, loop bounds and track design export",()=>{
  const p=readPreparation(sample,85), g=p.grid;
  assert.equal(beatAt(g,16.2),32); assert.equal(timeAtBeat(g,35),18.2);
  assert.deepEqual(beatPosition(16.867,90,.2,g),{bar:9,beat:2});
  assert.equal(snapTime(16.79,90,.2,85,g),16.2+60/90);
  assert.deepEqual(transitionLoop(16.2,85,90,g),{start:12.2,end:16.2+8*60/90});
  const ticks=gridTicks(14.2,20.2,120,.2,1000,g);
  assert.equal(ticks.filter(t=>t.label==="9").length,1);
  assert(ticks.some(t=>t.bar&&t.label==="9"&&Math.abs(t.x-1000/3)<1e-6));
  const key="rehearsal/test", plan={...emptyPlan(),lexicon:p,manualGrid:true};
  const exported=exportDesign(key,"Mix.mp3",85,plan);
  assert.deepEqual(importDesign(JSON.stringify(exported),key,85).lexicon,p);
  assert.equal(importDesign(JSON.stringify(exported),key,85).manualGrid,true);
});
test("DJ pad slots, recording identity and chronological grid are validated",()=>{
  assert(matchesRecording(sample,{name:"Mix.mp3",size:123},85));
  assert(!matchesRecording(sample,{name:"Mix.mp3",size:122},85));
  assert(!matchesRecording(sample,{name:"Remix.mp3",size:123},85));
  assert.throws(()=>readPreparation({...sample,hotCues:[sample.hotCues[0],sample.hotCues[0]]},85));
  assert.throws(()=>readPreparation({...sample,grid:[{at:0,bpm:0}]},85));
  assert.throws(()=>readPreparation(sample,65));
});
