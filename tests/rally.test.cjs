const test=require('node:test');
const assert=require('node:assert/strict');
const R=require('../voice/rally.js'),V=require('../voice/validation.js');

function card(digit){
  const a=new Uint8Array(144).fill(210);
  for(let i=0;i<30;i++)a[digit*40+i]=30;
  return a;
}
function film(left,right){
  return Array.from({length:90},(_,i)=>[i/10,card(left(i)),card(right(i))]);
}
test('stable left and right flips survive, simultaneous resets and flashes do not',()=>{
  const still=()=>0,turn=i=>+(i>=45);
  assert.deepEqual(R.flips(film(turn,still)).map(s=>s.side),['left']);
  assert.deepEqual(R.flips(film(still,turn)).map(s=>s.side),['right']);
  assert.deepEqual(R.flips(film(turn,turn)),[]);
  assert.deepEqual(R.flips(film(i=>+(i===50),still)),[]);
});
test('do not reuse a previous flight or follow a lone background dot',()=>{
  const group=(end,turns=0)=>({begin:end-.4,end,turns,shots:[{path:[{u:-100},{u:40}]}]});
  const delayed=R.align([{at:9}], [group(2),group(4.5)]);
  assert.equal(delayed[0].t_end,4.64);
  assert.equal(R.align([{at:9}],[group(4.5)])[0].t_end,8.3);
  const consecutive=R.align([{at:6},{at:10}],[group(5,1)]);
  assert.equal(consecutive[1].group,null);
  assert(consecutive[1].t_start>consecutive[0].t_end);
});
test('a weak flip without play at a game boundary stays unpaired, including after deuce',()=>{
  const flip=(side,flights=0)=>({signal:{side,flights,power:30},t_end:5});
  const deuce=Array.from({length:20},(_,i)=>flip(i%2?'left':'right',1));
  const first=flip('left'),second=flip('left'),reset=flip('right'),resume=flip('left',3);
  assert.deepEqual(R.played([reset,...deuce,first,second,reset,resume]),[...deuce,first,second,resume]);
});
test('v22 freezes skipped segments and unused signals even when the visible queue changes',async()=>{
  const point={t_end:5,winner:'me',auto:{confidence:70,gesture:{board:true}},review:{game:1,a:1,b:0}};
  const audit=await V.freeze({stage:12,first_server:'me',best_of:1,fp:'a'},{
    points:[point],skipped:[{},{}],quality:{unpaired:3}
  });
  point.auto.cardStable=true;
  assert.equal(audit.data.version,22);
  assert.equal(audit.data.skipped,5);
  const ref={meta:{first_server:'me',best_of:1,game_to:11},video_fp:'a',points:[{winner:'me',t_end:5}]};
  const result=await V.compare(audit,ref,45,true);
  assert.equal(result.low,1);
  assert.equal(result.ok,1);
});
