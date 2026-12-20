const test=require('node:test');
const assert=require('node:assert/strict');
const T=require('../voice/trace.js'),C=require('../voice/confidence.js'),V=require('../voice/validation.js');
function pair(){
  // 5-6 -> 5-7 -> 6-7, receiver first in speech.
  const scores=Array(22).fill(0);
  scores[6]=scores[17]=3;
  return ['op','me'].map((winner,i)=>({
    p:{t_end:10+i*8,winner,review:{game:3,a:5+i,b:7},auto:{order:'op',heard:[4,4],support:.95}},
    meLeft:true,alternative:0,audio:{at:12,cleanAt:12.1,level:1,call:{scores},original:scores.slice(),
      left:Array(11).fill(0),right:Array(11).fill(0)}
  }));
}
test('reconcile changes the intermediate score only; second pass is idempotent',()=>{
  const rows=pair();
  T.reconcile(rows,5);T.reconcile(rows,5);
  assert.deepEqual(rows.map(r=>r.p.winner),['me','op']);
  assert.deepEqual(rows.map(r=>[r.p.review.a,r.p.review.b]),[[6,6],[6,7]]);
  for(const {p} of rows){
    assert.equal(p.auto.revision.reason,'voice');assert(p.unsure);
    assert(C.selected({...p,check:true},45));
  }
});
test('respect manual locks, decider change, game boundaries and ambiguous audio',()=>{
  for(const edit of [
    r=>r[0].lock=true,r=>r[1].lock=true,r=>r[0].p.auto.direct=true,
    r=>r[1].p.review.game++,r=>r[0].audio.cleanAt+=1,r=>r[0].audio.level=.15,
    r=>r[0].p.auto.revision={},r=>r[0].audio.original.fill(0),
    r=>r[0].p.auto.heard=[4,8],r=>r[0].p.auto.heard=[6,6],
    r=>{r[0].p.review={a:3,b:5,game:3};r[1].p.review={a:4,b:5,game:3};
      r[0].audio.call.scores[4]=r[0].audio.call.scores[15]=5;
      r[0].audio.original=r[0].audio.call.scores;r[0].p.auto.heard=[1,1];}
  ]){
    const rows=pair();edit(rows);const before=structuredClone(rows);
    T.reconcile(rows,3);assert.deepEqual(rows,before);
  }
});
test('trace uncertain openings without overriding the winners or crossing locks',()=>{
  const ps=[1,2,3].map(n=>({t_end:n*10,winner:'me',review:{a:n,b:0,game:2},auto:{dissent:n<3?2:0}}));
  T.mark(ps,[null,null,true]);assert(!ps[0].auto.trace);
  T.mark(ps);assert.equal(ps[2].auto.trace.from,10);assert.equal(ps[0].auto.trace.to,30);
  assert(ps.every(p=>p.winner==='me'));
});
test('side normalization is bounded and symmetric',()=>{
  const input=()=>({times:new Float32Array(500),left:new Float32Array(500).fill(4),right:new Float32Array(500).fill(-2)});
  const m=input();assert.deepEqual(T.balance(m),[-.8,.8]);
  const r=input();[r.left,r.right]=[r.right,r.left];T.balance(r);
  assert.deepEqual(r.left,m.right);assert.deepEqual(r.right,m.left);
});
test('poor camera evidence sends all predictions to manual review, including frozen audits',async()=>{
  const points=Array.from({length:11},(_,i)=>({t_end:i+1,winner:'op',review:{game:1,a:0,b:i+1},auto:{support:1}}));
  const d=C.evaluate(()=>({points,skipped:[]}),[],{swing:{},trace:true});
  assert(d.quality.risky);
  const audit=await V.freeze({fp:'a',best_of:1,first_server:'op'},d);
  assert.equal(audit.data.version,20);
  assert(audit.data.rows.every(x=>x.force));
  assert(d.points.every(p=>C.selected({...p,check:true},1)));
});
test('a later confirmed conflict reopens only unverified rows since the last matching call',()=>{
  const rows=Array.from({length:6},(_,i)=>({game:i===5?2:1,t_end:i+1,ev:{kind:'estimate'},check:true,auto:{support:1}}));
  Object.assign(rows[1],{check:false,ev:{kind:'call'}});
  Object.assign(rows[4],{conflict:true,ev:{game:1,kind:'call',a:3,b:2},after_me:2,after_op:3});
  T.conflicts(rows);
  assert.deepEqual(rows.map(x=>!!x.backtrack),[false,false,true,true,true,false]);
  assert.equal(rows[2].backtrack.from,3);assert.equal(rows[2].backtrack.to,5);
  assert(C.selected(rows[2],1));
});
test('only an explicit prefix test accepts a partial manual record; ignore the unlabelled tail',async()=>{
  const meta={first_server:'me',game_to:11,best_of:5};
  const points=[10,20,30,40].map((t_end,i)=>({t_end,winner:'me',auto:{confidence:95},review:{a:i+1,b:0,game:1}}));
  const audit=await V.freeze({fp:'x',...meta},{points,quality:{},skipped:[]});
  const ref={meta,video_fp:'x',points:[{t_end:10,winner:'me'},{t_end:19,winner:'op'}]};
  await assert.rejects(V.compare(audit,ref));
  const v=await V.compare(audit,ref,45,true);
  assert.deepEqual([v.ok,v.n,v.total,v.extra,v.partial],[1,2,2,0,true]);
});
test('a rally fallback retains the rejected intervals and never bypasses the review queue',()=>{
  const before=T.recover;
  const point=t=>({winner:'me',t_end:t,review:{game:1,a:1,b:0},auto:{support:1}});
  try{
    T.recover=()=>[{t_start:1,t_end:3},{t_start:8,t_end:10}];
    const decode=(_,opts)=>opts.times?{points:opts.times.map(x=>point(x.t_end)),skipped:[]}:
      {points:[{...point(3),t_start:1}],skipped:[{t_start:8,t_end:10},{t_start:16,t_end:17}]};
    const d=C.evaluate(decode,[],{swing:{},trace:true,vision:[],ball:{}});
    assert.equal(d.points.length,2);assert.equal(d.skipped.length,1);
    assert.equal(d.skipped[0].t_end,17);assert(d.quality.recovered);
    assert(d.points.every(p=>p.auto.unfamiliar));
  }finally{T.recover=before;}
});
