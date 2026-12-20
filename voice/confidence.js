// Review priority, not a calibrated probability. No reference labels enter
// the decision or the queue. Keep the winner and its evidence unchanged.
const Confidence=(()=>{
  const trace=typeof module!=='undefined'?require('./trace.js'):ScoreTrace;
  const modes=[45,75,85,93],defaultLimit=85;
  function rate(p){
    const a=p.auto;
    if(!a)return null;
    let value=Math.min(100,Math.max(0,Number.isFinite(a.support)?100*a.support:0));
    const why=[];
    const reduce=(n,message)=>{value-=n;why.push(message);};
    if(value<80)why.push('兩種得分順序支持度接近');
    if(Number.isFinite(a.dissent)&&a.dissent>0)reduce(8*Math.min(3,a.dissent),'改變判讀方式後結果不一致');
    if(a.revision)reduce(8,'已調整相鄰得分順序');
    if(p.backtrack)why.push('後續比分衝突');
    if(a.trace)reduce(10,a.trace.reason==='opening'?'換邊後的開局判分不穩':'連續出界，判讀結果有分歧');
    if(a.gesture)reduce(12,'裁判手勢需回看確認');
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
    let result=decode(raw,opts);
    const variants=[];
    let rescue=false;
    if(opts.swing&&opts.trace&&!opts.times&&!opts.locks&&opts.ball&&opts.vision&&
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
      const replace=!opts.times&&!opts.locks&&poses.length>=4&&poses.length<=300&&
        poses.length>=base.length*.65&&(rescue||result.skipped.length>base.length*.5||trace.quality(result.points,result.skipped.length).risky);
      const times=replace?poses.map(s=>({t_end:+(s.at-.7).toFixed(3)})):base;
      const signals=times.map(()=>null);
      for(const s of poses){
        let j=-1,d=2.1;
        times.forEach((r,i)=>{
          const delta=Math.abs(s.at-.7-r.t_end);
          if(delta<d&&!signals[i]){j=i;d=delta;}
        });
        if(j>=0)signals[j]=s;
      }
      if(signals.some(Boolean)){
        const trial=decode(raw,{...opts,times,signals});
        trial.skipped=replace?[...base,...result.skipped].filter(r=>!times.some(t=>Math.abs(t.t_end-r.t_end)<=2))
          .sort((a,b)=>a.t_end-b.t_end):result.skipped;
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
    annotate(result.points,variants);
    if(opts.swing&&opts.trace){
      trace.mark(result.points,opts.locks);
      result.quality=trace.quality(result.points,result.skipped.length);
      if(opts.judgeSide)Object.assign(result.quality,{risky:true,gestureTiming:!!opts.gestureTiming,gestures:result.points.filter(p=>p.auto.gesture).length});
      if(!opts.gestureTiming&&(rescue||opts.recovered))Object.assign(result.quality,{risky:true,recovered:true});
      for(const p of result.points){
        if(opts.offset&&p.auto.ball)Object.assign(p.auto.ball,{dx:opts.offset.x,dy:opts.offset.y});
        if(result.quality.risky)p.auto.unfamiliar=true;
        p.auto.confidence=rate(p).score;
      }
    }
    return result;
  }
  function selected(r,limit=defaultLimit){
    if(r.conflict)return true;
    if(!r.check)return false;
    if(!r.auto||r.backtrack)return true;
    const score=rate(r).score;
    return score<limit||!!r.auto.gesture||!!r.auto.trace||!!r.auto.unfamiliar||!!r.auto.timeEdited||!!r.auto.revision||!!r.auto.event;
  }
  function queue(rows,limit){
    return rows.filter(r=>selected(r,limit)).sort((a,b)=>
      Number(!!b.conflict)-Number(!!a.conflict)||(rate(a)?.score??0)-(rate(b)?.score??0)||a.i-b.i);
  }
  return {evaluate,annotate,rate,selected,queue,modes,defaultLimit};
})();
if(typeof module!=='undefined')module.exports=Confidence;
