const {test}=require('node:test');
const assert=require('node:assert/strict');
const Ball=require('../voice/ball.js'),Court=require('../voice/court.js');
const Rally=require('../voice/rally.js'),Confidence=require('../voice/confidence.js');
const Validation=require('../voice/validation.js');

function arc(){
  return Array.from({length:6},(_,i)=>{
    const x=260+92*i,y=260+.8*i*i;
    return [2,3].includes(i)?[]:[{x,y,t:i/30,q:128,u:x-480,v:y-360}];
  });
}
test('two missing samples in a smash reconnect only to measured points',()=>{
  const group=arc(),tracks=Ball.fastTracks(group);
  assert.equal(tracks.length,1);
  assert.deepEqual(tracks[0].path,group.flat());
  assert.deepEqual(Ball.fastTracks(group,new Set([1/30])),[]);
  group[4][0].x=285;
  assert.deepEqual(Ball.fastTracks(group),[]);
});
test('an estimated position is never a landing or a scoring event',()=>{
  const frames=arc().map((row,i)=>[i/30,row]);
  const data={frames,edges:[],surface:{x:480,y:360,m:0},fast:true};
  const track=Ball.inspect(data,{t_start:0,t_end:.17});
  assert.equal(track.shots.length,1);
  assert.equal(track.last.label,null);
  assert.deepEqual(track.last.hits,[]);
  assert.equal(Ball.summary(track,true).fast,1);
});
test('reject isolated jumps to another table, reacquire stable camera shift',()=>{
  const lock=Court.lockTable(),a={x:200,y:175},b={x:290,y:110};
  assert.equal(lock(a),a);assert.equal(lock(b),null);assert.equal(lock(a),a);
  assert.equal(lock(b),null);assert.equal(lock(b),null);assert.equal(lock(b),b);
});
test('an outer blue band must persist, and cannot exclude the central lane',()=>{
  const n=Court.neighbours(),rgb=new Uint8Array(480*270*4),anchor={x:230,y:180};
  for(let y=109;y<130;y++)for(let x=30;x<115;x++)rgb[(480*y+x)*4+2]=180;
  const check=()=>n.remote(160,215,{x:460,y:360});
  n.read(rgb,anchor);assert(!check());
  for(let i=0;i<5;i++)n.read(rgb,anchor);
  assert(check());assert(!n.remote(160,215,{x:300,y:360}));
  rgb.fill(0);for(let i=0;i<9;i++)n.read(rgb,anchor);assert(!check());
});
test('side camera identifies the desk band and retains single-flight clips for review',()=>{
  const rgb=new Uint8Array(960*360*4);
  for(let y=160;y<250;y++)for(let x=200;x<740;x++)rgb[(960*y+x)*4+2]=165;
  const t=Ball.profile(rgb);
  assert(t&&Math.abs(t.x-470)<5);
  const plan=Rally.standalone([{begin:1,end:1.3,turns:0,shots:[{path:arc().flat(),dir:1}]}],t);
  assert.equal(plan.skipped.length,1);assert(!plan.times.length);
});
test('confidence and frozen queue agree on qualified motion alerts and weak sequences',async()=>{
  const make=t=>({t_end:t,winner:'me',check:true,review:{a:1,b:0,game:1},
    auto:{poseConflict:true,flight:{left:1,meLeft:true},view:{clear:true,left:true,expectedLeft:true},support:1,dissent:0}});
  const a=make(1),b=make(11),c=make(18);
  for(const p of [b,c]){p.auto.poseConflict=false;p.auto.support=.79;}
  Confidence.sequence([a,b,c]);
  assert(!Confidence.selected(a,45));assert(Confidence.selected(a,75));
  assert(Confidence.selected(b,45)&&Confidence.selected(c,45));
  const {data}=await Validation.freeze({stage:14},{points:[a,b,c],skipped:[{}]});
  assert.deepEqual(data.rows.map(p=>p.force),[false,true,true]);assert.equal(data.version,24);
  a.auto.dissent=1;assert(Confidence.selected(a,45));
});
