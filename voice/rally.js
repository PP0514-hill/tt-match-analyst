// Join visual evidence on the camera clock. No reference labels or match
// identifiers are used here. A physical side stays fixed when players swap.
const Rally=(()=>{
  const ball=typeof module!=='undefined'?require('./ball.js'):TableBall;
  const finish=typeof module!=='undefined'?require('./finish.js'):FinalStroke;
  const round=t=>+t.toFixed(3);
  function bursts(data,side=false){
    const groups=[];
    if(!data?.frames?.length||!data.edges?.length)return groups;
    const end=data.frames.at(-1)[0];
    for(let t=0;t<=end;t+=2){
      for(const {path,dir} of ball.trace(data,{t_start:t-.5,t_end:t+2})){
        const a=path[0],z=path.at(-1);
        if(a.t<t||a.t>=t+2||Math.abs(a.x-z.x)<105)continue;
        let g=groups.at(-1);
        if(!g||a.t-g.end>(side?1.12:2.1)){
          g={begin:a.t,end:z.t,shots:[],turns:0};groups.push(g);
        }
        const prev=g.shots.at(-1);
        if(prev&&prev.dir!==dir)g.turns++;
        g.shots.push({path,dir});
        g.end=Math.max(g.end,z.t);
      }
    }
    return groups;
  }
  // A gesture may be delayed by retrieving a ball. Align to the last
  // sustained exchange instead of assuming constant umpire reaction time.
  function align(cues,groups,board=false){
    let prev=0;
    return cues.map(s=>{
      const delay=board?1.65:.7;
      const expected=s.at-delay;
      const options=groups.filter(g=>g.end>prev+.25&&g.begin<s.at&&
        g.end>s.at-(board?6:5.6)&&g.end<s.at+.25);
      const merit=g=>Math.min(3,g.turns)*1.1+Math.min(3,g.shots.length)*.3-Math.abs(g.end-expected)*.6;
      const g=options.sort((a,b)=>merit(b)-merit(a))[0];
      // In a crowded venue the last return is often occluded. Accept a
      // detached late trace only with a preceding crossing in the same rally.
      const crossing=q=>q.shots.some(({path})=>path[0].u*path.at(-1).u<0);
      const delayed=!board&&g&&!g.turns&&crossing(g)&&groups.some(q=>q.end>prev+.25&&
        q!==g&&q.end<g.begin&&g.begin-q.end<3&&crossing(q));
      const usable=g&&(g.turns||delayed||Math.abs(g.end-expected)<1.7);
      // If the camera loses a rally mid-flight, keep the gesture time as
      // the upper bound and allow for the unseen return.
      const uncertainTail=!!g?.turns&&expected-g.end>2;
      const tail=uncertainTail?Math.min(1.6,(expected-g.end)/2):.14;
      const t_end=round(Math.max(prev+.15,usable?Math.min(s.at-.08,g.end+tail):expected));
      const t_start=round(Math.max(0,prev?prev+.05:0,usable?Math.min(g.begin-.45,t_end-1):t_end-5));
      // A slow card change may follow a partial flight with no return.
      // Keep the delayed estimate only with a visible path and a strong
      // change on one card. It remains in the manual queue.
      const delayedCard=board&&!usable&&s.power>=26&&g?.shots.some(({path})=>path.length>=5);
      prev=t_end;
      return {t_start,t_end,group:usable?g:null,signal:{...s,...(delayedCard?{partial:true}:{}),...(board&&(uncertainTail||delayedCard)?{occluded:true}:{}),flights:usable?g.shots.length:0,turns:usable?g.turns:0}};
    });
  }
  // Between games the scorer flips multiple cards back to zero.
  // Require play to have resumed before counting the first flip. Preserve
  // excluded signals in court.signals for the unpaired review queue.
  // Fixed side camera with no scoring device. A short reversal near the
  // same baseline is usually one fragmented flight, not a new rally.
  // Split around gaps, not file timestamps. Repeated regular exchanges
  // before the first competitive rally are candidates for warm-up.
  // A serve often starts with a steep descent on the striker's own
  // half, then continues in the same direction across the net.
  function hasServe(g,surface){
    if(!surface||g.shots.length<2)return false;
    const [a,b]=g.shots,start=a.path[0],bounce=a.path.at(-1);
    return a.dir===b.dir&&a.dir*start.u< -surface.half&&a.dir*bounce.u<0&&
      bounce.y-start.y>.45*surface.depth&&b.dir*b.path.at(-1).u>0;
  }
  function warmups(rallies,surface){
    const marks=new Set();
    for(let i=0;i<rallies.length;i++){
      const g=rallies[i];
      if(hasServe(g,surface))break;
      if(g.turns<2&&g.shots.length<3)continue;
      const span=g.end-g.begin;
      if(g.turns<5||g.turns/Math.max(.1,span)<1.65)break;
      const next=rallies.slice(i+1,i+4).find(x=>x.turns>=2);
      if(!marks.size&&(!next||next.turns<6||next.turns/(next.end-next.begin)<1.6))break;
      marks.add(g);
    }
    return marks;
  }
  function classify(result,opts){
    const counts={};
    for(const r of result.skipped){
      const shots=opts.ball?.edges?.length&&opts.ball.frames?.length?ball.trace(opts.ball,r).filter(s=>s.path[0].t>=r.t_start-.1&&s.path.at(-1).t<=r.t_end+.25):[];
      const crosses=shots.filter(s=>s.path[0].u*s.path.at(-1).u<0).length;
      const close=result.points.some(p=>p.t_start<r.t_end&&p.t_end>r.t_start);
      const tag=r.tag||(r.event==='repeat'?'let':r.event==='missing'?'short':
        close?'overlap':!shots.length&&opts.multi?'background':
        crosses===0&&shots.length<=1&&r.t_end-r.t_start<2.5?'pickup':'unclear');
      counts[tag]=(counts[tag]||0)+1;
      r.tag=tag;r.crosses=crosses;
    }
    return counts;
  }
  const tags={transfer:'疑似送球',fragment:'疑似回合尾段',boundary:'疑似整段漏球',let:'疑似重發',short:'短球待查',warm:'疑似熱身',pickup:'疑似撿球或送球',background:'疑似鄰桌干擾',overlap:'與計分回合重疊',unclear:'證據不足'};
  function standalone(groups,surface,weights=null,frames=[],exchange=null){
    const rallies=[],skipped=[],times=[],ends=[];
    for(const g of groups){
      const tail=rallies.at(-1);
      if(tail&&g.begin-tail.end<1.85&&tail.shots.at(-1).dir!==g.shots[0].dir){
        tail.shots.push(...g.shots);tail.end=g.end;tail.turns+=1+g.turns;
      }else rallies.push({...g,shots:g.shots.slice()});
    }
    const warm=warmups(rallies,surface);
    for(const g of rallies){
      const last=g.shots.at(-1),path=last.path,z=path.at(-1),prev=path.at(-2);
      const dir=last.dir,dist=z.u*dir,extent=surface?.half||245,depth=surface?.depth||76;
      const range={t_start:round(Math.max(0,g.begin-.38)),t_end:round(g.end)};
      if(warm.has(g)){skipped.push({...range,event:'other',tag:'warm'});continue;}
      if(!g.turns){
        skipped.push({...range,event:'missing'});continue;
      }
      // Table contact needs three observed points. A predicted position or
      // a long gap cannot by itself establish a bounce or an out.
      let bounce=false;
      for(let i=1;i+1<path.length;i++){
        const a=path[i-1],p=path[i],b=path[i+1];
        if(p.u*dir<6||p.u*dir>extent+4||p.v< -depth-9||p.v>6||b.t-a.t>.089)continue;
        if(p.y-a.y>1&&b.y-p.y< -1&&2*p.y-a.y-b.y>=7)bounce=true;
      }
      const dy=z.y-prev.y;
      const net=dist<.14*extent&&dist>-.5*extent&&z.v> -depth-18;
      const out=!bounce&&dist>.64*extent&&dy>1&&
        (z.v>=-depth*.42||dist>extent*1.13);
      const from=dir===1?'left':'right',to=dir===1?'right':'left';
      const reason=bounce?'bounce':net?'net':out?'long':'unknown';
      // Two long opposite crossings support a short serve-and-return
      // even without a visible terminal fault. Do not reject by length alone.
      const full=new Set(g.shots.filter(s=>s.path[0].u*s.path.at(-1).u<0&&
        Math.abs(s.path[0].u-s.path.at(-1).u)>1.4*extent).map(s=>s.dir));
      if(g.turns===1&&g.shots.length<=3&&full.size<2&&reason==='unknown'&&g.end-g.begin<2.2){
        skipped.push({...range,event:'missing',tag:'short'});continue;
      }
      const terminal={side:net||out?to:from,reason,at:g.end,turns:g.turns,
        strong:!!surface&&path.length>=5&&g.turns>=2&&(bounce||out&&dist>extent||net&&Math.abs(dist)<32)};
      ends.push(weights?finish.infer(g,surface,terminal,frames,weights):terminal);
      times.push(range);
    }
    const plan={times,ends,skipped};
    if(!exchange||!weights||!surface)return plan;
    const engine=typeof module!=='undefined'?require('./exchange.js'):Exchange;
    return engine.recover(plan,groups,surface,exchange,g=>{
      const last=g.shots.at(-1),d=last.dir,p=last.path,z=p.at(-1);
      const dist=z.u*d,extent=surface.half;
      const bounce=finish.landings(g,surface).some(h=>h.t>=p[0].t&&(h.x-surface.x)*d>0);
      const net=dist<.14*extent&&dist>-.5*extent&&z.v> -surface.depth-18;
      const out=!bounce&&dist>.64*extent&&z.y-p.at(-2).y>1&&
        (z.v>=-surface.depth*.42||dist>extent*1.13);
      const reason=bounce?'bounce':net?'net':out?'long':'unknown';
      const side=(d>0)!==(net||out)?'left':'right';
      return finish.infer(g,surface,{side,reason,at:round(g.end),turns:g.turns,strong:false},frames,weights);
    });
  }
  function played(rows){
    let left=0,right=0,waiting=true;
    return rows.filter(({signal:s,t_end})=>{
      if(s.board&&!s.flights&&!s.partial)return false;
      if(waiting&&!s.turns&&s.flights<2&&!(s.flights&&s.power>=24))return false;
      if(t_end<.5&&!s.flights)return false;
      s.side==='left'?left++:right++;
      waiting=Math.max(left,right)>=11&&Math.abs(left-right)>=2;
      if(waiting)left=right=0;
      return true;
    });
  }
  // Compare both white score cards before and after a flip. Measure the
  // persistence of the new ink pattern, rejecting hands and full resets.
  function flips(rows){
    function average(start,end,k){
      const a=new Float32Array(144);
      for(let i=start;i<end;i++)for(let j=0;j<a.length;j++)a[j]+=rows[i][k][j]/(end-start);
      return a;
    }
    function distance(a,b){
      let sum=0;
      for(let j=0;j<a.length;j++)sum+=(a[j]-b[j])**2;
      return Math.sqrt(sum/a.length);
    }
    const bright=a=>a.reduce((n,x)=>n+(x>115),0)>=58;
    const list=[];
    for(let i=11;i<rows.length-11;i++){
      if(rows[i+11][0]-rows[i-11][0]>3.5)continue;
      const diff=[];
      for(let k=1;k<=2;k++){
        const a=average(i-11,i-7,k),b=average(i-6,i-3,k),c=average(i+3,i+6,k),d=average(i+7,i+11,k);
        const noise=Math.max(distance(a,b),distance(c,d));
        diff.push(bright(d)?distance(a,d)-noise*.7:0);
      }
      const high=Math.max(...diff),low=Math.max(0,Math.min(...diff));
      const power=high-.85*low;
      if(high<15||power<12||high<1.37*low)continue;
      const side=diff[0]>diff[1]?'left':'right';
      const item={at:round(rows[i][0]),side,power:Math.round(power),board:true};
      const last=list.at(-1);
      if(!last||item.at-last.at>3.4)list.push(item);
      else if(item.power>last.power)list[list.length-1]=item;
    }
    return list;
  }
  function reader({x,y,width}){
    const canvas=document.createElement('canvas');
    canvas.width=24;canvas.height=12;
    const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
    const rows=[];let next=0;
    return {
      read(sample){
        if(sample.timestamp+.001<next)return;
        next=sample.timestamp+.085;
        const k=24/width;
        sample.draw(ctx,12-x*k,6-y*k,960*k,540*k);
        const pixels=ctx.getImageData(0,0,24,12).data;
        const left=new Uint8Array(144),right=new Uint8Array(144);
        for(let i=0;i<288;i++)(i%24<12?left:right)[Math.floor(i/24)*12+i%12]=pixels[4*i+1];
        rows.push([sample.timestamp,left,right]);
      },
      finish(){return flips(rows);}
    };
  }
  return {hasServe,warmups,classify,tags,standalone,flips,reader,align,bursts,played};
})();
if(typeof module!=='undefined')module.exports=Rally;
