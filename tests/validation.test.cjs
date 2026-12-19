const test=require('node:test');
const assert=require('node:assert/strict');
const V=require('../voice/validation.js'),C=require('../voice/confidence.js');
const meta={first_server:'me',best_of:1,game_to:11};
function game(){
  return {video_fp:'clip|1',meta,points:Array.from({length:11},(_,i)=>({
    winner:'me',t_end:10*(i+1),review:{a:i+1,b:0,game:1,kind:'confirmed'}
  }))};
}
function draft(){
  const d=game();
  for(const p of d.points)p.auto={confidence:90};
  return {...d,skipped:[]};
}
const save=d=>V.freeze({...meta,fp:d.video_fp},d);
test('fingerprint ignores filename; source flags separate training, tuning, and unknown',async()=>{
  const key=await V.fingerprint(new File(['clip'],'a'));
  assert.equal(key,await V.fingerprint(new File(['clip'],'b')));
  const bytes=new Uint8Array([1,2,3]);
  const m={version:19,model:await V.hash(bytes),development:[key],training:[]};
  const record=await V.manifest(await new Blob([bytes,JSON.stringify(m)]).arrayBuffer(),3);
  assert.equal(V.category(record,key,false),'development');
  assert.equal(V.category({...record,training:[key]},key,false),'training');
  assert.equal(V.category(record,'new',false),'candidate');
  assert.equal(V.category(record,'new',true),'local');
  assert.equal(V.category(await V.manifest(bytes.buffer,3),key,false),'unknown');
  bytes[0]=9;
  await assert.rejects(V.manifest(await new Blob([bytes,JSON.stringify(m)]).arrayBuffer(),3));
});
test('alternate passes use predicted times, keep decisions, and flag dissent',()=>{
  const opts={swing:{},clear:{},weights:[1],ai:true},seen=[];
  const d=draft();
  const decode=(_,o)=>{
    seen.push(o);
    const result=structuredClone(d);
    if(!o.clear)result.points[0].winner='op';
    return result;
  };
  const result=C.evaluate(decode,[],opts);
  assert.equal(seen.length,4);
  assert.equal(seen[1].times[0].t_end,10);
  assert.equal(result.points[0].winner,'me');
  assert.equal(result.points[0].auto.dissent,1);
  assert.equal(result.points[1].auto.dissent,0);
  assert.equal(opts.times,undefined);
});
test('threshold is strict; keep exceptional cases and exclude reviewed points',()=>{
  const row={winner:'me',check:true,auto:{support:.85,direct:true,heard:[1,0],flight:{meLeft:true,left:1}}};
  assert.equal(C.rate(row).score,85);
  assert.equal(C.selected(row,85),false);
  assert.equal(C.selected(row,93),true);
  assert.equal(C.selected({...row,auto:{...row.auto,event:'repeat'}},60),true);
  assert.equal(C.selected({...row,check:false},93),false);
  assert.deepEqual(C.queue([row,{check:true},{conflict:true}],85),[{conflict:true},{check:true}]);
  assert.equal(C.rate({...row,auto:{}}).score,0);
});
test('frozen predictions survive edits; unmatched pairs never become simulated fixes',async()=>{
  const d=draft(),ref=game();
  d.points[0].winner='op';d.points[0].auto.confidence=80;
  d.points[1].t_end+=2;
  d.points[2].t_end+=2.06;
  d.points[3].winner='op';
  ref.points[4].unsure=true;
  d.points.push({...d.points[4],t_end:50.1});
  const audit=await save(d);
  d.points[0].winner='me';
  const v=await V.compare(audit,ref);
  assert.deepEqual([v.total,v.n,v.ok,v.low,v.fixed,v.highWrong,v.missing.length,v.extra,v.certain],[11,12,8,1,1,1,1,2,10]);
  const strict=await V.compare(audit,ref,93);
  assert.equal(strict.ok,8);assert.equal(strict.fixed,2);
  audit.data.rows[0].w='me';
  await assert.rejects(V.compare(audit,ref),/不完整/);
});
test('reject mismatched, automatic, incomplete, or inconsistent references',async()=>{
  const audit=await save(draft());
  for(const ref of [draft(),{...game(),video_fp:'x'},{...game(),voice:{}},
    {...game(),points:game().points.slice(1)},{...game(),points:game().points.slice(0,10)},
    {...game(),meta:{...meta,first_server:'op'}}])await assert.rejects(V.compare(audit,ref));
});
