const test=require('node:test');
const assert=require('node:assert/strict');
const A=require('../voice/point-ai.js');

test('patch classifier uses a fixed, finite parameter block and ranks the candidate',()=>{
  const weights=new Float32Array(A.count);
  const patch=new Uint8Array(147);
  const p={q:100};
  A.detector(weights)(p,patch);
  assert.equal(p.q,95);
  weights[weights.length-1]=10;
  p.q=100;A.detector(weights)(p,patch);
  assert.equal(p.q,140);
  assert.throws(()=>A.detector(weights.subarray(1)));
  weights[10]=NaN;
  assert.throws(()=>A.detector(weights));
});

const x=Array(A.size).fill(0);x[0]=1;
const draft={t_end:7.2,winner:'me',auto:{flight:{meLeft:true,x}},review:{kind:'estimate'}};
const fp='private.mp4|12345';
test('only explicit manual labels train, duplicate edits replace rather than accumulate',()=>{
  assert.deepEqual(A.update([],fp,draft,true),[]);
  const p={...draft,review:{kind:'confirmed'}};
  assert.deepEqual(A.update([],fp,p,false),[]);
  assert.deepEqual(A.update([],fp,{...p,auto:{}},true),[]);
  const rows=A.update([],fp,p,true);
  assert.deepEqual(rows,[{key:'12345',ms:7200,x,y:1}]);
  const revised=A.update(rows,fp,{...p,winner:'op',review:{kind:'call'}},true);
  assert.deepEqual(revised,[{...rows[0],y:0}]);
  assert.deepEqual(A.update(revised,fp,draft,true),[]);
  assert.deepEqual(A.clean([{...rows[0],x:[Infinity]},null]),[]);
  assert.equal(A.clean(Array(550).fill(rows[0])).length,500);
});
test('learning affects future other videos only and can be fully discarded',()=>{
  const rows=A.update([],fp,{...draft,review:{kind:'confirmed'}},true);
  const base=new Float32Array(A.size);
  const other=A.adapt(base,rows,'other|456');
  assert.equal(other.examples,1);
  assert(A.logit(x,other.weights)>0);
  assert.equal(A.logit(x,base),0);
  assert.equal(A.adapt(base,rows,'rename|12345').examples,0);
  assert.equal(A.adapt(base,[],fp).weights,base);
  assert.equal(A.adapt(base,rows,null).examples,0);
  assert.equal(A.features(null,0),null);
});
test('smart review ranks conflicts first, skips verified points and preserves chronology in storage',()=>{
  const rows=[{check:true,auto:{support:.98}},{check:false},{check:true,auto:{support:.5}},
    {check:true,conflict:true,auto:{support:1}}];
  assert.deepEqual(A.rank(rows),[rows[3],rows[2],rows[0]]);
  assert.match(A.priority(rows[3]).why,/衝突/);
});
