// White ball detector. All geometry is in a normalized 960 x 540 image.
const TableBall=(()=>{
  const W=960,H=360,top=128;
  const offsets=[-7,7,-W*7,W*7,-5*W-5,-5*W+5,5*W-5,5*W+5];
  // Candidate-centred image patch, background and inter-frame change.
  function patch(prev,now,next,p){
    const x=new Uint8Array(147);
    let j=0;
    for(let dy=-6;dy<=6;dy+=2){
      for(let dx=-6;dx<=6;dx+=2){
        const i=(p.y-top+dy)*W+p.x+dx;
        x[j]=now[i];x[j+49]=(prev[i]+next[i])>>1;
        x[j+98]=Math.abs(prev[i]-next[i]);j++;
      }
    }
    return x;
  }
  function detect(prev,now,next,model,dim){
    const spots=[];
    for(let y=9;y<H-9;y+=2){
      for(let x=40,i=y*W+x;x<W-40;x+=2,i+=2){
        const a=now[i];
        if(a<(dim?86:121)||a-prev[i]<22||a-next[i]<22)continue;
        const c=(a*2+now[i-1]+now[i+1]+now[i-W]+now[i+W])/6;
        const b=(prev[i]+next[i]+prev[i+W]+next[i-W])/4;
        if(c-b<30||c<(dim?82:119))continue;
        let ring=0;
        for(const d of offsets)ring+=now[i+d];
        const diff=c-ring/8;
        if(diff<23)continue;
        const q=.52*diff+.48*(c-b)+.3*(c-150);
        if(q>36)spots.push({x,y:y+top,q:Math.round(q)});
      }
    }
    spots.sort((a,b)=>b.q-a.q);
    const result=[];
    for(const p of spots){
      if(!result.some(b=>Math.abs(p.x-b.x)<11&&Math.abs(p.y-b.y)<9))result.push(p);
      if(result.length>=(model?14:10))break;
    }
    if(model)for(const p of result)model(p,patch(prev,now,next,p));
    return result;
  }
    // Side camera without a visible scoreboard. A wide blue band defines
  // the court. Interpolate both rails to account for perspective.
  function profile(rgb){
    let start=-1,best=null;
    const rows=[];
    for(let y=220;y<455;y+=2){
      let lo=960,hi=0,n=0;
      for(let x=90;x<870;x+=3){
        const k=4*((y-top)*W+x);
        if(rgb[k+2]>70&&rgb[k+2]-rgb[k]>47&&rgb[k+2]-rgb[k+1]>22){
          lo=Math.min(lo,x);hi=x;n++;
        }
      }
      if(n>=90&&hi-lo>310){
        if(start<0)start=rows.length;
        rows.push({y,lo,hi,n});
        const span=rows.length-start;
        if(span>12&&(!best||span>best.span))best={start,span};
      }else start=-1;
    }
    if(!best)return null;
    const band=rows.slice(best.start,best.start+best.span);
    const stable=band.slice(Math.floor(band.length*.35),Math.ceil(band.length*.9));
    const left=median(stable.map(p=>p.lo)),right=median(stable.map(p=>p.hi));
    if(right-left>710||right-left<325||best.span>82)return null;
    const span=rows=>median(rows.map(a=>a.hi-a.lo));
    const topWidth=span(band.slice(2,Math.ceil(band.length*.28)));
    const bottomWidth=span(band.slice(Math.floor(band.length*.72),-1));
    const taper=Math.max(0,Math.min(.28,1-topWidth/bottomWidth));
    return {taper,x:(left+right)/2,y:band.at(-1).y,depth:band.length*2,half:(right-left)*.53};
  }
  function sideTable(samples){
    if(!samples?.length)return null;
    const table={m:0};
    for(const k of ['x','y','depth','half','taper'])table[k]=median(samples.map(p=>p[k]));
    return table;
  }
  function sampler(model,onFrame,offset,monitor,side=false,dim=false,native=false){
    const canvas=document.createElement('canvas');
    canvas.width=W;canvas.height=H;
    const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
    const buffers=Array.from({length:3},()=>new Uint8Array(W*H));
    const frames=[],edges=[],surfaces=[];
    let count=0,time=0,previousMotion=-Infinity;
    return {frames,edges,decoded:()=>count,table:()=>sideTable(surfaces),read(sample){
      if(!native&&sample.timestamp<time+.021&&count)return;
      sample.draw(ctx,offset?.x||0,(offset?.y||0)-top,W,540);
      const rgb=ctx.getImageData(0,0,W,H).data;
      const gray=buffers[count%3];
      for(let i=0;i<gray.length;i++)gray[i]=rgb[i*4+1];
      if(count&&onFrame&&sample.timestamp>=previousMotion+.021)
        onFrame(sample.timestamp,rgb,buffers[(count+2)%3]);
      if(sample.timestamp>=previousMotion+.021)previousMotion=sample.timestamp;
      if(count%30===0){
        if(dim){const table=profile(rgb);if(table)surfaces.push(table);}
        const line=[];
        for(let x=295;x<746;x+=5){
          let found=0;
          for(let y=H-10;y>130;y--){
            const j=4*(y*W+x);
            if(side&&rgb[j+2]>76&&rgb[j+2]-rgb[j]>52&&rgb[j+2]-rgb[j+5*W*4+2]>35){found=y+top;break;}
            if(rgb[j+2]-rgb[j]>28&&gray[y*W+x]>87&&gray[(y+5)*W+x]<78){found=y+top;break;}
          }
          line.push(found);
        }
        edges.push([sample.timestamp,line]);
      }
      if(count>=2){
        const candidates=detect(buffers[(count+1)%3],buffers[(count+2)%3],gray,model,dim);
        frames.push([+time.toFixed(4),monitor?candidates.filter(monitor.keep):candidates]);
      }
      count++;time=sample.timestamp;
    }};
  }
  const abs=Math.abs;
  const median=a=>a.sort((x,y)=>x-y)[a.length>>1];
  // Estimate the two visible blue-to-dark edges separately as the camera moves.
  function court(edges,t){
    let lo=0,hi=edges.length;
    while(lo<hi){
      const mid=(lo+hi)>>1;
      if(edges[mid][0]<t)lo=mid+1;else hi=mid;
    }
    const i=lo&&(!edges[lo]||t-edges[lo-1][0]<edges[lo][0]-t)?lo-1:lo;
    const rows=edges.slice(Math.max(0,i-2),i+3).map(a=>a[1]);
    if(!rows.length)return null;
    const line=rows[0].map((_,j)=>median(rows.map(r=>r[j])));
    let best=null;
    for(let k=35;k<=69;k+=2){
      for(const m of [.03,.065,.1]){
        const values=[];
        for(let j=k-39;j<=k+23;j++){
          if(line[j]>250)values.push(line[j]-(j-k)*5*(j<=k?m:-.18));
        }
        if(values.length<32)continue;
        const y=median(values);
        const score=values.reduce((s,a)=>s+Math.max(0,1-abs(a-y)/6),0);
        if(!best||score>best.score)best={score,y,x:295+k*5,m};
      }
    }
    return best?.score>22?best:null;
  }
  // Recover high-speed flights missed by the dense tracker. Fit a ballistic
  // arc from two observations, gate the next detection by elapsed time and
  // check the velocity on BOTH sides of any gap. Keep observations only.
  function fastTracks(group,occupied=new Set()){
    const proposals=[];
    for(let i=0;i+2<group.length;i++)for(const a of group[i]){
      if(a.q<73||occupied.has(a.t))continue;
      for(let j=i+1;j<Math.min(i+4,group.length);j++)for(const b of group[j]){
        const dt=(b.t-a.t)*30;
        if(dt<.55||dt>3.15||b.q<72||occupied.has(b.t))continue;
        let vx=(b.x-a.x)/dt,vy=(b.y-a.y)/dt+.8*dt;
        if(abs(vx)<30||abs(vx)>133||abs(vy)>35)continue;
        const path=[a,b],dir=Math.sign(vx);
        let last=b,residual=0;
        for(let k=j+1;k<group.length&&k<i+17;k++){
          const row=group[k];
          if(!row.length)continue;
          const h=30*(row[0].t-last.t);
          if(h>3.2||occupied.has(row[0].t))break;
          if(h<.55)continue;
          let err=1,hit;
          for(const p of row){
            if(p.q<68||(p.x-last.x)*dir<20*h)continue;
            const u=(p.x-last.x-vx*h)/(5+.16*abs(vx)*h);
            const v=(p.y-last.y-vy*h-.8*h*h)/(4+3*h);
            const cost=u*u+v*v+.08*Math.max(0,(110-p.q)/40);
            if(cost<err){hit=p;err=cost;}
          }
          if(!hit)continue;
          vx=.32*vx+.68*(hit.x-last.x)/h;
          vy=.28*(vy+1.6*h)+.72*((hit.y-last.y)/h+.8*h);
          path.push(hit);residual+=err;last=hit;
        }
        const span=abs(last.x-a.x),mean=path.reduce((n,p)=>n+p.q,0)/path.length;
        if(path.length<3||span<140||mean<86||!path.some(p=>abs(p.u)<175&&p.v> -117&&p.v< -12))continue;
        if(path.length===3&&(a.u*last.u>=0||mean<100||residual>.55||span<165))continue;
        if((last.t-a.t)*30>path.length*1.75)continue;
        proposals.push({path,dir,fast:true,merit:path.length+span/110-residual});
      }
    }
    return proposals.sort((a,b)=>b.merit-a.merit).filter(({path})=>{
      if(path.some(p=>occupied.has(p.t)))return false;
      for(const p of path)occupied.add(p.t);
      return true;
    });
  }
  function trace(data,r){
    const {frames,edges}=data;
    let table=court(edges,r.t_end);
    if(data.surface)table=data.surface;
    else if(data.side){
      const row=edges.reduce((best,a)=>!best||abs(a[0]-r.t_end)<abs(best[0]-r.t_end)?a:best,null);
      const ys=row?.[1].filter(y=>y>250);
      table=ys?.length>=30?{x:data.center||480,y:median(ys),m:0}:null;
    }
    if(!table)return [];
    const l=r.t_start-.45,h=r.t_end+1.1;
    let a=0,b=frames.length;
    while(a<b){const m=(a+b)>>1;if(frames[m][0]<l)a=m+1;else b=m;}
    const group=[];
    for(;a<frames.length&&frames[a][0]<h;a++){
      const [t,spots]=frames[a],row=[];
      for(const {x,y,q} of spots){
        const u=x-table.x,v=y-table.y-table.m*u;
        if(q<(data.surface?46:57)||u< -423||u>(data.surface?420:325)||v< -181||v>81)continue;
        row.push({t,x,y,q,u,v});
      }
      group.push(row);
    }
    const candidates=[];
    for(let i=0;i<group.length-2;i++){
      for(const f of group[i]){
        for(let j=i+1;j<=i+2;j++)for(const p of group[j]){
          const dt=(p.t-f.t)*30;
          let vx=(p.x-f.x)/dt,vy=(p.y-f.y)/dt;
          if(abs(vx)<8||abs(vx)>86||abs(vy)>36)continue;
          const path=[f,p],dir=Math.sign(vx);
          let merit=0,last=p;
          for(let k=j+1;k<group.length;k++){
            const gap=(group[k][0]?.t-last.t)*30;
            if(gap>2.1)break;
            let best=-Infinity,pick,dx,dy;
            for(const s of group[k]){
              const x=(s.x-last.x)/gap,y=(s.y-last.y)/gap;
              if(x*dir<4||abs(x-vx)>6+.38*abs(vx)||abs(y)>36)continue;
              const bounce=last.v> -52&&last.v<5&&vy>1&&y<0;
              const errY=Math.min(abs(y-vy-1.6*gap),bounce?3+.35*abs(y+.78*vy):100);
              if(errY>7)continue;
              const q=Math.min(1.6,s.q/94)-abs(x-vx)/(9+.3*abs(vx))-errY/10-.14*(gap-1);
              if(q>best){best=q;pick=s;dx=x;dy=y;}
            }
            if(pick&&best>.06){
              path.push(pick);last=pick;merit+=best;
              vx=.27*vx+.73*dx;vy=dy;
            }
          }
          const span=abs(last.u-f.u);
          if(path.length<4||span<65||Math.min(last.u,f.u)>127||Math.max(last.u,f.u)<-185)continue;
          if(merit<.35*path.length-1||Math.max(...path.map(x=>x.v))< -126)continue;
          const density=path.length/(1+(last.t-f.t)*30);
          const quality=path.reduce((s,p)=>s+p.q,0)/path.length;
          if(quality<(data.surface?73:90)||density<.67||path.length<6&&density<.79||span<80&&quality<108)continue;
          if(!path.some(p=>p.v< -22&&p.v>(data.surface?-166:-108)&&abs(p.u)<166))continue;
          const speed=span/((last.t-f.t)*30);
          if(speed<8.5||speed>78)continue;
          candidates.push({path,merit:merit+span/80+path.length*.35,dir});
        }
      }
    }
    const taken=new Set(),tracks=[];
    for(const s of candidates.sort((a,b)=>b.merit-a.merit)){
      if(s.path.filter(p=>taken.has(p.t)).length>1)continue;
      for(const p of s.path)taken.add(p.t);
      tracks.push(s);
    }
    if(data.fast)tracks.push(...fastTracks(group,taken));
    return tracks.sort((a,b)=>a.path[0].t-b.path[0].t);
  }
  function landings(path){
    const events=[];
    for(let i=1;i<path.length-1;i++){
      const p=path[i],a=path[i-1],b=path[i+1];
      if(p.v< -56||p.v>3||p.v<a.v||p.v<b.v)continue;
      const dy=p.v-a.v,up=p.v-b.v;
      if(dy+up<8||dy<1||up<1)continue;
      // Estimate contact from the change of vertical velocity. Allow for
      // the radius and a bounce between frames, then project onto the desk.
      const v=p.v+4+Math.min(6,abs(dy-up)*.4);
      const depth=-v/40;
      const u=p.u+Math.sign(b.x-a.x)*(dy-up)*.45;
      const across=(u+225-195*depth)/(225-38*depth);
      if(!Number.isFinite(across)||depth<0||depth>1||across<0||across>1)continue;
      events.push({t:p.t,x:p.x,y:p.y,side:across<.5?'left':'right',across:+across.toFixed(2)});
    }
    return events;
  }
  function framesAfter(frames,t,duration){
    let i=0,j=frames.length;
    while(i<j){const mid=(i+j)>>1;if(frames[mid][0]<=t)i=mid+1;else j=mid;}
    const result=[];
    for(;i<frames.length&&frames[i][0]<t+duration;i++)result.push(frames[i]);
    return result;
  }
  function inspect(data,r){
    const tracks=trace(data,r);
    const shots=tracks.map(({path,dir,merit,fast})=>{
      const hits=landings(path).filter(h=>!fast||path.every((p,i)=>i===0||abs(p.t-h.t)>.05||p.t-path[i-1].t<.05));
      const a=path[0],b=path.at(-1),c=path.at(-2);
      const span=abs(b.u-a.u);
      const crossed=path.some(p=>abs(p.u)<90&&p.v< -39);
      const incoming=dir>0?'right':'left',outgoing=dir>0?'left':'right';
      const bounces=hits.filter(e=>e.side===incoming);
      const stop=b.u*dir;
      const dy=(b.v-c.v)/(30*(b.t-c.t));
      const vx=(b.u-c.u)/(30*(b.t-c.t));
      const nearNet=abs(b.u)<116&&b.v> -62&&b.v< -10&&abs(b.v+38+.17*b.u)<19;
      let label=null,side=null,weight=0;
      // A track cut short after a bounce may simply mean the racket
      // obscured the return. Require a second bounce or a long run-out.
      if(bounces.length&&crossed){
        if(bounces.length>=2||stop>(dir>0?208:260)&&b.v> -22&&span>215){
          label='miss';side=outgoing;weight=bounces.length>=2?1:0;
        }
      }else if(crossed&&dy>2&&stop>64&&b.v>(dir>0?-37:0)){
        label='out';side=incoming;weight=2;
      }else if(nearNet&&dy>0&&span>76&&a.v< -22){
        label='net';side=incoming;weight=1.85;
      }else if(crossed&&dy>5&&span>128&&stop>110){
        // Project at most two frames to the receiving baseline.
        const dt=((dir>0?-37:-4)-b.v)/dy;
        if(dt>0&&dt<=2.1&&stop+abs(vx)*dt>(dir>0?165:233)){
          label='out';side=incoming;weight=1;
        }
      }
      return {path,hits,side,label,weight,span,merit,dir,fast};
    });
    const last=shots.filter(s=>s.path.at(-1).t>r.t_end-1.1&&s.path[0].t<r.t_end+.4&&s.path.at(-1).v> -110).at(-1);
    if(last){
      const path=last.path,tail=path.at(-1),head=path[0];
      const dt=tail.t-r.t_end;
      // Reject stale flights, including an earlier stroke when the final
      // exchange was occluded. A net contact should arrest forward motion.
      if(dt<-.65||dt>.65||path.length<5||last.fast){
        last.weight=0;last.side=null;last.label=null;
      }else if(last.label==='net'){
        const stopped=framesAfter(data.frames,tail.t,.30).filter(([t,spots])=>
          spots.some(p=>p.q>92&&abs(p.x-tail.x)<35&&abs(p.y-tail.y)<25)).length;
        const netHeight=tail.v+38+.17*tail.u;
        if(stopped<2&&(netHeight< -6||head.u*last.dir> -65)){
          last.weight=0;last.side=null;last.label=null;
        }else last.weight=stopped>=2?2.4:1.1;
      }else if(last.label==='out'){
        // Single-camera depth and the far baseline are uncertain; discount
        // apparent outs when contact may be hidden between frames.
        last.weight=tail.v<(last.dir<0?6:-18) ? .7:2;
      }
    }
    // A lone flight with neither a landing nor a terminal event can be a
    // ball being returned between points. Let a clear announcement override it.
    const lone=shots.length===1&&!last?.label&&!shots[0].hits.length;
    return {shots,last,lone};
  }
  function summary({shots,last},meLeft){
    const winner=last?.side?((last.side==='left')===meLeft?'me':'op'):null;
    return {winner,label:last?.label||null,at:last?.path.at(-1).t??null,
      fast:shots.filter(s=>s.fast).length,used:!!last?.weight,paths:shots.map(s=>s.path.map(p=>[+p.t.toFixed(3),p.x,p.y])),
      landings:shots.flatMap(s=>s.hits)};
  }
  function paint(ctx,ball,time,width,height){
    if(!Array.isArray(ball.paths)||!Array.isArray(ball.landings))return;
    ctx.save();
    ctx.scale(width/960,height/540);
    if(Number.isFinite(ball.dx)&&Number.isFinite(ball.dy))ctx.translate(-ball.dx,-ball.dy);
    ctx.lineCap='round';ctx.lineJoin='round';
    ctx.shadowBlur=3;ctx.shadowColor='#001821';
    const paths=Array.isArray(ball.nativePaths)&&ball.nativePaths.length?ball.nativePaths:ball.paths;
    for(const path of paths){
      if(!Array.isArray(path)||!path.length)continue;
      let prev=null;
      for(const p of path){
        if(!Array.isArray(p)||!p.every(Number.isFinite))continue;
        const age=time-p[0];
        if(age<-.018||age>.46)continue;
        ctx.globalAlpha=Math.max(.2,1-age*1.8);
        if(prev&&p[0]-prev[0]<.112){
          const gap=p[0]-prev[0]>.05;
          ctx.beginPath();ctx.moveTo(prev[1],prev[2]);
          if(gap){
            const frames=(p[0]-prev[0])*30;
            ctx.setLineDash([4,4]);
            ctx.quadraticCurveTo((prev[1]+p[1])/2,(prev[2]+p[2])/2-.4*frames*frames,p[1],p[2]);
          }else ctx.lineTo(p[1],p[2]);
          ctx.strokeStyle=gap?'#ffa746':'#49ffe0';ctx.lineWidth=2.8;ctx.stroke();
          if(gap)ctx.setLineDash([]);
        }
        prev=p;
      }
      if(prev&&time-prev[0]<.06){
        ctx.beginPath();ctx.arc(prev[1],prev[2],8,0,Math.PI*2);
        ctx.strokeStyle='#8cfff4';ctx.lineWidth=2;ctx.stroke();
      }
    }
    ctx.globalAlpha=1;
    if(ball.bridges||ball.forecast){
      ctx.save();ctx.setLineDash([5,5]);ctx.lineWidth=2.6;ctx.strokeStyle='#ffa746';
      const bridges=Array.isArray(ball.bridges)?ball.bridges:[];
      for(const line of [...bridges,ball.forecast]){
        if(!Array.isArray(line)||line.length<2||line.length>8||
           !line.every(p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite)))continue;
        if(time<line[0][0]-.02||time>line.at(-1)[0]+.46)continue;
        ctx.beginPath();ctx.moveTo(line[0][1],line[0][2]);
        for(const [t,x,y] of line.slice(1))if(t<=time+.02)ctx.lineTo(x,y);
        ctx.stroke();
      }
      ctx.restore();
    }
    if(Array.isArray(ball.relinked))for(const dot of ball.relinked){
      if(!Array.isArray(dot)||dot.length!==3||!dot.every(Number.isFinite))continue;
      const [t,x,y]=dot;
      if(time<t-.02||time>t+.32)continue;
      ctx.fillStyle='#60d4ff';ctx.beginPath();ctx.arc(x,y,4,0,Math.PI*2);ctx.fill();
    }
    for(const h of ball.landings){
      if(!h||![h.t,h.x,h.y].every(Number.isFinite)||time<h.t-.03||time>h.t+.6)continue;
      ctx.beginPath();ctx.ellipse(h.x,h.y+4,14,6,0,0,Math.PI*2);
      ctx.lineWidth=3;ctx.strokeStyle='#ffda56';ctx.stroke();
    }
    ctx.restore();
  }
  return {profile,sideTable,fastTracks,paint,sampler,court,trace,inspect,landings,summary};
})();
if(typeof module!=='undefined')module.exports=TableBall;
