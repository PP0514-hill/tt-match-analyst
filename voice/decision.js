// Final flight in table coordinates. A single view cannot identify depth
// during free flight. Anchor it ONLY at an observed reversal, then propagate
// a local family of depth velocities. Units are metres, pixels and seconds.
const Decision=(()=>{
  const ball=typeof module!=='undefined'?require('./ball.js'):TableBall;
  const round=v=>+v.toFixed(3),clamp=(v,l,h)=>Math.max(l,Math.min(h,v));
  const length=2.74,width=1.525,radius=.02;
  const finite=p=>p&&[p.x,p.y,p.t].every(Number.isFinite);
  function plane(s,side){
    if(!s||![s.x,s.y].every(Number.isFinite))return null;
    if(side){
      if(!(s.half>=130&&s.half<=360&&s.depth>=24&&s.depth<=150))return null;
      const scale=s.half*2/length;
      return {slant:width,depth:s.depth,scale,coord:(u,d)=>
        .5+u/(2*s.half*(1-clamp(s.taper||0,0,.28)*d))};
    }
    if(!Number.isFinite(s.m))return null;
    // Same oblique calibration as TableBall.landings. The front edge spans
    // the width, while increasing distance from the camera runs along X.
    return {slant:length,depth:40,scale:208/width,coord:(u,d)=>(u+225-195*d)/(225-38*d)};
  }
  function arc(path,s,side=true){
    const k=plane(s,side);
    if(!k||!Array.isArray(path)||path.length<4||!path.every(finite))return null;
    const vertical=Math.sqrt(k.scale**2-(k.depth/k.slant)**2);
    if(!(vertical>60))return null;
    const u=p=>p.x-s.x,v=p=>p.y-s.y-(s.m||0)*u(p);
    for(let j=path.length-2;j>0;j--){
      const l=path[j-1],p=path[j],r=path[j+1];
      const a=p.t-l.t,b=r.t-p.t;
      if(a<.004||b<.004||a+b>.097||v(p)-v(l)<1||v(p)-v(r)<1)continue;
      const down=(v(p)-v(l))/a,up=(v(p)-v(r))/b;
      if(Math.min(down,up)<32||down+up<172||down+up>3200)continue;
      // Bound sub-frame correction by the sampling interval. A contact on
      // the outer rail stays uncertain even with a clean velocity change.
      const blur=Math.min(5,Math.abs(down-up)*Math.min(a,b)*.35);
      const d=(-v(p)-radius*vertical-blur)/k.depth;
      const q=k.coord(u(p),d);
      if(!(d>=0&&d<=1&&q>=0&&q<=1))continue;
      const pos=(q,d)=>side?[q*length,d*width]:[d*length,q*width];
      const [x,y]=pos(q,d);
      const sigma=(3+blur+Math.abs(up-down)*.002)*k.slant/k.depth;
      const edge=Math.min(x,length-x,y,width-y);
      const track=[];
      for(let i=Math.max(0,j-6);i<=Math.min(path.length-1,j+6);i++){
        const point=path[i],dt=point.t-p.t;
        if(Math.abs(dt)>.145)continue;
        if(i<j&&v(point)>v(path[i+1])+2||i>j&&v(point)>v(path[i-1])+2)continue;
        const [xx,yy]=pos(k.coord(u(point),d),d);
        const z=radius+(v(p)-v(point))/vertical;
        const spread=(Math.abs(dt)*2*k.depth/k.slant+3+blur)/vertical;
        track.push([round(point.t),round(xx),round(yy),round(z),round(spread)]);
      }
      if(track.length<4)continue;
      return {t:round(p.t),px:p.x,py:p.y,x:round(x),y:round(y),z:radius,
        view:side?'side':'oblique',uncertainty:round(sigma),edge:edge<sigma+.025,
        half:x<length/2?'left':'right',track};
    }
    return null;
  }
  // A descending path may leave the end of the table before touching
  // down. Check the highest possible table line, including systematic
  // uncertainty in the measured rail. Never count a projection as a hit.
  function clearance(path,s,dir){
    const k=plane(s,true);
    if(!k||path?.length<4||!path.every(finite)||![-1,1].includes(dir))return null;
    const z=path.at(-1),a=path.findLast(p=>z.t-p.t>=.055);
    if(!a||z.t-a.t>.12)return null;
    const span=z.t-a.t,speed=dir*(z.x-a.x)/span;
    const dt=(s.half-dir*(z.x-s.x))/speed;
    if(speed<280||dt< -span||dt>.1||z.y-a.y<2)return null;
    const g=9.81*k.scale;
    const y=z.y+((z.y-a.y)/span+.5*g*span)*dt+.5*g*dt*dt;
    const gap=(s.y-s.depth-y)/k.scale-radius;
    if(!Number.isFinite(gap))return null;
    return {t:round(z.t+dt),minHeight:round(gap),projected:dt>0,clear:gap>.08+Math.abs(dt)*.45};
  }
  function inspect(g,s,e){
    const shot=g?.shots.at(-1);
    if(!shot||!e?.striker)return e;
    const last=arc(shot.path,s),rail=clearance(shot.path,s,shot.dir);
    const board=last&&last.half!==e.striker&&!last.edge;
    const data={...e,...(last?{arc:last}:{}),...(rail?{rail}:{})};
    // Correct an outbound vote only when the last flight itself bounced
    // on the receiving half and the follow-up detector sees no return.
    if(board&&!e.projected&&e.side!==e.striker&&e.x?.[24]===0&&
       e.margin<74&&e.x[21]>0&&e.x[23]===0)
      return {...data,side:e.striker,previous:e.side,adjusted:true,fault:null,margin:58,strong:false};
    if(!last&&rail?.clear&&e.side===e.striker&&!e.fault&&e.x?.[24]===0&&
       e.x[21]===0&&e.x[3]===0&&e.x[4]===0&&e.margin<78&&e.x[20]>0)
      return {...data,side:e.striker==='left'?'right':'left',previous:e.side,adjusted:true,
        projected:true,margin:58,strong:false};
    return data;
  }
  const size=12;
  const prob=(w,x,offset=0)=>1/(1+Math.exp(-x.reduce((v,n,i)=>v+n*w[i+offset],0)));
  function features(t,e,b,shots){
    const seen=shots.filter(p=>p.path.at(-1).t<=t.t_end+.3&&p.path[0].t>=t.t_start-.25);
    const cross=seen.filter(p=>p.path[0].u*p.path.at(-1).u<0);
    const both=new Set(cross.map(p=>p.dir)).size===2;
    const gap=b?Math.abs(b.end-t.t_end):2;
    return [1,b?1:0,b?(b.support-.8)*5:0,+!!e.rescued,+(e.turns===0),
      Math.min(1,e.turns/3),+both,Math.min(.9,t.t_end-t.t_start-.9),
      Math.min(1,gap),+(e.strong||false),((e.margin||50)-70)/25,
      +(e.side===e.base&&!!e.fault)];
  }
  // A return to the server may be joined to the previous exchange.
  // Split only after a confirmed two-way sequence and an isolated
  // one-way tail. Keep the tail visible as a separate review item.
  function splitTail(t,shots,bounds,s,weights,frames){
    if(!weights)return null;
    const b=bounds.find(r=>r.end<t.t_end-1.35&&r.end>t.t_end-3.5&&r.end>t.t_start&&
      r.support>=.8&&r.stop>=.7&&Math.abs(t.t_start-r.start)<1.2);
    if(!b)return null;
    const inside=shots.filter(q=>q.path[0].t>=t.t_start-.08&&q.path.at(-1).t<=t.t_end+.005);
    const earlier=inside.filter(q=>q.path.at(-1).t<=b.end+.32),later=inside.slice(earlier.length);
    if(new Set(earlier.map(p=>p.dir)).size<2||new Set(later.map(p=>p.dir)).size!==1||
       later.length>3||later[0].path[0].t-b.end<.75)return null;
    const shot=earlier.at(-1),path=shot.path,z=path.at(-1);
    if(Math.abs(z.t-b.end)>.34||later[0].path[0].t-z.t<.85)return null;
    const finish=typeof module!=='undefined'?require('./finish.js'):FinalStroke;
    const turns=earlier.reduce((n,q,i)=>n+Number(i>0&&q.dir!==earlier[i-1].dir),0);
    const group={begin:earlier[0].path[0].t,end:z.t,shots:earlier,turns};
    const d=shot.dir,travel=z.u*d;
    const hit=finish.landings(group,s).some(p=>p.t>=path[0].t&&(p.x-s.x)*d>0);
    const net=travel<.14*s.half&&travel>-.5*s.half&&z.v> -s.depth-18;
    const out=!hit&&travel>.64*s.half&&z.y-path.at(-2).y>1&&(z.v>=-.42*s.depth||travel>s.half*1.13);
    const end=finish.infer(group,s,{side:(d>0)!==(net||out)?'left':'right',
      turns,at:z.t,reason:hit?'bounce':net?'net':out?'long':'unknown',retimed:true,separated:true},frames,weights);
    if(!end.x||b.end<=t.t_start)return null;
    return {end,time:{...t,t_end:b.end},tail:{t_start:round(later[0].path[0].t),t_end:t.t_end,
      event:'other',tag:'transfer',assessment:{kind:'transfer'}}};
  }
  function screen(plan,groups,s,ex,model,weights,frames){
    const engine=typeof module!=='undefined'?require('./exchange.js'):Exchange;
    if(!model||!plane(s,true)||!ex||model.length!==2*size)return plan;
    const times=[],ends=[],skipped=plan.skipped.slice();
    const shots=groups.flatMap(g=>g.shots);
    for(const [i,original] of plan.times.entries()){
      const trim=splitTail(original,shots,ex.bounds,s,weights,frames);
      if(trim)skipped.push(trim.tail);
      const t=trim?.time||original,prior=trim?.end||plan.ends[i],b=engine.nearest(ex.bounds,t.t_end);
      const pick=shots.findLast(p=>Math.abs(p.path.at(-1).t-prior.at)<.004)||
        ex.shots.findLast(p=>Math.abs(p.path.at(-1).t-prior.at)<.004);
      const e=pick?inspect({shots:[pick]},s,prior):{...prior};
      const x=features(t,e,b,ex.shots);
      const valid=prob(model,x),trust=prob(model,x,size);
      const drifting=!b&&ex.bounds.some(r=>r.start<t.t_end&&r.end>t.t_start&&
        Math.abs(r.end-t.t_end)<=3.5&&r.support>=.75);
      // An early cut, a missing boundary, or a slow toss alone is
      // insufficient. Keep even rejected proposals in the review queue.
      const single=e.turns===0&&e.rescued&&!x[6];
      const split=!b&&!e.strong&&drifting&&e.turns<=2&&!x[6];
      const uncertain=valid<.68||single||!b;
      e.assessment={valid:Math.round(100*valid),trust:Math.round(100*trust),
        kind:single?'transfer':split?'fragment':uncertain?'unclear':'play'};
      if(valid<.65&&(single||split)&&!e.strong&&!trim){
        skipped.push({...t,event:'other',tag:e.assessment.kind,assessment:e.assessment});
        continue;
      }
      times.push(t);ends.push(e);
    }
    return {times,ends,skipped:skipped.sort((a,b)=>a.t_end-b.t_end)};
  }
  function annotate(result,opts){
    const stats={landings:0,uncertain:0,screened:0,changed:0};
    for(const p of result.points){
      const a=p.auto,e=a?.terminal;
      if(!a)continue;
      if(e?.assessment){
        a.assessment=e.assessment;
        if(e.arc)a.arc=e.arc;
        if(e.adjusted)stats.changed++;
        if(e.assessment.kind!=='play')stats.uncertain++;
      }else if(!opts.profileSide&&opts.ball?.edges?.length){
        const paths=a.ball?.paths,seq=paths?.at(-1);
        if(seq?.length>=4&&Math.abs(seq.at(-1)[0]-p.t_end)<.8){
          const points=seq.map(([t,x,y])=>({t,x,y}));
          const hit=arc(points,ball.court(opts.ball.edges,p.t_end),false);
          if(hit)a.arc=hit;
        }
        const hit=a.exchange;
        if(hit?.conflict&&Math.abs(hit.end-p.t_end)<.32&&hit.strength>=80&&
            Math.abs(hit.start-p.t_start)>1.45&&!e&&!a.gesture){
          a.startOnly=true;
        }
      }
      if(a.arc)stats.landings++;
    }
    for(const r of result.skipped)if(r.assessment)stats.screened++;
    return stats;
  }
  return {splitTail,arc,clearance,inspect,prob,features,size,screen,annotate};
})();
if(typeof module!=='undefined')module.exports=Decision;
