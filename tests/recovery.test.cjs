const test=require('node:test');
const assert=require('node:assert/strict');
const R=require('../voice/recovery.js'),S=require('../voice/swing.js');
test('mirrored motion windows: stationary pixels, then movement on the far side',()=>{
  const pixels=new Uint8Array(960*360*4).fill(128),prev=new Uint8Array(960*360).fill(128);
  assert(S.sample(pixels,prev).every(v=>v===0));
  pixels[4*(88*960+900)+1]=225;
  const x=S.sample(pixels,prev);
  assert(x.slice(0,120).every(v=>v===0));
  assert(x.slice(120).some(v=>v>0));
});
test('swing network uses fixed weights and returns a peak only in the requested interval',()=>{
  const rows=[1,1.033,1.067].map(t=>[t,new Float32Array(S.width)]);
  assert.throws(()=>S.infer(rows,new Float32Array(S.count+2)));
  const m=S.infer(rows,new Float32Array(S.count));
  m.right[2]=3;m.right[1]=1;
  assert.equal(S.peak(m,'right',1,1.05).strength,1);
  assert.equal(S.peak(m,'right',3,5).at,null);
});
const arc=[0,1,2].map(i=>({t:i/30,x:300+20*i,y:320-4*i+.85*i*i}));
test('short gap can reconnect, distant noise is ignored and forecasts expire',()=>{
  const frames=Array.from({length:10},(_,i)=>[(3+i)/30,[{x:155,y:340,q:160}]]);
  const a=R.extend(arc,frames);
  assert.equal(a.forecast.length,6);
  assert.equal(a.recovered,null);
  frames[2][1].push({x:400,y:321,q:120});
  const b=R.extend(arc,frames);
  assert.deepEqual(b.recovered,[.167,400,321]);
  assert.equal(b.links.length,1);
  assert.equal(b.forecast.length,0);
  assert.equal(arc.length,3);
  assert.equal(R.extend([arc[0],arc[1],{t:.1,x:360,y:316}],[]).links.length,1);
});
function pair(){
  return ['me','op'].map((winner,i)=>({
    p:{winner,t_end:20+i*7,review:{game:1,a:2,b:1+i},auto:{order:'me',support:.6,heard:null}},
    meLeft:true,old:0,
    f:{action:{side:i?'left':'right'},links:[[]]},
    track:{last:{dir:1,label:null}},
    audio:{left:Array(11).fill(0),right:Array(11).fill(0),level:.1,heard:[1,1]}
  }));
}
test('adjacent reconsideration changes only the intermediate score and leaves an audit trail',()=>{
  const [a,b]=pair();
  const end={...b.p.review};
  assert(R.exchange(a,b,5));
  assert.deepEqual([a.p.winner,b.p.winner],['op','me']);
  assert.deepEqual([a.p.review.a,a.p.review.b],[1,2]);
  assert.equal(b.p.review.a,end.a);assert.equal(b.p.review.b,end.b);
  assert(a.p.unsure&&b.p.unsure);
  assert.equal(a.p.auto.revision.before,'me');assert.equal(b.p.auto.revision.peer,20);
});
test('protect anchors, literal calls, game boundaries, high support, match rules and change of ends',()=>{
  for(const change of [
    a=>a.lock={},(a,b)=>b.lock={},a=>a.p.auto.direct=true,a=>a.p.auto.support=.95,
    (a,b)=>b.p.review.game=2,(a,b)=>b.p.winner='me',
    a=>Object.assign(a.p.review,{a:9,b:10}),
    (a,b)=>{Object.assign(a.p.review,{game:5,a:5,b:3});b.p.review.game=5;},
    a=>a.audio.left[2]=100
  ]){
    const [a,b]=pair();change(a,b);
    const before=JSON.stringify([a,b]);
    assert(!R.exchange(a,b,5));
    assert.equal(JSON.stringify([a,b]),before);
  }
});
test('a directional forecast alone never establishes a winner',()=>{
  const [a,b]=pair();
  for(const [r,d] of [[a,-1],[b,1]]){
    r.track.last={label:'net',dir:d,path:[{u:90*d,x:500}]};
    r.f.forecast=[[1,500+40*d,300]];
    r.f.action=null;
  }
  assert(!R.exchange(a,b,5));
  b.f.action={side:'left'};
  assert(R.exchange(a,b,5));
  assert.equal(a.p.auto.revision.reason,'edge');
});
test('missing flight: require contradictory model and swing or trajectory evidence',()=>{
  const [a,b]=pair();
  b.track.last=null;
  a.old=.2;a.alternative=-1.2;
  a.f={own:{strength:-2},reply:{strength:-2},links:[]};
  assert(!R.exchange(a,b,5));
  a.f.own.strength=.2;
  assert(R.exchange(a,b,5));
  assert.equal(a.p.auto.revision.reason,'gap');
});
