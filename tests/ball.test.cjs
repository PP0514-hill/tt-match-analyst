const {test}=require('node:test');
const assert=require('node:assert/strict');
const {court,trace,landings,inspect,summary}=require('../voice/ball.js');
const {decode}=require('../voice/score.js');

function scene(path){
  const edge=Array.from({length:91},(_,i)=>{
    const dx=i*5+295-550;
    return Math.round(380+dx*(dx<0?.065:-.18));
  });
  return {
    edges:[0,1,2,3].map(t=>[t,edge]),
    frames:path.map(([u,v],i)=>[1+i/30,[{x:550+u,y:380+u*.065+v,q:145},{x:323,y:300,q:180}]])
  };
}
test('no desk, static highlight, or broken sequence cannot supply a flight',()=>{
  const a=scene(Array(10).fill([0,-42]));
  const r={t_start:.8,t_end:1.5};
  assert.equal(court(a.edges,1).x,550);
  assert.deepEqual(trace(a,r),[]);
  assert.deepEqual(trace({...a,edges:[]},r),[]);
  assert.equal(inspect(scene([[-40,-45],[0,-43],[30,-38]]),r).last,undefined);
});
test('bounce in the projected table and rejection outside the desk',()=>{
  const arc=(x,v)=>[{x:x-17,u:x-17,v:v-8,t:1},{u:x,v,t:1.033},{x:x+17,u:x+17,v:v-7,t:1.067}];
  assert.equal(landings(arc(-130,-15))[0].side,'left');
  assert.equal(landings(arc(90,-36))[0].side,'right');
  assert.deepEqual(landings(arc(-310,-18)),[]);
  assert.deepEqual(landings(arc(40,-74)),[]);
});
test('a flight dying at the net implies a point for the receiver, subject to side changes',()=>{
  const data=scene([[-176,-60],[-150,-63],[-125,-64],[-101,-62],[-78,-58],[-56,-51],[-36,-42],[-18,-31]]);
  const t=inspect(data,{t_start:.8,t_end:1.3});
  assert.equal(t.last.label,'net');
  assert.equal(summary(t,true).winner,'op');
  assert.equal(summary(t,false).winner,'me');
  assert.equal(summary(t,true).paths[0].length,8);
  const raw=new Float32Array(150*37),vision=new Float32Array(150);
  for(let i=0;i<150;i+=5){vision[i+3]=7;vision[i+1]=2;}
  const opts={vision,ball:data,first_server:'me',best_of:5,times:[{t_start:.8,t_end:1.3}]};
  const p=decode(raw,opts).points[0];
  assert.equal(p.winner,'op');
  assert.equal(p.auto.ball.used,true);
  assert(p.unsure);
  const locked=decode(raw,{...opts,locks:[{game:1,a:1,b:0}]}).points[0];
  assert.equal(locked.winner,'me');
  assert.equal(locked.auto.ball.winner,'op');
});
test('descending below the baseline without a bounce gives an out candidate',()=>{
  const data=scene([[168,-65],[140,-70],[110,-73],[78,-73],[44,-70],[8,-64],[-30,-55],[-70,-43],[-112,-28],[-156,-10],[-202,11],[-250,35]]);
  const t=inspect(data,{t_start:.8,t_end:1.4});
  assert.equal(t.last.label,'out');
  assert.equal(summary(t,true).winner,'me');
  assert.equal(summary(t,true).landings.length,0);
});
test('a verified two-bounce shape is distinct from an occluded return',()=>{
  const data=scene([[-106,-56],[-84,-61],[-62,-64],[-40,-65],[-18,-64],[4,-60],[26,-54],[46,-46],[66,-36],[77,-41],[87,-44],[96,-45],[104,-44],[111,-41],[117,-36],[123,-40],[129,-42]]);
  const t=inspect(data,{t_start:.8,t_end:1.54});
  assert.equal(t.last.label,'miss');
  assert.equal(summary(t,true).winner,'me');
  const cut=inspect({...data,frames:data.frames.slice(0,12)},{t_start:.8,t_end:1.4});
  assert.equal(cut.last.label,null);
});
