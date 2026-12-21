const test=require('node:test'),assert=require('node:assert/strict');
const V=require('../voice/validation.js'),C=require('../voice/confidence.js');
const Pose=require('../voice/pose.js'),Venue=require('../voice/venue.js');

test('classify the moving relative wrist and require a departing trajectory for contact support',()=>{
  const player=x=>({xy:[[140,220],[180,220],[180,240],null,[x,240],null],scale:100});
  const frames=[[1,player(180),null],[1.12,player(230),null]];
  assert.equal(Pose.action(frames).linked,false);
  const ball={paths:[[[1.2,255,240],[1.23,300,255],[1.26,356,270]]]};
  const s=Pose.action(frames,ball);
  assert.deepEqual([s.side,s.arm,s.kind,s.linked],['left','左','前揮',true]);
  const disjoint={paths:[[[5.1,255,240],[5.13,300,255],[5.16,356,270]]]};
  assert.equal(Pose.action(frames,disjoint).linked,false);
  assert.equal(Pose.action([[1,player(180)],[1.7,player(230)]]),null);
  assert.equal(Pose.action([[1,player(180)],[1.12,player(180)]]),null);
});
test('reject the central official and incomplete players, retain no facial data',()=>{
  function person(x){
    return Array.from({length:33},(_,i)=>({x,y:i<20?.35:.6,visibility:.85}));
  }
  const [left,right]=Pose.bodies([person(.51),person(.15),[]]);
  assert.equal(right,null);assert.equal(left.xy.length,12);
});
test('venue correction gives each venue balanced influence and excludes current clip',()=>{
  const x=y=>Array.from({length:49},(_,i)=>y&&i===24?235:80);
  const rows=['a','b'].flatMap(site=>[0,0,1,1].map(y=>({x:x(y),y,key:site,site})));
  assert.equal(Venue.train(rows,'b').sites,1);
  assert.equal(Venue.train(rows.slice(0,4),'a'),null);
  const m=Venue.train(rows);
  assert.equal(m.sites,2);assert(m.boost(x(1))>m.boost(x(0)));
  assert.equal(Venue.train([{x:[],key:'a',site:'a',y:0}]),null);
  assert.equal(Venue.combine(null,null,null,true,{}),null);
});
test('reject altered or non-finite extra detector weights and preserve legacy profiles',async()=>{
  const bytes=new Uint8Array(12),model=await V.hash(bytes);
  const weights=Buffer.alloc(3865*4);
  async function record(badHash=false){
    const meta={model,version:19,training:[],development:[],publicNet:weights.toString('base64'),detector:badHash?'bad':await V.hash(weights)};
    return V.manifest(Buffer.concat([bytes,Buffer.from(JSON.stringify(meta))]),bytes.length);
  }
  assert.equal((await record()).weights.length,3865);
  await assert.rejects(record(true));
  weights.writeFloatLE(NaN);
  await assert.rejects(record());
  assert.deepEqual(await V.manifest(bytes,12),{model});
});
test('pose disagreement cannot silently exempt a rally or change the winner',async()=>{
  const point={winner:'me',check:true,auto:{support:1,poseConflict:true},review:{game:1,a:1,b:0}};
  assert(C.selected(point,45));
  const audit=await V.freeze({stage:13},{points:[point],skipped:[{}],quality:{unpaired:2}});
  assert.equal(audit.data.version,23);
  assert.equal(audit.data.rows[0].force,true);
  assert.equal(audit.data.rows[0].w,'me');
  assert.equal(audit.data.skipped,3);
});

test('a delayed flip keeps a timing warning and cannot be treated as stable corroboration',()=>{
  const R=require('../voice/rally.js');
  const row=R.align([{at:9,side:'left',board:true}],[{begin:2,end:5,turns:1,shots:[{path:[]}]}],true)[0];
  assert(row.signal.occluded);
  assert(row.t_end>5 && row.t_end<9);
});

test('original camera retains the trained oblique ranking when no venue correction is active',()=>{
  const original=p=>{p.q=89;};
  assert.equal(Venue.combine(original,null,null,false,{}),original);
  const stats={proposals:0,positive:0},candidate={q:70};
  Venue.combine(original,p=>{p.q=125;},null,true,stats)(candidate,[]);
  assert.equal(stats.proposals,1);
  assert.equal(stats.positive,1);
  assert(candidate.q>100);
});
