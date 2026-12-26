// Review priority, not a calibrated probability. No reference labels enter
// the decision or the queue. Keep the winner and its evidence unchanged.
const Confidence=(()=>{
  const rally=typeof module!=='undefined'?require('./rally.js'):Rally;
  const trace=typeof module!=='undefined'?require('./trace.js'):ScoreTrace;
  const modes=[45,75,85,93],defaultLimit=85;
  // A score is a review priority, not odds. Require independent support
  // before relaxing a pose alert, and preserve it in the explanation.
  function agreement(p){
    const a=p.auto,f=a?.flight;
    return !!(a&&f&&Number.isFinite(f.left)&&Math.abs(f.left)>=.85&&
      ((f.left>0)===f.meLeft)===(p.winner==='me')&&a.support>=.96&&a.dissent===0&&
      a.view?.clear&&a.view.left===a.view.expectedLeft&&(!a.ball?.winner||a.ball.winner===p.winner)&&
      !a.gesture&&!a.terminal&&!a.timeEdited&&!a.revision&&!a.trace&&!a.event&&!a.unfamiliar&&!p.backtrack);
  }
  // Start uncertainty affects playback, but by itself should not force
  // a winner check when the ending and independent evidence are steady.
  function boundary(p){
    const a=p.auto;
    return a.exchange?.conflict&&!(a.startOnly&&!p.backtrack&&!a.poseConflict&&
      !a.timeEdited&&a.dissent===0&&a.support>=.94&&
      (agreement(p)||a.direct&&Array.isArray(a.heard)&&a.heard[0]===p.review?.a&&a.heard[1]===p.review?.b));
  }
  function force(p){
    const a=p.auto;
    return !!(a&&(a.poseConflict&&!agreement(p)||a.gesture&&!(a.cardStable||a.corroborated)||
      a.terminal?.projected||a.terminal?.rescued||boundary(p)||a.terminal?.adjusted||
      a.assessment&&a.assessment.kind!=='play'||a.rewind||a.trace||a.unfamiliar||a.timeEdited||a.revision||a.event||a.cluster));
  }
  function sequence(points){
    // Adjacent ambiguous estimates deserve one look even when the
    // separate scores would have cleared the threshold.
    for(const p of points)if(p.auto)delete p.auto.cluster;
    const weak=a=>a&&!a.gesture&&!a.terminal&&a.support<.81&&!a.revision&&!a.trace;
    for(let i=1;i<points.length;i++){
      const p=points[i-1],q=points[i];
      if(p.review?.game===q.review?.game&&weak(p.auto)&&weak(q.auto)&&q.t_end-p.t_end<25)
        p.auto.cluster=q.auto.cluster=true;
    }
    for(const p of points)if(p.auto)p.auto.confidence=rate(p).score;
  }
  function rate(p){
    const a=p.auto;
    if(!a)return null;
    let value=Math.min(100,Math.max(0,Number.isFinite(a.support)?100*a.support:0));
    const why=[];
    if(a.rewind)return {score:35,why:['後續比分支持修正，請核對整段']};
    if(a.terminal?.adjusted)return {score:30,why:['末拍空間推估與初判不同']};
    if(boundary(p))return {score:33,why:['不同訊號的回合起訖不一致']};
    if(a.terminal?.projected)return {score:31,why:['推算可能越過端線，請看原片確認']};
    if(a.terminal?.rescued)return {score:32,why:['逐幀球路與回合模型補回，請確認是否得分']};
    if(a.terminal){
      const e=a.terminal,side=(p.winner==='me')===(a.flight?.meLeft??a.meLeft)?'left':'right';
      const supported=e.strong&&e.side===side&&!a.timeEdited&&!a.poseConflict&&!a.trace&&!a.unfamiliar;
      const q=a.assessment;
      if(q&&e.x&&Number.isInteger(q.trust)){
        const clean=e.side===side&&!a.timeEdited&&!a.poseConflict&&!a.trace&&!a.unfamiliar&&
          !a.revision&&!a.event&&!p.backtrack&&q.kind==='play'&&!e.retimed;
        const ok=clean&&(supported&&q.trust>=70||q.trust>=85&&q.valid>=90&&e.turns>=2);
        const cue=q.kind!=='play'?'回合完整性存疑':!clean?'證據有分歧':ok?'回合與末拍證據吻合':'得分方向待核對';
        // Map reliability to the existing priority scale. Never display
        // fitted scores as verified accuracy, or bypass a manual flag.
        return {score:ok?Math.min(82,q.trust-8):Math.min(42,Math.round(q.trust*.48)),why:[cue]};
      }
      if(e.x){
        const hint=({miss:'末段未見有效回擊',out:'末拍疑似出界',net:'末拍疑似掛網'})[e.fault];
        return {score:supported?68:Math.min(36,Math.round(value)),
          why:[hint||'末拍落點不明',e.side!==side?'模型與累計比分衝突':e.side!==e.base?'跨場模型與初判不同':supported?'兩項球路證據吻合':'請慢看末拍']};
      }
      const reason=({net:'球路止於網前',long:'疑似越過端線',bounce:'對側有反彈',unknown:'末拍後未見明確落點'})[e.reason];
      return {score:supported?68:Math.min(36,Math.round(value)),why:[reason||'側拍球路',supported?'有連續來回與末拍支持':'無分牌，請核對末拍']};
    }
    if(a.cluster)return {score:Math.min(39,Math.round(value)),why:['連續兩球證據較弱，請一起核對']};
    if(a.poseConflict&&agreement(p))return {score:72,why:['動作有分歧，球路、輪發與多次判讀一致']};
    if(a.poseConflict)return {score:Math.min(40,value),why:['關節動作與揮拍方向不一致']};
    if(a.cardStable&&a.gesture?.board&&!a.timeEdited&&!a.unfamiliar&&!p.backtrack)
      return {score:Math.min(94,70+Math.round(a.gesture.power/3)),why:['牌面變化穩定，時間與來回球路吻合']};
    const reduce=(n,message)=>{value-=n;why.push(message);};
    if(value<80)why.push('兩種得分順序支持度接近');
    if(Number.isFinite(a.dissent)&&a.dissent>0)reduce(8*Math.min(3,a.dissent),'改變判讀方式後結果不一致');
    if(a.revision)reduce(8,'已調整相鄰得分順序');
    if(p.backtrack)why.push('後續比分衝突');
    if(a.trace)reduce(10,a.trace.reason==='opening'?'換邊後的開局判分不穩':'連續出界，判讀結果有分歧');
    if(a.gesture?.board){
      if(a.gesture.occluded)reduce(12,'翻分前末段球路中斷，結束時間為推估');
      if(!a.gesture.turns)reduce(16,'翻分前未看清來回球路');
      if(a.gesture.power<26)reduce(14,'牌面變化較小');
    }else if(a.gesture)reduce(12,a.corroborated?'手勢與末拍方向相符':'裁判手勢需回看確認');
    if(a.unfamiliar)reduce(20,'球路或輪發證據不足，建議逐球核對');
    if(a.timeEdited)reduce(25,'已更動回合時間');
    if(a.event)reduce(18,'疑似重發或補入回合');
    if(a.view?.clear&&a.view.left!==a.view.expectedLeft)reduce(14,'發球位置與輪發不符');
    if(a.ball?.winner&&a.ball.winner!==p.winner)reduce(14,'球路與得分方不符');
    const f=a.flight;
    if(!f||!Number.isFinite(f.left))reduce(12,'缺少末拍軌跡');
    else{
      if(Math.abs(f.left)<.4)reduce(8,'末拍沒有明顯傾向');
      else if(((f.left>0)===f.meLeft)!==(p.winner==='me'))reduce(9,'末拍模型與試判不符');
      if(Math.abs(f.x?.[1])>1.2)reduce(7,'球路末端與回合結束相隔較久');
    }
    if(!Array.isArray(a.heard))reduce(3,'沒有清楚報分');
    else if(!a.direct){
      const total=(p.review?.a??0)+(p.review?.b??0);
      const difference=Math.abs(a.heard[0]+a.heard[1]-total);
      reduce(difference>2?8:4,'報分候選與累計比分不同');
    }
    return {score:Math.max(0,Math.round(value)),why};
  }
  function annotate(points,alternates=[]){
    for(const [i,p] of points.entries()){
      if(!p.auto)continue;
      p.auto.dissent=alternates.filter(list=>list[i]?.winner!==p.winner).length;
      p.auto.confidence=rate(p).score;
    }
  }
  // Hold timing fixed for comparison. Reuse the digit networks across passes.
  function evaluate(decode,raw,options){
    const memo=fn=>{
      if(!fn)return fn;
      const seen=new Map();
      return t=>{if(!seen.has(t))seen.set(t,fn(t));return seen.get(t);};
    };
    const opts={...options,zh:memo(options.zh)};
    if(opts.clear)opts.clear={...opts.clear,call:memo(opts.clear.call)};
    const board=!!opts.card,side=!!opts.profileSide;
    const visualOnly=board||side||opts.silent;
    const groups=(opts.judgeSide||visualOnly)?rally.bursts(opts.ball,board||side):[];
    let result=visualOnly&&!opts.times?{points:[],skipped:[]}:decode(raw,opts);
    if(side&&!opts.times&&!opts.locks){
      const initial=rally.standalone(groups,opts.ball.surface,opts.finishWeights,opts.ball.frames,opts.exchange);
      const plan=opts.decision?(typeof module!=='undefined'?require('./decision.js'):Decision)
        .screen(initial,groups,opts.ball.surface,opts.exchange,opts.decision,opts.finishWeights,opts.ball.frames):initial;
      opts.ends=plan.ends;
      if(plan.times.length)result=decode(raw,{...opts,times:plan.times});
      result.skipped=plan.skipped;
      result.candidates=plan.times.length+plan.skipped.length;
    }else if(visualOnly&&!opts.times&&!opts.locks){
      const times=groups.filter(g=>g.turns||g.shots.length>=3).map(g=>({
        t_start:+Math.max(0,g.begin-.4).toFixed(3),t_end:+g.end.toFixed(3)
      }));
      if(board)result.skipped=times.map(r=>({...r,event:'missing'}));
      else if(times.length)result=decode(raw,{...opts,times});
    }
    // An off-axis view may have audio or an umpire, so a new visual
    // interval only prompts review. Do not rewrite a score or a manual lock.
    if(opts.exchange&&!visualOnly&&!opts.times&&!opts.locks){
      const seen=[...result.points,...result.skipped];
      for(const b of opts.exchange.bounds){
        if(b.support<.82||seen.some(p=>Math.abs(p.t_end-b.end)<=2||
          p.t_start<b.end&&p.t_end>b.start))continue;
        const paths=opts.exchange.shots.filter(s=>s.path[0].t>=b.start-.3&&s.path.at(-1).t<=b.end+.45);
        if(paths.length<2||new Set(paths.map(s=>s.dir)).size<2)continue;
        result.skipped.push({t_start:b.start,t_end:b.end,event:'missing',tag:'boundary'});
      }
      result.skipped.sort((a,b)=>a.t_end-b.t_end);
      result.candidates=result.points.length+result.skipped.length;
    }
    const variants=[];
    let rescue=false;
    if(!visualOnly&&opts.swing&&opts.trace&&!opts.times&&!opts.locks&&opts.ball&&opts.vision&&
       result.skipped.length>result.points.length){
      const spans=[...result.points,...result.skipped].sort((a,b)=>a.t_start-b.t_start);
      const times=trace.recover(opts.ball,opts.vision,spans);
      if(times.length>result.points.length&&times.length<=300){
        // A fallback is a review draft. Do not infer that omitted candidates
        // are lets, and retain them for inspection. Never drop manual locks.
        let trial;
        try{trial=decode(raw,{...opts,times});}
        catch(error){
          if(!error.message.includes('比分與回合順序不符'))throw error;
        }
        if(trial){
          trial.skipped=spans.filter(s=>!times.some(t=>s.t_end>=t.t_start-.5&&s.t_start<=t.t_end+.5))
            .map(({t_start,t_end,event})=>({t_start,t_end,event:event||'other'}));
          trial.candidates=trial.skipped.length+times.length;
          result=trial;rescue=true;
        }
      }
    }
    const poses=opts.court?.signals?.filter(s=>s.at>1);
    if(opts.judgeSide&&poses?.length){
      const base=result.points.map(({t_start,t_end})=>({t_start,t_end}));
      // Only switch timing sources for a weak scene with recurring gestures.
      // Retain every segment not matched to a cue in the review queue.
      const replace=!opts.times&&!opts.locks&&poses.length<=300&&
        (board||poses.length>=4&&poses.length>=base.length*.65&&
         (rescue||result.skipped.length>base.length*.5||trace.quality(result.points,result.skipped.length).risky));
      const rawAligned=rally.align(poses,groups,board);
      const aligned=board&&replace?rally.played(rawAligned):rawAligned;
      const times=replace?aligned.map(({t_start,t_end})=>({t_start,t_end})):base;
      const signals=times.map(()=>null);
      for(const a of aligned){
        let j=-1,d=2.1;
        times.forEach((r,i)=>{
          const delta=Math.abs(a.t_end-r.t_end);
          if(delta<d&&!signals[i]){j=i;d=delta;}
        });
        if(j>=0)signals[j]=a.signal;
      }
      if(signals.some(Boolean)){
        const trial=decode(raw,{...opts,times,signals});
        trial.skipped=replace?[...base,...result.skipped].filter(r=>!aligned.some(t=>
          Math.abs(t.t_end-r.t_end)<=2||t.group&&r.t_end>=t.group.begin&&r.t_end<=t.group.end))
          .sort((a,b)=>a.t_end-b.t_end):result.skipped;
        if(replace&&!board){
          // Surface sustained exchanges lost by BOTH audio and gesture detection.
          for(const g of groups){
            if(g.turns<2||g.shots.length<3||g.end-g.begin<1||
                aligned.some(t=>t.group===g||Math.abs(t.t_end-g.end)<3)||
                trial.skipped.some(r=>r.t_end>=g.begin-1&&r.t_start<=g.end+1))continue;
            trial.skipped.push({t_start:g.begin,t_end:g.end,event:'missing'});
          }
          trial.skipped.sort((a,b)=>a.t_end-b.t_end);
        }
        trial.candidates=trial.skipped.length+times.length;
        result=trial;
        if(replace)opts.gestureTiming=true;
      }
    }
    if(opts.swing&&result.points.length){
      const times=result.points.map(({t_start,t_end})=>({t_start,t_end}));
      const common={...opts,times,swing:null};
      // Remove denoised calls, flight votes, or learned motion weights in turn.
      for(const variant of [{clear:null},{weights:null,racket:null},{ai:false,impact:null}]){
        variants.push(decode(raw,{...common,...variant}).points);
      }
    }
    const rewound=opts.trace&&!opts.silent&&!opts.judgeSide?
      trace.rewind(result.points,opts.locks,opts.best_of):0;
    annotate(result.points,variants);
    if(opts.swing&&opts.trace){
      trace.mark(result.points,opts.locks);
      result.quality=trace.quality(result.points,result.skipped.length);
      result.quality.rewound=rewound;
      result.quality.exclusions=rally.classify(result,opts);
      if(opts.silent&&!board)result.quality.risky=true;
      if(opts.judgeSide)Object.assign(result.quality,{risky:!board||result.points.length<5||
        result.skipped.length>result.points.length*.35||result.points.filter(p=>p.auto.gesture?.flights).length<.7*result.points.length,gestureTiming:!!opts.gestureTiming,gestures:result.points.filter(p=>p.auto.gesture).length});
      if(side){
        const stable=!!opts.ball.surface&&result.points.length>=5&&result.skipped.length<=result.points.length*.6;
        Object.assign(result.quality,{risky:!stable,side:true});
      }
      if(!opts.gestureTiming&&(rescue||opts.recovered))Object.assign(result.quality,{risky:true,recovered:true});
      if(opts.court){
        const used=new Set(result.points.map(p=>p.auto.gesture?.at));
        result.quality.unpaired=(opts.court.signals||[]).filter(s=>!used.has(s.at)).length;
      }
      for(const p of result.points){
        if(opts.offset&&p.auto.ball)Object.assign(p.auto.ball,{dx:opts.offset.x,dy:opts.offset.y});
        if(result.quality.risky)p.auto.unfamiliar=true;
        if(board&&p.auto.gesture?.board){
          const s=p.auto.gesture;
          // The oblique-camera flight classifier is out of domain in this
          // view. Use card stability and the independent exchange timing.
          const corroborated=!s.occluded&&s.at-p.t_end<4.5&&
            (s.power>=21&&s.turns>=1||s.power>=27&&s.flights>=2&&s.at-p.t_end<3.5);
          p.auto.cardStable=corroborated&&!result.quality.risky&&p.auto.support>.9&&!p.auto.trace;
        }else if(p.auto.gesture){
          const {gesture:g,flight:f,ball:b}=p.auto;
          const agree=f&&Math.abs(f.left)>=.7&&((f.left>0)===f.meLeft)===(p.winner==='me');
          // A paired cue alone does not establish the point. Only defer
          // inspection when timing, direction and terminal stroke agree.
          if(g.turns&&g.at-p.t_end>.12&&g.at-p.t_end<2.5&&agree&&
             (!b?.winner||b.winner===p.winner)&&!p.auto.trace&&p.auto.support>.9){
            p.auto.corroborated=true;
            delete p.auto.unfamiliar;
          }
        }
        p.auto.confidence=rate(p).score;
      }
      if(opts.judgeSide&&result.points.some(p=>p.auto.corroborated))
        result.quality.partialSupport=true;
    }
    sequence(result.points);
    return result;
  }
  function selected(r,limit=defaultLimit){
    if(r.conflict)return true;
    if(!r.check)return false;
    if(!r.auto||r.backtrack)return true;
    const score=rate(r).score;
    return score<limit||force(r);
  }
  function queue(rows,limit){
    return rows.filter(r=>selected(r,limit)).sort((a,b)=>
      Number(!!b.conflict)-Number(!!a.conflict)||(rate(a)?.score??0)-(rate(b)?.score??0)||a.i-b.i);
  }
  return {force,sequence,evaluate,annotate,rate,selected,queue,modes,defaultLimit};
})();
if(typeof module!=='undefined')module.exports=Confidence;
