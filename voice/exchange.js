// Link measured candidates in native video time. Keep competing directions
// until acceleration and trajectory length distinguish them. No synthetic
// point is treated as a bounce, a stroke, or a measurement.
const Exchange=(()=>{
  const channels=24,width=24,dilations=[1,2,4,8,12];
  const count=dilations.length*(width*width*3+width)+3*(width+1);
  const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
  const round=t=>+t.toFixed(3);
  function link(frames,table){
    const recent=[],proposals=[];
    const {x:cx=485,y:cy=358,half=230,depth=75}=table||{};
    for(const [t,row] of frames){
      while(recent.length&&t-recent[0].t>.105)recent.shift();
      const step=[];
      for(const p of row){
        if((p.q<56&&!(p.q>=40&&p.temporal>=85))||Math.abs(p.x-cx)>half*1.94||
           p.y<cy-210||p.y>cy+54)continue;
        const node={t,x:p.x,y:p.y,q:p.q,u:p.x-cx,v:p.y-cy};
        const merit=clamp(p.q/115,.25,1.4)+.45*(p.temporal||0)/100;
        const ends=[{p:node,score:merit,n:1}];
        for(const prior of recent){
          const h=(t-prior.t)*30;
          if(h<.19)continue;
          for(const choices of prior.nodes){
            const last=choices[0].p,vx=(p.x-last.x)/h,vy=(p.y-last.y)/h;
            if(Math.abs(vx)<5||Math.abs(vx)>165||Math.abs(vy)>55)continue;
            for(const a of choices){
              let cost=.19*Math.max(0,h-1);
              if(a.n>1){
                if(a.vx*vx<=0)continue;
                const ex=(vx-a.vx)/(5/Math.min(1,h)+.28*Math.abs(a.vx));
                let ey=(vy-a.vy-.8*(a.h+h))/(5/Math.min(1,h)+2*h);
                if(last.v>=-depth-10&&last.v<=8&&a.vy>1&&vy< -1)
                  ey=Math.min(Math.abs(ey),Math.abs(vy+.8*a.vy)/9+.22);
                if(ex*ex+ey*ey>3.6)continue;
                cost+=.36*(ex*ex+ey*ey);
              }
              ends.push({p:node,score:a.score+merit-cost,n:a.n+1,prev:a,h,
                vx:a.n===1?vx:.7*vx+.3*a.vx,vy});
            }
          }
        }
        const beam=[ends[0]];
        for(const sign of [-1,1]){
          let best;
          for(const e of ends)if(e.vx*sign>0&&(!best||e.score>best.score))best=e;
          if(!best)continue;
          beam.push(best);
          if(best.n>=3&&best.score>=best.n*.79)proposals.push(best);
        }
        step.push(beam);
      }
      if(step.length)recent.push({t,nodes:step});
    }
    const used=new Set(),shots=[];
    for(const last of proposals.sort((a,b)=>b.score-a.score)){
      if(used.has(last.p.t))continue;
      const path=[];
      for(let a=last;a&&!used.has(a.p.t);a=a.prev)path.push(a.p);
      if(path.length<3)continue;
      path.reverse();
      const a=path[0],z=path.at(-1),span=Math.abs(z.x-a.x);
      if(span<85||z.t-a.t>.86||!path.some(p=>Math.abs(p.u)<.94*half&&p.v< -12&&p.v> -176))continue;
      if(path.length===3&&(span<145||last.score<3.2))continue;
      for(const p of path)used.add(p.t);
      shots.push({path,dir:Math.sign(z.x-a.x),fast:span/(z.t-a.t)>1350});
    }
    return shots.sort((a,b)=>a.path[0].t-b.path[0].t);
  }

  // Ten bins per second. Each side has six movement/occupancy channels
  // and five flight channels. The central scoreboard area is excluded.
  function features(grid,shots,surface){
    const n=grid.length/80,out=new Float32Array(n*channels);
    const {half=230,depth=75}=surface||{};
    for(let i=0;i<n;i++){
      const off=i*channels;
      for(let side=0;side<2;side++){
        const k=off+side*11;
        for(let y=0;y<5;y++){
          for(let j=0;j<3;j++){
            const p=i*80+y*8+(side?7-j:j);
            out[k+j]+=grid[p];
            out[k+3+(y<2?0:1)]+=grid[p];
            out[k+5]+=grid[p+40];
          }
        }
      }
      out[off+22]=surface?1:0;
    }
    for(let c=0;c<22;c++){
      if(c%11>=6)continue;
      let sum=0,sq=0;
      for(let k=c;k<out.length;k+=channels){
        const z=out[k]=Math.sqrt(out[k]);sum+=z;sq+=z*z;
      }
      const avg=sum/n,scale=Math.sqrt(Math.max(0,sq/n-avg*avg))+5;
      for(let k=c;k<out.length;k+=channels)out[k]=clamp((out[k]-avg)/scale,-3,3);
    }
    for(const {path,dir} of shots){
      const a=path[0],z=path.at(-1),speed=Math.abs(z.x-a.x)/(z.t-a.t);
      for(const p of path){
        const k=Math.min(n-1,Math.floor(p.t*10))*channels;
        const j=k+(dir>0?6:17);
        out[j]=1;
        out[j+1]=Math.max(out[j+1],clamp(speed/1100,0,2));
        out[j+2]=clamp(dir*p.u/half,-2,2);
        out[j+3]=clamp(-p.v/depth,-1,3);
        out[j+4]=a.u*z.u<0?1:0;
        out[k+23]=Math.max(out[k+23],Math.min(2,(z.t-a.t)*4));
      }
    }
    return out;
  }
  // Fixed dilated temporal convolutions. Stored as [output, kernel, input].
  function infer(x,w,cache=null){
    if(x.length%channels||w.length!==count||!w.every(v=>Number.isFinite(v)&&Math.abs(v)<100))
      throw Error('回合模型格式不符。');
    const n=x.length/channels;
    let offset=0;
    function conv(d,size,k){
      const y=new Float32Array(n*size),bias=offset+size*channels*k;
      for(let i=0;i<n;i++)for(let j=0;j<size;j++){
        let val=w[bias+j];
        for(let a=0;a<k;a++){
          const t=i+(a-(k>>1))*d;
          if(t<0||t>=n)continue;
          const pos=offset+(j*k+a)*channels;
          for(let c=0;c<channels;c++)val+=x[t*channels+c]*w[pos+c];
        }
        y[i*size+j]=k===1?1/(1+Math.exp(-val)):Math.max(0,val);
      }
      offset=bias+size;
      return y;
    }
    for(const d of dilations)x=conv(d,width,3);
    if(cache)cache.hidden=x;
    return conv(1,3,1);
  }
  // Compete start and end peaks across overlapping windows, including
  // single-stroke faults. Long non-playing gaps cannot join two rallies.
  function intervals(y){
    const n=y.length/3,starts=[],ends=[],spans=[];
    for(let i=0;i<n;i++)for(const c of [1,2]){
      const v=y[3*i+c];
      if(v<.24)continue;
      let best=true;
      for(let j=Math.max(0,i-6);j<=Math.min(n-1,i+6);j++){
        const z=y[3*j+c];
        if(z>v||z===v&&j<i){best=false;break;}
      }
      if(best)(c===1?starts:ends).push(i);
    }
    for(const b of ends){
      for(let i=starts.length-1;i>=0;i--){
        const a=starts[i];
        if(a>=b)continue;
        if(b-a>320)break;
        let live=0,silence=0,maxGap=0;
        for(let k=a;k<=b;k++){
          const p=y[k*3];
          live+=p;
          silence=p<.3?silence+1:0;
          maxGap=Math.max(maxGap,silence);
        }
        if(maxGap>8)break;
        live/=b-a+1;
        const serve=y[a*3+1],stop=y[b*3+2];
        const support=.32*serve+.32*stop+.36*live;
        if(live>=.41&&support>=.51)spans.push({start:a/10,end:b/10,support,serve,stop,live});
      }
    }
    const result=[];
    for(const r of spans.sort((a,b)=>b.support-a.support)){
      if(result.some(p=>p.start<r.end+1.05&&p.end>r.start-1.05))continue;
      result.push(r);
    }
    return result.sort((a,b)=>a.start-b.start);
  }
  function analyse(grid,data,w,decoded,cache=null){
    const {frames,surface}=data;
    const shots=link(frames,surface);
    const x=features(grid,shots,surface);
    const y=infer(x,w,cache);
    const bounds=intervals(y);
    const stats={decoded,centres:frames.length,paths:shots.length,fast:shots.filter(s=>s.fast).length,
      samples:shots.reduce((a,s)=>a+s.path.length,0),windows:bounds.length};
    // The older last-stroke model was trained at 30 Hz. Preserve all
    // native samples above and give that model its expected time base.
    if(frames.length>grid.length/80*4.5){
      const keep=[];
      let next=0;
      for(const row of frames)if(row[0]+.001>=next){
        keep.push(row);next=row[0]+1/30;
      }
      data.frames=keep;
    }
    return {shots,bounds,stats};
  }
  function nearest(bounds,t,tolerance=1.35){
    let best=null;
    for(const r of bounds){
      const d=Math.abs(r.end-t);
      if(d<tolerance){best=r;tolerance=d;}
    }
    return best;
  }
  // Never convert an interval into a point on motion evidence alone.
  // Require a measured flight passing through the active table region.
  function projection(end,surface){
    // Flight velocity and height are normalised by the last-stroke head.
    // Only project a descending, outbound ball for up to 100 ms. Crossing
    // above the far rail is a cue for review, never an observed landing.
    const x=end.x;
    if(!x||end.side!==end.striker||end.fault||x[1]||x[3]||x[4]||x[8]<=0||
       x[9]<=0||x[24]>=1||x[21]>=1||!surface.depth)return end;
    const h=(.2-x[5])*surface.half/(30*(1+x[9]));
    if(h<=0||h>3)return end;
    const height=x[6]-.5+(15*x[8]*h+.8*h*h)/surface.depth;
    if(height>=-1.05)return end;
    return {...end,side:end.striker==='left'?'right':'left',projected:true,
      unadjusted:end.side,margin:63,strong:false};
  }
  function recover(plan,groups,surface,ex,terminal){
    if(!surface||!ex)return plan;
    const entries=plan.times.map((time,i)=>({time:{...time},end:plan.ends[i]}));
    const keep=[],skip=[],consumed=new Set(),matched=new Set();
    for(const [i,{time,end}] of entries.entries()){
      const hit=nearest(ex.bounds,time.t_end);
      let decision=end;
      if(hit&&!matched.has(hit)){
        matched.add(hit);
        time.t_start=round(Math.max(0,hit.start-.08));
        const delta=time.t_end-hit.end;
        const safe=hit.end>(keep.at(-1)?.time.t_end||0)+.1&&
          hit.end<(entries[i+1]?.time.t_end??Infinity)-.1;
        if(safe&&Math.abs(delta)>.42&&hit.stop>.64){
          // Timing evidence alone must not reverse the terminal decision.
          decision={...end,retimed:true,strong:false};
          time.t_end=hit.end;
        }
      }
      keep.push({time,end:decision});
    }
    const occupied=r=>keep.some(({time:t})=>Math.abs(t.t_end-r.end)<2.15||
      t.t_start<r.end-.05&&t.t_end>r.start+.05);
    for(const r of ex.bounds){
      if(occupied(r)||r.support<.63)continue;
      const part=plan.skipped.filter(s=>s.t_end>=r.start-.3&&s.t_start<=r.end+.35);
      if(part.some(s=>s.tag==='warm'))continue;
      const inRange=s=>s.path[0].t>=r.start-.28&&s.path.at(-1).t<=r.end+.32&&
        s.path.at(-1).t>=r.start&&s.path[0].t<r.end+.13;
      const old=groups.flatMap(g=>g.shots.filter(inRange));
      const extra=ex.shots.filter(inRange).filter(s=>!old.some(p=>
        p.path[0].t<=s.path.at(-1).t&&s.path[0].t<=p.path.at(-1).t));
      const shots=old.concat(extra).sort((a,b)=>a.path[0].t-b.path[0].t);
      const range={t_start:round(Math.max(0,r.start-.08)),t_end:r.end};
      const z=shots.at(-1)?.path.at(-1);
      if(!z||r.end-z.t>.65||!shots.some(s=>s.path.length>=4&&
          Math.abs(s.path[0].x-s.path.at(-1).x)>surface.half*.6)||
          (r.support<.72&&shots.length<2)){
        if(!part.length&&r.support>.8)skip.push({...range,tag:'boundary',event:'missing'});
        continue;
      }
      const turns=shots.reduce((n,s,i)=>n+Number(i>0&&s.dir!==shots[i-1].dir),0);
      const end=terminal({begin:shots[0].path[0].t,end:z.t,turns,shots});
      if(!end?.x){if(!part.length)skip.push({...range,tag:'boundary',event:'missing'});continue;}
      keep.push({time:range,end:{...end,rescued:true,strong:false}});
      for(const s of part)if(s.t_end<=r.end+.5&&s.t_start>=r.start-1.1)consumed.add(s);
    }
    for(const s of plan.skipped)if(!consumed.has(s))skip.push(s);
    keep.sort((a,b)=>a.time.t_end-b.time.t_end);
    for(let i=0;i<keep.length;i++){
      const r=keep[i].time;
      r.t_start=Math.max(i?keep[i-1].time.t_end:0,Math.min(r.t_start,round(r.t_end-.05)));
    }
    return {times:keep.map(a=>a.time),ends:keep.map(a=>projection(a.end,surface)),skipped:skip.sort((a,b)=>a.t_end-b.t_end)};
  }
  function annotate(result,ex,stats){
    let rescued=0,aligned=0;
    for(const p of result.points){
      const a=p.auto,b=a?.ball;
      if(!a)continue;
      const r=nearest(ex.bounds,p.t_end);
      if(r){
        const recovered=!!a.terminal?.rescued;
        a.exchange={start:r.start,end:r.end,strength:Math.round(r.support*100),recovered,
          conflict:!!a.terminal?.retimed||Math.abs(r.end-p.t_end)>.8||Math.abs(r.start-p.t_start)>1.45};
        aligned++;
        if(recovered)rescued++;
      }
      if(!b)continue;
      const tracks=ex.shots.filter(s=>s.path[0].t>=p.t_start-.22&&s.path.at(-1).t<=p.t_end+.35);
      if(!tracks.length)continue;
      b.nativePaths=tracks.map(s=>s.path.map(p=>[round(p.t),p.x,p.y]));
      b.nativeFast=tracks.filter(s=>s.fast).length;
    }
    Object.assign(stats,{rescued,aligned});
  }
  // Fine-tune just the two boundary outputs. Store centre and flanking
  // activations, not video, player names, paths, or predicted winners.
  function clean(rows){
    return Array.isArray(rows)?rows.slice(-240).filter(r=>r&&/^\d{1,16}$/.test(r.key)&&
      /^[a-f0-9]{64}$/.test(r.id)&&Number.isSafeInteger(r.ms)&&r.ms>0&&
      Array.isArray(r.v)&&r.v.length===width*6&&r.v.every(x=>Number.isFinite(x)&&x>=0&&x<100)):[];
  }
  function trainTimes(rows,points,{hidden,key,id}){
    const out=rows.filter(r=>r.key!==key);
    let saved=0;
    for(const p of points){
      if(!['confirmed','call'].includes(p.review?.kind)||p.unsure||!Number.isFinite(p.t_start)||
         !Number.isFinite(p.t_end)||p.t_start<.6||p.t_end<=p.t_start||p.t_end*10+7>=hidden.length/width)continue;
      const v=[];
      for(const t of [p.t_start,p.t_end])for(const offset of [0,-6,6]){
        const pos=(Math.round(t*10)+offset)*width;
        for(let c=0;c<width;c++)v.push(+hidden[pos+c].toFixed(4));
      }
      const sample={key,id,ms:Math.round(1000*p.t_end),v};
      if(clean([sample]).length){out.push(sample);saved++;}
    }
    return {rows:out.slice(-240),saved:Math.min(240,saved)};
  }
  function adapt(w,rows,key,id){
    const data=clean(rows).filter(r=>r.key!==key&&r.id===id);
    if(!key||data.length<6)return {w,n:0};
    const next=w.slice(),base=count-3*(width+1);
    const groups=new Map();
    for(const r of data)groups.set(r.key,1+(groups.get(r.key)||0));
    for(let c=1;c<=2;c++){
      const head=base+c*width,bias=count-3+c;
      for(let it=0;it<24;it++){
        const grad=new Float64Array(width+1);
        for(const r of data)for(let k=0;k<3;k++){
          const a=((c-1)*3+k)*width;
          let z=next[bias];
          for(let j=0;j<width;j++)z+=next[head+j]*r.v[a+j];
          const diff=((k?0:1)-1/(1+Math.exp(-z)))/(groups.size*groups.get(r.key)*3);
          for(let j=0;j<width;j++)grad[j]+=diff*r.v[a+j];
          grad[width]+=diff;
        }
        for(let j=0;j<=width;j++){
          const p=j===width?bias:head+j;
          next[p]=w[p]+clamp((next[p]-w[p])*.96+.013*grad[j],-.085,.085);
        }
      }
    }
    return {w:next,n:data.length};
  }
  return {count,link,features,infer,intervals,analyse,recover,annotate,nearest,clean,trainTimes,adapt,projection};
})();
if(typeof module!=='undefined')module.exports=Exchange;
