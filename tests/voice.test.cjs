const test=require('node:test');
const assert=require('node:assert/strict');
const {decode,rallies}=require('../voice/score.js');

function signal(calls){
  const raw=new Float32Array(37*50*(calls.length*8+2));
  const times=[];
  for(let i=0;i<raw.length;i+=37){
    raw[i+23]=raw[i+36]=raw[i+22]=-9;
    raw[i+35]=8;
  }
  calls.forEach(([a,b],i)=>{
    const t=i*8;
    times.push({t_start:t+1,t_end:t+3});
    for(let j=50;j<150;j++){
      const s=(t*50+j)*37;
      raw[s+23]=raw[s+36]=9;
    }
    const ix=(t+5)*50*37;
    raw[ix+22]=12;raw[ix+a]=raw[ix+11+b]=10;
  });
  return {raw,times};
}
test('use next server order, independent of filenames and old scores',()=>{
  const {raw,times}=signal([[1,0],[0,2],[1,2],[2,2]]);
  assert.equal(rallies(raw).length,4);
  const opts={best_of:5,first_server:'me'};
  const result=decode(raw,opts);
  assert.deepEqual(result.points.map(p=>p.winner),['me','me','op','op']);
  assert(result.points.every(p=>p.unsure));
  const t1=decode(raw,{...opts,times});
  const t2=decode(raw,{...opts,times:times.map(t=>({...t,winner:'op',review:{at:999,a:8,b:4}}))});
  assert.deepEqual(t1,t2);
  assert.deepEqual(t1.points.map(p=>p.auto.heard),[[1,0],[0,2],[1,2],[2,2]]);
  assert.equal(decode(raw,{...opts,first_server:'op'}).points[0].winner,'op');
});
test('fixed order and explicit user anchors constrain the whole score path',()=>{
  const {raw,times}=signal([[1,0],[2,0],[3,0],[4,0]]);
  const opts={best_of:5,first_server:'op',order:'fixed',times};
  assert.equal(decode(raw,opts).points[3].review.a,4);
  const locks=[{game:1,a:0,b:1},null,null,{game:1,a:2,b:2}];
  const {points}=decode(raw,{...opts,locks});
  assert.equal(points[0].winner,'op');
  assert.equal(points[3].review.b,2);
  assert.throws(()=>decode(raw,{...opts,locks:[{game:1,a:3,b:0}]}));
  assert.throws(()=>decode(raw,{...opts,times:[times[2],times[1]]}));
});
test('no rallies yields no invented points',()=>{
  const {raw}=signal([]);
  assert.equal(decode(raw).points.length,0);
});

test('the opening service side persists across games, then flips at five in the decider',()=>{
  const {servingLeft}=require('../voice/score.js');
  const left=(a,b,gm=0,go=0)=>servingLeft({a,b,gm,go,openLeft:1},5);
  assert(left(0,0)&&left(1,0)&&!left(1,1)&&left(2,2));
  assert(left(0,0,1,0)&&left(0,0,1,1));
  assert(left(10,10)&&!left(11,10)&&left(11,11));
  assert(left(4,4,2,2)&&!left(4,5,2,2)&&left(5,5,2,2));
  assert(!left(10,10,2,2)&&left(11,10,2,2));
});
test('motion supplies independent service evidence and preserves anchors',()=>{
  const {raw,times}=signal([[1,0],[0,2],[1,2],[2,2]]);
  const vision=new Float32Array(raw.length/37);
  for(let i=0;i<vision.length;i+=5){
    const t=i/50;
    vision[i]=t%8>=1&&t%8<3?6:-6;
    vision[i+1]=Math.abs(t%8-1)<.5?2:-6;
    vision[i+2]=Math.abs(t%8-3)<.5?2:-6;
    vision[i+3]=t<16?6:-6;
  }
  const opts={vision,best_of:5,first_server:'me'};
  const {points}=decode(raw,opts);
  assert.deepEqual(points.map(p=>p.auto.view.left),[true,true,false,false]);
  assert(points.every(p=>p.auto.view.clear&&p.auto.view.left===p.auto.view.expectedLeft&&p.unsure));
  const locked=decode(raw,{...opts,times,locks:[{game:1,a:0,b:1}]});
  assert.equal(locked.points[0].winner,'op');
  for(let i=0;i<8*50;i+=5)vision[i+3]=-6;
  const bad=decode(raw,{...opts,times}).points[0];
  assert.notEqual(bad.auto.view.expectedLeft,bad.auto.view.left);
  assert.equal(bad.review.kind,'estimate');
  assert.throws(()=>decode(raw,{vision:new Float32Array(5)}),/音畫/);
  assert(!decode(raw,{}).points[0].auto.view);
});
test('vision uses a fixed profile size and rejects non-finite motion',()=>{
  const {infer,profileBytes,audioBytes}=require('../voice/vision.js');
  const weights=new Float32Array((profileBytes-audioBytes)/4);
  const grid=new Float32Array(80*4);
  assert.throws(()=>infer(grid,weights.subarray(1)));
  assert.deepEqual(infer(grid,weights),new Float32Array(20));
  grid[0]=NaN;
  assert.throws(()=>infer(grid,weights));
});
