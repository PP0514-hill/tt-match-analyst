const test=require('node:test');
const assert=require('node:assert/strict');
const F=require('../voice/finish.js'),S=require('../voice/scene.js'),V=require('../voice/validation.js');
const R=require('../voice/rally.js'),P=require('../voice/pose.js');
const surface={x:480,y:340,half:240,depth:60,side:true};
const group=(dir=1,ys=[225,236,248,268,287,300])=>({
  shots:[{dir,path:ys.map((y,i)=>({x:480+dir*(i-5)*45,y,t:1+i/30,u:dir*(i-5)*45,v:y-340}))}],
  turns:3,begin:.5,end:1+5/30
});
function leg(y){const g=group(1,y);for(const p of g.shots[0].path){p.u+=230;p.x+=230;}return g;}
const e={reason:'net',side:'right',strong:true};
test('mirrored endings use the same evidence and predict opposite physical sides',()=>{
  const w=new Float32Array(F.size);w[1]=-5;
  const a=F.infer(group(),surface,e,[],w);
  const b=F.infer(group(-1),surface,{...e,side:'left'},[],w);
  assert.deepEqual(a.x,b.x);assert.equal(a.x.length,F.size);
  assert.equal(a.fault,'net');assert.equal(b.fault,'net');
  assert.equal(a.side,'right');assert.equal(b.side,'left');
  assert.equal(F.infer(group(),null,e,[],w),e);
});
test('a descent beyond the end line suggests out, a bounce alone does not establish a missed return',()=>{
  const w=new Float32Array(F.size);w[0]=-4;
  assert.equal(F.infer(leg([238,242,252,275,303,337]),surface,{...e,reason:'long'},[],w).fault,'out');
  const g=leg([280,289,311,299,288,280]);
  const h=F.landings(g,surface);
  assert.equal(h.length,1);assert.equal(h[0].side,'right');
  w[0]=4;
  assert.equal(F.infer(g,surface,{...e,reason:'bounce'},[],w).fault,null);
  g.shots[0].path[3].t+=.12;
  assert.equal(F.landings(g,surface).length,0);
});
test('rising continuation is distinct from an observed landing',()=>{
  const w=new Float32Array(F.size);w[0]=4;
  const g=leg([248,255,265,277,291,303]),z=g.shots[0].path.at(-1);
  const frames=[1,2].map(i=>[z.t+i/30,[{x:z.x+45*i,y:z.y-6*i,q:123,temporal:90}]]);
  const a=F.infer(g,surface,{...e,reason:'unknown'},frames,w);
  assert.equal(a.fault,'miss');assert.equal(a.hits.length,0);
  assert.equal(F.infer(g,surface,{...e,reason:'unknown'},[],w).fault,null);
});
test('source balancing is invariant to duplication, adaptation excludes the current film',()=>{
  const x=Array(F.size).fill(0);x[0]=1;
  const a={x,y:1,key:'234',ms:4200},b={...a,y:0,key:'763'};
  assert.deepEqual(F.fit([a,b]),F.fit([a,a,a,b]));
  const base=new Float32Array(F.size),rows=Array.from({length:6},(_,i)=>({...a,ms:10*i}));
  assert.equal(F.adapt(base,rows,'other|234').n,0);
  assert.equal(F.adapt(base,rows,'other|763').n,6);
  assert(F.predict(x,F.adapt(base,rows,'other|763').weights)>.5);
  assert.equal(F.clean([{...a,x:[1]},null,{...a,x:x.map(()=>Infinity)}]).length,0);
});
test('personal samples require confirmation, overwrite edits and forget invalidated observations',()=>{
  const p={winner:'me',t_end:8,review:{kind:'estimate'},auto:{flight:{meLeft:true},terminal:{striker:'right',x:Array(F.size).fill(0)}}};
  assert.deepEqual(F.update([],'film|114',p,true),[]);
  p.review.kind='confirmed';
  let a=F.update([],'film|114',p,true);assert.equal(a[0].y,0);
  p.winner='op';a=F.update(a,'film|114',p,true);
  assert.equal(a.length,1);assert.equal(a[0].y,1);
  assert.deepEqual(F.update(a,'film|114',p,false),[]);
});
test('side table consensus rejects a single detection, backdrop, separated rails and unstable position',()=>{
  const rgb=new Uint8Array(480*270*4);
  function fill(l,r,top,bottom){
    for(let y=top;y<bottom;y++)for(let x=l;x<r;x++)rgb.set([35,72,164,255],4*(y*480+x));
  }
  fill(0,480,10,92);fill(65,200,142,174);fill(239,376,142,174);
  assert.equal(S.horizontal(rgb),null);
  rgb.fill(0);fill(120,360,142,174);
  const s=S.horizontal(rgb);
  assert(Math.abs(s.x-480)<5&&s.half>220);
  assert.equal(S.consensus([s,null,null]),null);
  assert.equal(S.consensus([s,{...s,x:200},{...s,x:620}]),null);
  assert.equal(S.consensus([s,s,null,s]).hits,3);
});
test('tracked table follows the camera and rejects a larger right-side referee',()=>{
  const table=S.anchor({multi:true,origin:{x:230,y:165}});
  const main=S.at(table,[[1,378,300],[2,448,350]],1.1);
  assert.equal(main.x,378);assert.equal(S.at(table,[[1,378,300]],8),table);
  function person(x,y,scale){
    const a=[];
    a[11]={x:x/960,y:(y-scale)/540,visibility:1};a[23]={x:x/960,y:y/540,visibility:1};
    return a;
  }
  const pair=P.bodies([person(812,304,108),person(570,240,62),person(142,324,92)],main.x,main);
  assert.equal(pair[1].scale,62);assert.equal(pair[0].scale,92);
  const snap=S.boxes([[1.1,...pair],[1.2,pair[0],null]],1.2);
  assert.equal(snap.t,1.1);assert(snap.boxes.every(Boolean));
});
test('score head requires a validated base and temporal profile, verified length, digest and finite values',async()=>{
  const h=Buffer.alloc(12),a=Buffer.alloc(3865*4),b=Buffer.alloc(829*4),w=Buffer.alloc(4*F.size);
  const m={version:19,model:await V.hash(h),development:[],training:[],publicNet:a.toString('base64'),
    detector:await V.hash(a),timeNet:b.toString('base64'),temporal:await V.hash(b),
    finishNet:w.toString('base64'),finishDigest:await V.hash(w)};
  const read=()=>V.manifest(Buffer.concat([h,Buffer.from(JSON.stringify(m))]),h.length);
  assert.equal((await read()).finishWeights.length,F.size);
  m.finishDigest='no';await assert.rejects(read());
  w.writeFloatLE(NaN);m.finishNet=w.toString('base64');m.finishDigest=await V.hash(w);
  await assert.rejects(read());
  delete m.finishNet;delete m.finishDigest;assert(!(await read()).finishWeights);
  m.finishWeights=[];await assert.rejects(read());
});
test('new head does not manufacture points in an empty or single-trajectory clip',()=>{
  const g=group();g.turns=0;
  const p=R.standalone([g],surface,new Float32Array(F.size),[]);
  assert.equal(p.times.length,0);assert.equal(p.skipped.length,1);
  assert.equal(R.standalone([],surface).times.length,0);
});
