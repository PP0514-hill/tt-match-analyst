// Run with node --test tests/review.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const code = f => fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const main = code('index.html');
const scoring = main.slice(main.indexOf('function firstServerOfGame'),main.indexOf('/* ---------- player'));
const review = vm.runInNewContext('let match;\n'+scoring+code('review.js')+
  '\n({ ...TTReview, analyze(m){match=m; return TTReview.inspect(m,derive());} })');
function match(winners) {
  return {meta:{me:'甲',opponent:'乙',game_to:11,best_of:3,first_server:'me'},game_first_server_override:{},
    points:winners.map((winner,i)=>({winner,t_start:10*i+1,t_end:10*i+5}))};
}
test('the same score engine drives deuce, next game, final board and clips',()=>{
  const m=match([...Array(10).fill(['me','op']).flat(),'me','me',...Array(11).fill('me')]);
  const d=review.analyze(m);
  assert.equal(d.error,'');
  assert.equal(d.rows[20].server,'me');
  assert.equal(d.rows[21].server,'op');
  assert.equal(d.rows[22].server,'op');
  assert.equal(d.rows[20].critical,true);
  assert.equal(review.boardAt(d.events,216).a,12);
  assert.equal(review.boardAt(d.events,221).a,0);
  assert.equal(review.boardAt(d.events,500).gm,2);
  assert.equal(review.boardAt(d.events,500).game,2);
  assert.equal(review.cuts(d,'opening',0,1).length,4);
  assert.equal(review.cuts(d,'opening',5,5).length,1);
  assert.equal(d.rows[21].run,2);
  assert.equal(d.rows[22].run,11);
  assert.equal(d.rows.filter(review.filters.won[1]).length,11);
  m.points.push({winner:'op',t_end:350});
  assert.ok(review.analyze(m).error);
});
test('a correction cannot silently rewrite a subsequent spoken score',()=>{
  const m=match(['me','op','me']);
  m.points[1].ai='第1局第2分，乙得分。比分 1–1（報分）。';
  m.points[2].review={game:1,a:2,b:1,kind:'estimate'};
  assert.equal(review.analyze(m).conflicts,0);
  m.points[0].winner='op';
  const d=review.analyze(m);
  assert.equal(d.conflicts,1);
  assert.equal(d.checks,2);
  assert.equal(d.rows[1].status,'衝突');
  assert.equal(d.rows[2].status,'暫估');
  assert.equal(m.points[1].review,undefined);
  m.points[1].t_end=null;
  assert.ok(review.analyze(m).timing);
});
test('match already in progress and missing start time',()=>{
  const m=match(['op','op','op']);
  m.meta.start_games_me=1;
  delete m.points[0].t_start;
  const d=review.analyze(m);
  assert.equal(d.rows[0].game,2);
  assert.equal(d.rows[0].begin,0);
  assert.equal(review.cuts(d,'opening',1,2).length,0);
  assert.equal(review.cuts(d,'lost',1,2).length,3);
});
