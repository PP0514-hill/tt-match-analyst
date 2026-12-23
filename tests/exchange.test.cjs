const test=require('node:test');
const assert=require('node:assert/strict');
const X=require('../voice/exchange.js'),R=require('../voice/rally.js');
const C=require('../voice/confidence.js'),V=require('../voice/validation.js');
const surface={x:480,y:340,half:240,depth:60};
const frames=Array.from({length:25},(_,i)=>[1+i/120,i===10?[]:[
  {x:261+i*18,y:230+Math.round(i*.7),q:135,temporal:93},
  {x:400,y:250,q:160,temporal:90}
]]);
test('native timestamps preserve 120 Hz movement and a missing image cannot become an observation',()=>{
  const s=X.link(frames,surface);
  assert.equal(s.length,1);assert.equal(s[0].path.length,24);
  assert(s[0].fast);assert(s[0].path.every(p=>p.t!==frames[10][0]));
  assert.equal(X.link(frames.map(([t,r])=>[t,r.slice(1)]),surface).length,0);
  const x=X.features(new Float32Array(1600),s,surface);
  assert.equal(x.length,480);assert(x.every(Number.isFinite));
  assert.equal(x[10*24+6],1);
});
test('pairing requires sustained activity and tolerates short points',()=>{
  const y=new Float32Array(180);
  const set=(a,b)=>{
    y[a*3+1]=.96;y[b*3+2]=.9;
    for(let i=a;i<=b;i++)y[i*3]=.92;
  };
  set(1,4);set(17,41);y[3*22+2]=.55;
  const bounds=X.intervals(y);
  assert.deepEqual(bounds.map(r=>[r.start,r.end]),[[.1,.4],[1.7,4.1]]);
  y.fill(0,21*3,35*3);assert.equal(X.intervals(y).length,1);
});
test('convolution rejects corruption and only reads a bounded time neighbourhood',()=>{
  const w=new Float32Array(X.count),x=new Float32Array(24*6);
  assert(X.infer(x,w).every(p=>p===.5));
  w[w.length-1]=2;const p=X.infer(x,w);
  assert.equal(p.length,18);assert(p[2]>.88&&p[1]===.5);
  w[0]=Infinity;assert.throws(()=>X.infer(x,w));
  assert.throws(()=>X.infer(x,w.slice(1)));
});
const ex={shots:X.link(frames,surface),bounds:[{start:.85,end:1.25,support:.92,stop:.91}]};
test('a single measured crossing plus a start and end can rescue a short point once',()=>{
  const w=new Float32Array(25);
  const r=R.standalone([],surface,w,frames,ex);
  assert.equal(r.times.length,1);assert.equal(r.ends[0].rescued,true);
  assert(C.force({auto:{terminal:r.ends[0]}}));
  const repeat=X.recover(r,[],surface,ex,()=>assert.fail());
  assert.equal(repeat.times.length,1);assert.equal(repeat.skipped.length,0);
  const original={times:[],ends:[],skipped:[{t_start:.7,t_end:1.2,tag:'warm'}]};
  assert.equal(X.recover(original,[],surface,ex,()=>assert.fail()).times.length,0);
});
test('motion alone stays unscored and retiming cannot exchange the winner',()=>{
  const r=R.standalone([],surface,new Float32Array(25),[],{...ex,shots:[]});
  assert.equal(r.times.length,0);assert.equal(r.skipped[0].tag,'boundary');
  const before={times:[{t_start:.5,t_end:2}],ends:[{side:'right'}],skipped:[]};
  const after=X.recover(before,[],surface,ex,()=>assert.fail());
  assert.equal(after.ends[0].side,'right');assert.equal(before.times[0].t_end,2);
  const p={...after.times[0],auto:{terminal:after.ends[0],ball:{}}};
  X.annotate({points:[p]},ex,{});
  assert(C.force(p));assert(p.auto.ball.nativeFast);
});
test('v27 interval details and manual review flag are included in the saved audit',async()=>{
  const p={t_start:1,t_end:2,winner:'me',auto:{meLeft:true,confidence:72,exchange:{conflict:true}},review:{game:1,a:1,b:0}};
  const a=await V.freeze({stage:17},{points:[p],skipped:[{}]});
  assert.equal(a.data.version,27);assert.equal(a.data.rows[0].start,1);
  assert.equal(a.data.rows[0].force,true);assert.equal(a.data.skipped,1);
  assert.equal(a.data.rows[0].meLeft,true);
});
test('weights are numeric, shape-checked, and optional for an older model',async()=>{
  const base=Buffer.alloc(12),m={version:19,model:await V.hash(base),development:[],training:[]};
  for(const [name,id,n] of [['publicNet','detector',3865],['timeNet','temporal',829],['finishNet','finishDigest',25],['exchangeNet','exchangeDigest',X.count]]){
    const w=Buffer.alloc(n*4);
    m[name]=w.toString('base64');m[id]=await V.hash(w);
  }
  const read=()=>V.manifest(Buffer.concat([base,Buffer.from(JSON.stringify(m))]),12);
  assert.equal((await read()).exchange.length,X.count);
  m.exchangeDigest='bad';await assert.rejects(read);
  const w=Buffer.alloc(4*X.count);w.writeFloatLE(NaN);
  m.exchangeNet=w.toString('base64');m.exchangeDigest=await V.hash(w);
  await assert.rejects(read);
  delete m.exchangeNet;delete m.exchangeDigest;
  assert(!(await read()).exchange);
  m.exchange=[];await assert.rejects(read);
});
test('opted-in fine tuning updates only boundary outputs and excludes the current film',()=>{
  const w=new Float32Array(X.count),id='a'.repeat(64),cache={key:'123',id};
  X.infer(new Float32Array(24*200),w,cache);
  const pts=Array.from({length:7},(_,i)=>({review:{kind:i===6?'estimate':'confirmed'},t_start:2*i+1,t_end:2*i+2}));
  for(const p of pts)cache.hidden[24*Math.round(p.t_end*10)]=1;
  const d=X.trainTimes([],pts,cache);
  assert.equal(d.saved,6);
  assert.equal(X.adapt(w,d.rows,'123',id).n,0);
  assert.equal(X.adapt(w,d.rows,'456','b'.repeat(64)).n,0);
  const m=X.adapt(w,d.rows,'456',id);
  assert.equal(m.n,6);
  assert(m.w.at(-27)>0);assert.equal(m.w.at(-3),0);
  assert.deepEqual(m.w.slice(0,-51),w.slice(0,-51));assert(w.every(x=>x===0));
  const invalid={...d.rows[0],v:[-1]};
  assert.deepEqual(X.clean([invalid]),[]);
  assert.equal(X.trainTimes(d.rows,pts.slice(0,2),cache).rows.length,2);
});
test('short projection is a compulsory review cue, never a synthetic bounce or definitive fault',()=>{
  const x=Array(25).fill(0);
  x[5]=-.1;x[6]=-1;x[8]=.25;x[9]=.75;
  const end={x,side:'left',striker:'left',hits:[]};
  const q=X.projection(end,surface);
  assert(q.projected);assert.equal(q.side,'right');assert(!q.fault);
  assert(C.force({auto:{terminal:q}}));assert.equal(q.hits.length,0);
  for(const i of [1,3,4,21,24]){x[i]=1;assert.equal(X.projection(end,surface),end);x[i]=0;}
  x[5]=-1;assert.equal(X.projection(end,surface),end);
});
