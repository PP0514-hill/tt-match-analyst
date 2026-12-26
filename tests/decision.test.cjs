const test=require('node:test'),assert=require('node:assert/strict')
const D=require('../voice/decision.js'),V=require('../voice/validation.js'),C=require('../voice/confidence.js')
const s={x:480,y:360,half:240,depth:70,m:0}
const path=[308,316,324,317,312].map((y,i)=>({t:1+i/30,x:515+i*30,y}))
test('single-camera contact has a table plane anchor, a height envelope, and mirrors',()=>{
  const hit=D.arc(path,s),rev=D.arc(path.map(p=>({...p,x:960-p.x})),s)
  assert.equal(hit.half,'right');assert.equal(rev.half,'left')
  assert(Math.abs(hit.x+rev.x-2.74)<.002)
  assert(hit.y>0&&hit.y<1.525);assert.equal(hit.z,.02)
  assert.equal(hit.track[2][3],.02)
  assert(hit.track[0][3]>.02&&hit.track[0][4]>hit.track[2][4])
})
test('an extrapolation or a long gap never establishes a bounce',()=>{
  assert.equal(D.arc(path.slice(0,3),s),null)
  assert.equal(D.arc(path.map((p,i)=>({...p,t:i})),s),null)
  assert.equal(D.arc(path.map(p=>({...p,y:p.y+80})),s),null)
  assert.equal(D.arc(path,{...s,depth:0}),null)
  const flight=path.map((p,i)=>({...p,y:238+3*i,x:570+33*i}))
  const exit=D.clearance(flight,s,1)
  assert(exit.clear&&exit.projected)
  assert.equal(D.arc(flight,s),null)
  assert.equal(D.clearance(flight,s,-1),null)
})
test('a trailing transfer is separated only with a real break and opposing shots',()=>{
  const shot=(t,d)=>({dir:d,path:path.map((q,i)=>({...q,t:t+i/30,x:480+d*(i*60-100),u:d*(i*60-100),v:q.y-360}))})
  const list=[shot(.25,1),shot(.85,-1),shot(2.6,1)]
  const bounds=[{start:.25,end:1,support:.9,stop:.9}],w=new Float32Array(25)
  const split=shots=>D.splitTail({t_start:0,t_end:2.75},shots,bounds,s,w,[])
  const r=split(list)
  assert.equal(r.time.t_end,1);assert.equal(r.tail.tag,'transfer');assert(r.end.retimed)
  assert.equal(split([list[0],list[2]]),null)
  assert.equal(split([...list,shot(2.61,-1)]),null)
})
test('a weak one-direction rescue moves to the queue without losing time or prior exclusions',()=>{
  const time={t_start:.5,t_end:2},end={rescued:true,turns:0,margin:75}
  const plan={times:[time],ends:[end],skipped:[{t_start:0,t_end:.45,tag:'warm'}]}
  const ex={bounds:[],shots:[]},w=new Float32Array(2*D.size)
  assert.equal(D.screen(plan,[],s,ex,null),plan)
  const r=D.screen(plan,[],s,ex,w)
  assert.deepEqual(r.times,[]);assert.deepEqual(r.ends,[])
  assert.deepEqual(r.skipped.map(p=>p.tag),['warm','transfer'])
  assert.equal(r.skipped[1].t_end,time.t_end);assert.equal(plan.ends[0],end)
  end.turns=2
  assert.deepEqual(D.screen(plan,[],s,ex,w).times,[time])
})
test('review priority retains disputed, corrected and projected points even with high reliability',()=>{
  const p={check:true,winner:'me',auto:{meLeft:true,terminal:{x:[],turns:3,side:'left',strong:true},
    assessment:{kind:'play',valid:97,trust:96}}}
  assert.equal(C.selected(p,45),false);assert(C.selected(p,85))
  for(const k of ['projected','adjusted','rescued']){
    p.auto.terminal[k]=true;assert(C.selected(p,45));delete p.auto.terminal[k]
  }
  p.auto.assessment.kind='unclear';assert(C.selected(p,45))
  p.check=false;assert(!C.selected(p,45))
})
test('a start-only disagreement needs independent confirmation before deferral',()=>{
  const p={review:{a:2,b:1},auto:{direct:true,dissent:0,support:.97,startOnly:true,heard:[2,1],exchange:{conflict:true}}}
  assert(!C.force(p));p.auto.heard.reverse();assert(C.force(p))
  p.auto.heard.reverse();p.auto.poseConflict=true;assert(C.force(p))
})
test('v28 profile is optional, bound to the exchange model, finite and digest checked',async()=>{
  const base=Buffer.alloc(4),m={version:19,model:await V.hash(base),development:[],training:[]}
  for(const [k,d,n] of [['publicNet','detector',3865],['timeNet','temporal',829],['finishNet','finishDigest',25],['exchangeNet','exchangeDigest',8835],['decisionNet','decisionDigest',24]]){
    const b=Buffer.alloc(n*4);m[k]=b.toString('base64');m[d]=await V.hash(b)
  }
  const read=()=>V.manifest(Buffer.concat([base,Buffer.from(JSON.stringify(m))]),4)
  assert.equal((await read()).decision.length,24)
  m.decision=[];await assert.rejects(read());delete m.decision
  m.decisionDigest='x';await assert.rejects(read())
  const bad=Buffer.alloc(96);bad.writeFloatLE(Infinity)
  m.decisionNet=bad.toString('base64');m.decisionDigest=await V.hash(bad)
  await assert.rejects(read());delete m.decisionNet;delete m.decisionDigest
  assert.equal((await read()).decision,undefined)
})
test('v28 frozen audit includes the decision and unscored count',async()=>{
  const p={t_start:1,t_end:2,winner:'op',auto:{confidence:40,assessment:{kind:'unclear'},arc:{x:1}},review:{game:1,a:0,b:1}}
  const {data}=await V.freeze({stage:18},{points:[p],skipped:[{}],quality:{unpaired:1}})
  assert.equal(data.version,28);assert.equal(data.skipped,2)
  assert(data.rows[0].force);assert.equal(data.rows[0].arc.x,1)
})
