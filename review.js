// Derive presentation data from the app's scoring engine. Never infer a spoken
// score from the current winner: the two must be able to disagree after edits.
const TTReview = (() => {
  const labels = {automatic:'試判',call:'報分', estimate:'暫估', confirmed:'已確認', manual:'手記', conflict:'衝突'};
  function evidence(p) {
    if (p.review) return p.review;
    const old = /^第(\d+)局.*比分 (\d+)[–-](\d+)（(報分|暫估|已確認)）/.exec(p.ai || '');
    if (!old) return {kind:p.unsure ? 'estimate' : 'manual'};
    return {kind:({報分:'call',暫估:'estimate',已確認:'confirmed'})[old[4]],
      game:+old[1], a:+old[2], b:+old[3]};
  }
  const validTime = t => Number.isFinite(t) && t >= 0;
  function inspect(m,d) {
    const {meta} = m, rows = d.rows;
    const names = meta.mode === 'doubles'
      ? [(meta.me||'我')+'／'+(meta.partner||'搭檔'),(meta.opp1||'對1')+'／'+(meta.opp2||'對2')]
      : [meta.me||'我',meta.opponent||'對手'];
    let gm = +meta.start_games_me||0, go = +meta.start_games_op||0;
    const need = +meta.best_of ? Math.ceil(+meta.best_of/2) : Infinity;
    let error = '', timing = '', last = -1;
    const events = [];
    function add(t,r,status,a,b,winner=null) {
      events.push({t,game:r.game,status,a,b,gm,go,winner});
    }
    rows.forEach((r,i) => {
      r.i=i;
      r.no=r.score_me+r.score_op+1;
      r.ev=evidence(r);
      const {game,a,b,kind}=r.ev;
      r.conflict=['call','confirmed'].includes(kind) &&
        (game!==r.game || a!==r.after_me || b!==r.after_op);
      r.status=labels[r.conflict?'conflict':kind] || labels.manual;
      r.check=r.conflict || kind==='estimate' || !!r.unsure;
      if (!error && (Math.max(gm,go)>=need || !['me','op'].includes(r.winner)))
        error='第 '+(i+1)+' 分起超出賽制或缺少得分方，請檢查分數。';
      if (!timing && (!validTime(r.t_end) || r.t_end<=last ||
          (r.t_start!=null && (!validTime(r.t_start) || r.t_start>=r.t_end))))
        timing='第 '+(i+1)+' 分的時間缺漏或順序不符，請在核對區調整。';
      r.begin=validTime(r.t_start)? r.t_start : Math.max(0,last+0.2,r.t_end-6);
      if (r.no===1) add(i? Math.max(last,Math.min(r.begin,(r.t_end+last)/2)) : 0,r,'開局',0,0);
      if (Math.max(r.after_me,r.after_op)>=(+meta.game_to||11) && Math.abs(r.after_me-r.after_op)>=2)
        r.winner==='me'?gm++:go++;
      add(r.t_end,r,r.status,r.after_me,r.after_op,r.winner);
      last=r.t_end;
    });
    for (let i=0,j;i<rows.length;i=j) {
      for (j=i+1;j<rows.length && rows[j].game===rows[i].game && rows[j].winner===rows[i].winner;j++);
      for(let k=i;k<j;k++) rows[k].run=j-i;
    }
    return {m,d,rows,names,error,timing,events,conflicts:rows.filter(r=>r.conflict).length,
      checks:rows.filter(r=>r.check).length};
  }
  const filters={
    opening:['首局前四分',r=>r.game===1 && r.no<=4],
    critical:['關鍵分',r=>r.critical],
    lost:['連失三分以上',r=>r.run>=3 && r.winner==='op'],
    won:['連得三分以上',r=>r.run>=3 && r.winner==='me'],
    serve:['發球失分',r=>r.server==='me' && r.winner==='op'],
    receive:['接發失分',r=>r.server==='op' && r.winner==='op'],
    star:['★ 手選好球',r=>r.star], all:['全部回合',()=>true]
  };
  function cuts(info,key,pre,post) {
    const list=[];
    for(const r of info.rows.filter(filters[key][1])){
      const start=Math.max(0,r.begin-pre),end=r.t_end+post;
      const prev=list.at(-1);
      if (prev && start<=prev.end) prev.end=Math.max(prev.end,end);
      else list.push({start,end});
    }
    return list;
  }
  function boardAt(events,t) {
    let a=0,b=events.length;
    while (a+1<b) {const k=(a+b)>>1; if(events[k].t<=t) a=k; else b=k;}
    return events[a];
  }
  function paint(ctx,names,e,t,width,height) {
    if (!e) return;
    const k=Math.min(width/1280,height/720);
    ctx.save();ctx.scale(k,k);ctx.translate(21,20);
    ctx.beginPath();ctx.roundRect(0,0,244,110,7);ctx.clip();
    function rect(x,y,w,h,color){ctx.fillStyle=color;ctx.fillRect(x,y,w,h);}
    function label(s,x,y,size,color,max) {
      ctx.fillStyle=color;ctx.font='bold '+size+'px "PingFang TC","Microsoft JhengHei",sans-serif';
      ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(s,x,y,max);
    }
    rect(0,0,244,110,'rgba(13,42,55,.95)');
    label('第 '+e.game+' 局',38,15,15,'white',68);
    label(e.status,109,15,14,['暫估','衝突'].includes(e.status)?'#ffca7b':'#9ff0c3',59);
    label('局',161,15,14,'white',28);label('分',215,15,14,'white',28);
    for(let i=0;i<2;i++){
      const y=28+41*i;
      rect(0,y,6,41,i?'#c1d8e4':'#93dcad');rect(140,y,44,41,'#294959');
      rect(184,y,60,41,e.winner===(i?'op':'me') && t-e.t<1?'#ffcf82':'#f3f6f5');
      label(names[i],73,y+22,22,'white',117);label(i?e.go:e.gm,162,y+22,21,'white',40);
      label(i?e.b:e.a,214,y+22,29,'#112f40',54);
    }
    rect(6,69,238,1,'rgba(133,154,158,.5)');ctx.restore();
  }
  return {inspect,evidence,filters,cuts,boardAt,paint,validTime};
})();
