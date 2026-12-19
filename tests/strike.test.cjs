const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const S=require('../voice/strike.js');
const M=require('../voice/mandarin.js');
const audio=require('../voice/acoustics.js');
const worker=fs.readFileSync(require.resolve('../voice/recognize.js'),'utf8');
const fft=vm.runInNewContext(worker.slice(worker.indexOf('function fft('))+';fft');

test('speaker model keeps unnamed, different speakers, source and networks separate',()=>{
  const codes=[0,1].map(i=>Array.from({length:48},(_,j)=>i===j?255:0));
  let rows=[];
  for(const [i,id] of ['A','B',''].entries())
    rows=M.update(rows,'src|'+(i+10),{t_end:7},[i,1],codes,'net',id);
  assert.equal(M.fit(rows,'x|15','net','A').count,1);
  assert.equal(M.fit(rows,'x|10','net','A').count,0);
  assert.equal(M.fit(rows,'x|15','net').count,1);
  assert.equal(M.fit(rows,'x|15','other','B').count,0);
  assert.equal(M.fit(rows,'x|15','net','C').count,0);
  const p=M.fit(rows,'x|15','net','B').apply({scores:Array(22).fill(0),codes});
  assert(p.scores[1]>p.scores[0]);
  assert.deepEqual(M.clean([{...rows[0],player:[]},{...rows[1],player:'a'.repeat(41)}]),[]);
});
test('separation preserves duration and original, attenuates diffuse sound, supports mono',()=>{
  const x=Float32Array.from({length:6501},(_,j)=>Math.sin(j*.22)*.1);
  const orig=x.slice(),mono=audio.separate(x,null,fft),diffuse=audio.separate(x,x,fft);
  assert.deepEqual(orig,x);
  assert.equal(mono.length,x.length);
  assert(mono.every(Number.isFinite));
  const energy=a=>a.reduce((s,v)=>s+v*v,0);
  assert(energy(mono)>energy(diffuse)&&energy(diffuse)>0);
  assert(audio.separate(new Float32Array(2048),null,fft).every(v=>v===0));
});
test('brief acoustic events alone cannot establish a contact',()=>{
  const x=new Float32Array(16000);
  assert.deepEqual(S.peaks(x),[]);
  x[8000]=1;
  const peaks=S.peaks(x);
  assert.equal(peaks.length,1);
  assert(Math.abs(peaks[0].at-.5)<.01);
  assert.equal(S.inspect({last:null},.8,peaks,{}),null);
});
test('last direction, acoustic coincidence and bounce exclusion',()=>{
  const path=[0,1,2,3].map(i=>({t:1+i/30,x:400+i*20,u:-150+i*20,v:-50+i,y:300+i}));
  const last={dir:1,span:60,path,hits:[]};
  const track={shots:[last],last},data={frames:[]};
  const inspect=()=>S.inspect(track,1.15,[{at:.97,q:4}],data);
  const f=inspect();
  assert.equal(f.x.length,S.size);
  assert(f.x.every(Number.isFinite));
  assert.deepEqual(f.contact,{at:.97,side:'left',sound:true,turn:false});
  last.hits=[{t:.98,side:'left'}];
  assert.equal(inspect().contact,null);
  track.shots.unshift({dir:-1,path:[{t:.94,x:402}]});
  assert.deepEqual(inspect().contact,{at:.97,side:'left',sound:false,turn:true});
});
