const test=require('node:test');
const assert=require('node:assert/strict');
const M=require('../voice/mandarin.js');
const A=require('../voice/point-ai.js');

test('Mandarin attention uses only the fixed encoder format and two score slots',()=>{
  const signal=new Float32Array(456*50),w=new Float32Array(M.count);
  assert.throws(()=>M.classify(signal,w.slice(1),0));
  assert.throws(()=>M.classify(signal.slice(1),w,0));
  for(let i=1;i<=3;i++)w[i*M.count/3-13+7]=3;
  const {scores}=M.classify(signal,w,.08);
  assert.equal(scores.length,22);
  assert(Math.abs(scores[7]-3)<1e-5&&Math.abs(scores[18]-3)<1e-5);
});
test('spoken training targets follow next server, reject inferred or unsupported scores',()=>{
  const r={kind:'call',game:1,a:2,b:1};
  assert.deepEqual(M.target(r,'me','server'),[1,2]);
  assert.deepEqual(M.target(r,'me','fixed'),[2,1]);
  assert.deepEqual(M.target({...r,game:2},'me','server'),[2,1]);
  assert.equal(M.target({...r,kind:'estimate'},'me','fixed'),null);
  assert.equal(M.target({...r,a:11},'op','server'),null);
});
test('cross-match adaptation learns both digits and excludes the same video and other networks',()=>{
  const codes=[0,1].map(i=>Array.from({length:48},(_,j)=>i===j?255:0));
  const old='old|100',p={t_end:12};
  const rows=M.update([],old,p,[4,7],codes,'v');
  assert.equal(rows.length,1);
  assert.equal(M.fit(rows,'renamed|100','v').count,0);
  assert.equal(M.fit(rows,'next|150','u').count,0);
  const trained=M.fit(rows,'next|150','v');
  assert.equal(trained.count,1);
  const neutral={scores:Array(22).fill(0),codes};
  const pred=trained.apply(neutral);
  assert(pred.scores[4]>pred.scores[7]&&pred.scores[18]>pred.scores[15]);
  assert.deepEqual(neutral.scores,Array(22).fill(0));
  const revised=M.update(rows,old,p,[7,4],codes,'v');
  assert.equal(revised.length,1);
  assert.deepEqual(revised[0].pair,[7,4]);
  assert.equal(M.update(revised,old,p,null).length,0);
  assert.equal(M.clean([{...rows[0],codes:[null]},null]).length,0);
  assert.equal(M.clean(Array(600).fill(rows[0])).length,500);
});
test('review prioritizes rescued and possible replay points but excludes reviewed ones',()=>{
  const rows=['','repeat','recovered'].map((event,i)=>({t_end:i,check:true,auto:{support:.8,event}}));
  assert.deepEqual(A.rank(rows),[rows[1],rows[2],rows[0]]);
  rows[1].check=false;
  assert.deepEqual(A.rank(rows),[rows[2],rows[0]]);
});
