const test=require('node:test');
const assert=require('node:assert/strict');
const Court=require('../voice/court.js');
const {decode}=require('../voice/score.js');
const Confidence=require('../voice/confidence.js');
const Validation=require('../voice/validation.js');

test('localize a displaced blue table and abstain without rails',()=>{
  const pixels=new Uint8Array(480*270*4);
  assert.equal(Court.locate(pixels),null);
  for(let x=82;x<295;x++){
    const y=Math.round(175+(x-214)*(x<214?.07:-.18));
    for(let j=y-20;j<y;j++)pixels.set([35,120,179,255],4*(j*480+x));
  }
  const p=Court.locate(pixels);
  assert.ok(Math.abs(p.x-214)<8&&Math.abs(p.y-175)<2);
});
test('mask follows table in translated ball coordinates',()=>{
  const center={x:560,y:390};
  assert.ok(Court.inside(668,295,center,true));
  assert.ok(!Court.inside(900,315,center,true));
  assert.ok(!Court.inside(408,195,center,true));
  assert.ok(Court.inside(408,195,{x:480,y:330},true));
});
test('suppress isolated pixels, stationary far cues and held-fist duplicates',()=>{
  const frames=Array.from({length:180},(_,i)=>[i/10,0,0]);
  frames[7][1]=48;
  for(let i=20;i<=30;i++)frames[i][1]=48;
  for(let i=100;i<180;i++)frames[i][2]=40;
  assert.deepEqual(Court.peaks(frames).map(s=>s.side),['left','right']);
  assert.deepEqual(Court.peaks(frames.slice(100)),[]);
});
test('direction maps to opening position, changes ends and respects locked scores',()=>{
  const raw=new Float32Array(37*50*130);
  const signals=Array.from({length:12},(_,i)=>({side:'left',at:i*9+4}));
  const times=signals.map(s=>({t_end:s.at-.7}));
  const opts={signals,times,judgeSide:'right',vision:new Float32Array(130*10*5),first_server:'op',best_of:5};
  const result=decode(raw,opts);
  assert.equal(result.points[0].winner,'op');
  assert.equal(result.points[11].winner,'me');
  const locked=decode(raw,{...opts,locks:[{game:1,a:1,b:0}]});
  assert.equal(locked.points[0].winner,'me');
  assert.equal(locked.points[1].winner,'op');
});
test('gesture timing keeps unmatched segments, marks for review and freezes v21',async()=>{
  const court={signals:[3,13,23,33].map(at=>({at,side:'right'}))};
  const mock=(raw,o)=>({
    points:(o.times||[{t_end:3},{t_end:8}]).map(({t_end},i)=>({t_end,winner:'op',
      review:{game:1,a:0,b:i+1},auto:{support:1,gesture:o.signals?.[i]}})),skipped:[]
  });
  const r=Confidence.evaluate(mock,[],{court,judgeSide:'left',swing:{},trace:true});
  assert.equal(r.quality.gestures,4);
  assert.equal(r.skipped[0].t_end,8);
  assert.ok(r.points.every(p=>Confidence.selected({...p,check:true},45)));
  const {data}=await Validation.freeze({court},r);
  assert.equal(data.version,21);
  assert.ok(data.rows.every(r=>r.force));
});
