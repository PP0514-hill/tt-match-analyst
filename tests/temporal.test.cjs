const test=require('node:test');
const assert=require('node:assert/strict');
const T=require('../voice/temporal.js');
const R=require('../voice/rally.js');
const C=require('../voice/confidence.js');
const V=require('../voice/validation.js');
const S=require('../voice/trace.js');

function scene(){
  return Array.from({length:5},(_,i)=>{
    const p={x:120+i*34,y:310+Math.round(.8*i*i),q:79};
    p.feature=T.sample(p,new Uint8Array(147).fill(181));
    return [i/30,[p]];
  });
}
test('five frame input respects camera time, missing detections and clutter',()=>{
  const seq=scene(),p=seq[2][1][0];
  seq[1][1].push({...p,x:612,q:220});
  const x=T.window5(seq,2,p);
  assert.equal(x.length,50);
  assert.deepEqual([0,10,20,30,40].map(i=>x[i]),[1,1,1,1,1]);
  assert(x[17]<1);
  seq[1][1]=[];seq[4][0]=20;
  const y=T.window5(seq,2,p);
  assert.equal(y[10],0);assert.equal(y[40],0);
});
test('temporal inference boosts weak linked spots only, never inserts a prediction',()=>{
  const weights=new Float32Array(T.count);
  weights[weights.length-1]=9;
  const rows=scene();rows[0][1]=[];
  const stats=T.refine(rows,weights,'side');
  assert.equal(stats.tested,4);assert(stats.raised>0);assert.equal(rows[0][1].length,0);
  assert(rows[2][1][0].q>79);assert(!rows[2][1][0].feature);
  assert.throws(()=>T.network(weights.slice(0,-1)));
  weights[0]=NaN;assert.throws(()=>T.network(weights));
});
test('weights require a complete verified venue profile and independent digest',async()=>{
  const head=new Uint8Array(10),model=await V.hash(head);
  const a=Buffer.alloc(3865*4),b=Buffer.alloc(T.count*4);
  const m={model,version:19,training:[],development:[],detector:await V.hash(a),publicNet:a.toString('base64'),
    timeNet:b.toString('base64'),temporal:await V.hash(b)};
  const profile=()=>V.manifest(Buffer.concat([head,Buffer.from(JSON.stringify(m))]),10);
  assert.equal((await profile()).sequence.length,T.count);
  m.sequence=[];await assert.rejects(profile());delete m.sequence;
  m.temporal='x';await assert.rejects(profile());
  b.writeFloatLE(Infinity);m.timeNet=b.toString('base64');m.temporal=await V.hash(b);
  await assert.rejects(profile());
});
function rally(t,d,n){
  return {begin:t,end:t+d,turns:n,shots:Array.from({length:n+1},(_,i)=>({dir:i%2?-1:1,path:[{t,x:200,u:-140,v:-45,y:245},{t:t+d,x:520,u:140,v:-45,y:245}]}))};
}
test('opening practice and isolated returns are still available as unscored segments',()=>{
  const play=rally(21,4,8);
  const s=R.standalone([rally(1,3,7),rally(7,4,9),rally(15,1,0),rally(18,1,2),play],null);
  R.classify({points:[],skipped:s.skipped},{});
  assert.deepEqual(s.skipped.map(x=>x.tag),['warm','warm','short']);
  assert.equal(s.times.length,2);
  assert.equal(R.warmups([play]).size,0);
});
test('ignore isolated card resets and keep a delayed corroborated change reviewable',()=>{
  const missing={signal:{board:true,flights:0,turns:0},t_end:6};
  const present={signal:{board:true,side:'left',flights:2,turns:1},t_end:4};
  assert.deepEqual(R.played([present,missing]),[present]);
  const row=R.align([{board:true,side:'left',at:6,power:37}],[rally(1,1,0)],true)[0];
  assert(!row.signal.partial);
  const g=rally(1,1,0);g.shots[0].path=Array(6).fill({u:5});
  const late=R.align([{board:true,side:'left',at:6,power:37}],[g],true)[0];
  assert(late.signal.partial&&late.signal.occluded);
});
function draft(){
  return ['me','me','op'].map((winner,i)=>({winner,t_end:2+8*i,unsure:true,check:true,
    review:{game:1,a:Math.min(2,i+1),b:i===2?1:0,kind:'estimate'},
    auto:{heard:[[0,1],[1,1],[2,1]][i],order:'me',direct:i===2,callLevel:.93,support:.64,
      flight:{left:[-1.4,0,1.35][i],meLeft:true}}}));
}
test('a later anchor corrects the intervening cumulative sequence and freezes the warning',async()=>{
  const p=draft();
  assert.equal(S.rewind(p,[],5),1);
  assert.deepEqual(p.map(x=>x.winner),['op','me','me']);
  assert.deepEqual(p.map(x=>[x.review.a,x.review.b]),[[0,1],[1,1],[2,1]]);
  assert.deepEqual(p[1].auto.rewind.before,[2,0]);
  assert.equal(S.rewind(p,[],5),0);
  C.sequence(p);
  assert(p.every(x=>C.selected(x,45)));
  const audit=await V.freeze({stage:15},{points:p,skipped:[{},{}]});
  assert.equal(audit.data.version,25);assert(audit.data.rows.every(r=>r.force));
  assert.equal(audit.data.skipped,2);
});
test('do not rewrite locks, confirmed rallies, ambiguous paths, court changes or service conflicts',()=>{
  for(const alter of [
    a=>a[1].review.kind='confirmed',a=>a[2].review.game=2,
    a=>a[2].auto.direct=false,a=>a[0].auto.view={clear:true,left:true,expectedLeft:false},
    a=>a.forEach(p=>p.auto.flight.left=0),a=>a[0].auto.gesture={at:3}
  ]){
    const p=draft();alter(p);
    const orig=structuredClone(p);
    assert.equal(S.rewind(p,[],5),0);
    assert.deepEqual(p,orig);
  }
  assert.equal(S.rewind(draft(),[null,{a:2,b:0}],5),0);
});
test('only a strong measured spot inside a short break is shown on replay',()=>{
  const ball={paths:[[[0,120,310],[.067,188,313],[.25,375,340]]]};
  const rows=scene();
  for(const [,a] of rows)a[0].temporal=84;
  const p={winner:'op',auto:{ball}};
  assert.equal(T.attach([p],rows),0);
  for(const [,a] of rows)a[0].temporal=98;
  assert.equal(T.attach([p],rows),1);
  assert.deepEqual(ball.relinked,[[.033,154,311]]);
  assert.equal(p.winner,'op');
  assert.equal(ball.paths[0].length,3);
});
test('a serve that descends on the near half stops opening warmup detection',()=>{
  const g=rally(1,3,7),next=rally(7,4,9);
  const s={half:110,depth:62};
  g.shots[0].path=[{u:-135,y:210},{u:-65,y:250}];g.shots[1].dir=1;
  assert(R.hasServe(g,s));assert.equal(R.warmups([g,next],s).size,0);
  g.shots[0].path[1].u=10;
  assert(!R.hasServe(g,s));assert.equal(R.warmups([g,next],s).size,2);
});
