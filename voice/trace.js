// Score-order evidence is relative to the speaker's order, never a name,
// shirt colour, player ID, rally index, or absolute time in a recording.
const ScoreTrace=(()=>{
  function balance(m){
    // Equalise unusually different peak strengths between ends. Preserve
    // timing and relative shape, and do nothing on short recordings.
    if(m.times.length<300)return [0,0];
    const high=side=>{
      const x=m[side].slice().sort();
      return x[Math.floor(x.length*.95)];
    };
    const l=high('left'),r=high('right');
    if(!Number.isFinite(l-r)||Math.abs(l-r)<1.5)return [0,0];
    const d=Math.sign(l-r)*Math.min(.8,(Math.abs(l-r)-1.5)/2);
    const shifts=[-d,d].map(v=>+v.toFixed(3));
    for(const [i,side] of ['left','right'].entries()){
      m[side]=m[side].map(v=>v+shifts[i]);
    }
    return shifts;
  }
  function valid(a,b){return a>=0&&b>=0&&Math.max(a,b)<=10;}
  function ordered(auto,a,b){return auto.order==='me'?[a,b]:[b,a];}
  // If an impossible repeated digit masks a call, compare the two legal
  // paths that rejoin at the next point. The earlier game state is fixed.
  function reconcile(checks,best){
    for(let i=1;i<checks.length;i++){
      const l=checks[i-1],r=checks[i],p=l.p,q=r.p,v=p.review,end=q.review;
      if(l.lock||r.lock||p.auto.revision||q.auto.revision||v.game!==end.game||
         p.winner===q.winner||p.auto.direct||!valid(v.a,v.b))continue;
      const d=p.winner==='me'?-1:1,a=v.a+d,b=v.b-d;
      if(!valid(a,b)||end.a!==Math.max(a,v.a)||end.b!==Math.max(b,v.b))continue;
      if(v.game===best&&(Math.max(v.a,v.b)>=5)!==(Math.max(a,b)>=5))continue;
      const {audio}=l,h=p.auto.heard;
      if(!h||h[0]!==h[1]||h[0]+h[1]===v.a+v.b||!audio.call||!audio.original)continue;
      const [x,y]=ordered(p.auto,v.a,v.b),[u,w]=ordered(p.auto,a,b);
      const gain=s=>audio.level*(s[u]+s[11+w]-s[x]-s[11+y]);
      const clean=gain(audio.call.scores),original=gain(audio.original);
      const motion=[l,r].reduce((sum,z)=>sum+(z.meLeft===(z.p.winner==='me')?-1:1)*z.alternative,0);
      const combined=gain(audio.left.concat(audio.right))+1.5*motion;
      // A second channel must support the new order. When the voice peaks
      // are far apart, require independent stroke/flight corroboration.
      if(!(clean>=4&&(combined>0||(original>0&&Math.abs(audio.cleanAt-audio.at)<.8))))continue;
      for(const [point,peer] of [[p,q],[q,p]]){
        point.auto.revision={reason:'voice',peer:peer.t_end,before:point.winner,
          margin:+clean.toFixed(2),at:audio.cleanAt};
        point.winner=point.winner==='me'?'op':'me';
        point.auto.support=Math.min(.5,point.auto.support);
        point.unsure=true;point.review.kind='estimate';
      }
      v.a=a;v.b=b;
      p.auto.direct=h[0]===u&&h[1]===w;
    }
  }
  // Walk back from a later verified score or game end. Compare exchanges
  // that preserve this endpoint, game boundaries and the service schedule.
  // Changing two winners can affect every intervening cumulative score.
  function rewind(points,locks=[],best=5){
    const anchored=p=>p?.auto?.direct&&p.auto.callLevel>=.72;
    const finish=v=>Math.max(v.a,v.b)>=11&&Math.abs(v.a-v.b)>=2;
    const heard=(p,a,b)=>{
      const h=p.auto.heard,[x,y]=ordered(p.auto,a,b);
      return h?.length===2&&h[0]===x&&h[1]===y;
    };
    let count=0;
    for(let end=points.length-1;end>=2;end--){
      const q=points[end],r=q.review;
      if(!r||!q.auto||!(anchored(q)||finish(r)||locks?.[end]))continue;
      const choices=[];
      for(let i=Math.max(0,end-5);i<end;i++)for(let j=i+1;j<=end;j++){
        const a=points[i],b=points[j];
        if(a.winner===b.winner)continue;
        let gain=0,votes=0,physical=0,ok=true;
        const d=a.winner==='me'?-1:1;
        for(let k=i;k<=end;k++){
          const p=points[k],m=p.auto,v=p.review;
          if(!m||!v||v.game!==r.game||m.gesture||m.terminal||m.revision||m.rewind||
            m.timeEdited||m.event||k<=j&&(locks?.[k]||!p.unsure||['call','confirmed','manual'].includes(v.kind))){ok=false;break;}
          if(k<j){
            const x=v.a+d,y=v.b-d;
            if(x<0||y<0||finish({a:x,b:y})||finish(v)||anchored(p)||
              (best===v.game&&(Math.max(x,y)>=5)!==(Math.max(v.a,v.b)>=5))){ok=false;break;}
            if(m.callLevel>=.64&&heard(p,x,y)){votes++;gain+=m.callLevel*2;}
            if(m.direct)gain-=1;
          }
          if(k===i||k===j){
            const f=m.flight;
            if(f&&Math.abs(f.left)>.55){
              const contrary=((f.left>0)===f.meLeft)!==(p.winner==='me');
              if(contrary)physical++;
              gain+=(contrary?1:-1)*Math.min(1.5,Math.abs(f.left));
            }
            if(m.view?.clear&&m.view.left!==m.view.expectedLeft){ok=false;break;}
            gain-=Math.max(0,(m.support-.65)*3);
          }
        }
        if(ok&&votes&&physical&&(votes>1||physical>1)&&gain>=2.7)choices.push({i,j,gain,d});
      }
      choices.sort((a,b)=>b.gain-a.gain);
      if(!choices.length||choices[1]&&choices[0].gain-choices[1].gain<1.25)continue;
      const {i,j,d,gain}=choices[0];
      for(let k=i;k<=j;k++){
        const p=points[k],v=p.review,m=p.auto;
        m.rewind={from:points[i].t_end,to:q.t_end,before:[v.a,v.b],anchor:[r.a,r.b],margin:+gain.toFixed(2)};
        if(k<j){v.a+=d;v.b-=d;}
        if(k===i||k===j){
          m.revision={reason:'sequence',before:p.winner,peer:points[k===i?j:i].t_end};
          p.winner=p.winner==='me'?'op':'me';
        }
        m.direct=heard(p,v.a,v.b);
        m.support=Math.min(.5,m.support);
        v.kind='estimate';p.unsure=true;
      }
      count++;end=i;
    }
    return count;
  }
  function mark(points,locks){
    // A disagreement at a change of ends can persist even if a later
    // cumulative score agrees. Queue the sequence, without changing it.
    const link=(segment,reason)=>{
      const from=segment[0].t_end,to=segment.at(-1).t_end;
      for(const p of segment)p.auto.trace={from,to,reason};
    };
    for(const [i,p] of points.entries()){
      if(!p.auto||!p.review)continue;
      const group=points.slice(i,i+3);
      const free=xs=>xs.every((x,k)=>x.auto&&!x.auto.revision&&!x.auto.trace&&!locks?.[i+k]&&
        x.review?.game===p.review.game);
      if(group.length===3&&p.review.a+p.review.b===1&&free(group)&&
        group[0].auto.dissent>=2&&group[1].auto.dissent>=2)link(group,'opening');
      const pair=group.slice(0,2);
      if(pair.length===2&&free(pair)&&p.winner!==pair[1].winner&&
         pair.every(x=>x.auto.ball?.label==='out'&&x.auto.dissent)&&!p.auto.direct)link(pair,'out');
    }
  }
  // On unfamiliar courts the audio peaks of other tables can dominate.
  // Form bursts from flights around this table only, and require serve or
  // sustained rally evidence. Timings come from the original video.
  function recover(data,vision,segments){
    const ball=typeof module!=='undefined'?require('./ball.js'):TableBall;
    const bursts=[],duration=vision.length/50;
    for(let t=0;t<duration;t+=3){
      const shots=ball.trace(data,{t_start:t-.5,t_end:t+3});
      for(const {path} of shots){
        const begin=path[0].t,end=path.at(-1).t;
        if(begin<t||begin>=t+3)continue;
        let last=bursts.at(-1);
        if(!last||begin-last.end>1.8){
          last={begin,end,size:0};bursts.push(last);
        }
        last.size++;last.end=Math.max(last.end,end);
      }
    }
    const times=[];
    for(const {begin,end,size} of bursts){
      const k=Math.round(begin*10);
      let serve=-Infinity,activity=-Infinity;
      for(let j=Math.max(0,k-12);j<Math.min(k+16,vision.length/5);j++){
        if(j<k+9)serve=Math.max(serve,vision[j*5+1]);
        activity=Math.max(activity,vision[j*5]);
      }
      if(activity< -1.5||serve< -1.5&&(size<2||serve< -2.5))continue;
      const near=segments.find(s=>s.t_start<=begin+.8&&s.t_end>=begin-.5);
      const t_start=+Math.max(0,Math.min(begin-.35,near?.t_start??begin),begin-2).toFixed(2);
      const t_end=+Math.min(duration,end+1.8,Math.max(end+.15,near?.t_end??end)).toFixed(2);
      const prev=times.at(-1);
      if(prev&&t_start-prev.t_end<1.5)prev.t_end=Math.max(prev.t_end,t_end);
      else if(t_end>t_start)times.push({t_start,t_end});
    }
    return times;
  }
  // Only decorate derived rows. A confirmed score delimits the search;
  // edits can create or resolve conflicts without rewriting frozen evidence.
  function conflicts(rows){
    let start=0;
    for(const [i,r] of rows.entries()){
      delete r.backtrack;
      if(i&&rows[i-1].game!==r.game)start=i;
      if(r.conflict){
        const shift=r.ev.a-r.after_me;
        const target=r.ev.game!==r.game||shift!==r.after_op-r.ev.b?'局次或球數不符':
          shift>0?'我方可能少記 '+shift+' 分':'對手可能少記 '+(-shift)+' 分';
        const span={from:rows[start].t_end,to:r.t_end,target};
        for(let j=start;j<=i;j++)if(rows[j].check)rows[j].backtrack=span;
        start=i+1;
      }else if(!r.check&&['call','confirmed'].includes(r.ev?.kind))start=i+1;
    }
  }
  function quality(points,skipped=0){
    const n=points.length;
    const seen=points.filter(p=>p.auto?.ball?.paths?.length).length;
    const clear=points.filter(p=>p.auto?.view?.clear);
    const agree=clear.filter(p=>p.auto.view.left===p.auto.view.expectedLeft).length;
    const risky=skipped>n||n<8||seen<.55*n||clear.length<.5*n||agree<.75*clear.length;
    return {n,seen,clear:clear.length,agree,risky};
  }
  return {balance,reconcile,rewind,mark,quality,recover,conflicts};
})();
if(typeof module!=='undefined')module.exports=ScoreTrace;
