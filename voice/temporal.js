// A compact temporal convolution over five measured frames. Each candidate
// competes for a consistent velocity in either direction. Empty frames have
// a zero mask and cannot become detections through this model.
const TemporalBall=(()=>{
  const count=12*10*3+12+12*12*3+12+12+1;
  function sample(p,x){
    let sum=0,centre=0,diff=0,noise=0;
    for(let i=0;i<49;i++){
      sum+=x[i];noise+=x[98+i];
      if(Math.abs(i%7-3)<2&&Math.abs(Math.floor(i/7)-3)<2){
        centre+=x[i];diff+=x[i]-x[i+49];
      }
    }
    return [1,p.q/128,x[24]/192,(centre/9-sum/49)/80,diff/720,noise/1470];
  }
  function window5(frames,i,p){
    const t=frames[i][0],out=new Float32Array(50);
    out.set(p.feature,20);
    const paths=[null,null,null,null,null];
    let support=0;
    for(const k of [-1,1,-2,2]){
      const row=frames[i+k];if(!row)continue;
      const dt=30*(row[0]-t);
      if(Math.abs(dt)<.19||Math.abs(dt)>3.3)continue;
      for(const b of row[1]){
        const vx=(b.x-p.x)/dt,vy=(b.y-p.y)/dt-.8*dt;
        if(Math.abs(vx)<5||Math.abs(vx)>135||Math.abs(vy)>45)continue;
        let total=0;
        const near=[];
        for(const j of [-2,-1,1,2]){
          const frame=frames[i+j];if(!frame)continue;
          const h=30*(frame[0]-t);
          if(Math.abs(h)>3.5)continue;
          let score=0,spot;
          for(const q of frame[1]){
            const ex=(q.x-p.x-vx*h)/(5+.16*Math.abs(vx*h));
            const ey=(q.y-p.y-vy*h-.8*h*h)/(6+4*Math.abs(h));
            const f=(.5+.5*q.feature[1])/(1+ex*ex+ey*ey);
            if(f>score){score=f;spot=q;}
          }
          if(score>.23){total+=score;near.push([j,spot,score,h]);}
        }
        if(total>support){
          support=total;paths.fill(null);
          for(const [j,q,score,h] of near)paths[j+2]=[...q.feature,score,Math.abs(q.x-p.x)/(65*Math.abs(h)),(q.y-p.y)/(24*h),Math.abs(h)/2];
        }
      }
    }
    paths.forEach((a,k)=>{if(a)out.set(a,k*10);});
    return out;
  }
  function network(w){
    if(w.length!==count||!w.every(x=>Number.isFinite(x)&&Math.abs(x)<100))throw Error('時序模型格式不符');
    const first=new Float32Array(36),second=new Float32Array(12);
    return x=>{
      let at=0;
      // Kernel order: output channel, input channel, time.
      function conv(input,out,n,steps){
        const bias=at+12*n*3;
        for(let c=0;c<12;c++)for(let t=0;t<steps;t++){
          let y=w[bias+c],k=at+c*n*3;
          for(let j=0;j<n;j++)for(let u=0;u<3;u++)y+=w[k++]*input[n*(t+u)+j];
          out[t*12+c]=Math.max(0,y);
        }
        at=bias+12;
      }
      conv(x,first,10,3);conv(first,second,12,1);
      let z=w[at+12];
      for(let c=0;c<12;c++)z+=w[at+c]*second[c];
      return 1/(1+Math.exp(-z));
    };
  }
  function refine(frames,w,view){
    const infer=network(w),stats={frames:0,tested:0,raised:0,lowered:0};
    for(let i=0;i<frames.length;i++){
      const row=frames[i][1];
      if(row.length)stats.frames++;
      for(const p of row){
        const seq=window5(frames,i,p);
        const prob=infer(seq),links=seq[0]+seq[10]+seq[30]+seq[40];
        stats.tested++;
        p.temporal=Math.round(prob*100);
        // The oblique model was trained on the original score scale.
        // Keep that calibrated scale intact. Reconnect gaps on replay.
        const gain=links>=2&&prob>.85&&p.q<100?Math.min(100-p.q,(prob-.8)*95):0;
        const penalty=view!=='oblique'&&prob<.08&&links<2?12:0;
        const q=Math.round(p.q+(view==='oblique'?0:gain)-penalty);
        if(q>p.q)stats.raised++;
        if(q<p.q)stats.lowered++;
        p.q=q;
      }
      if(i>=2)for(const p of frames[i-2][1])delete p.feature;
    }
    for(const [,row] of frames.slice(-2))for(const p of row)delete p.feature;
    return stats;
  }
  // Inspect measured candidates inside each archived break only after the
  // winner has been estimated. A fitted location is not an observation.
  function attach(points,frames){
    let count=0;
    for(const p of points){
      const ball=p.auto?.ball;
      if(!ball?.paths?.length)continue;
      const links=[];
      for(const path of ball.paths){
        for(let k=1;k<path.length;k++){
          const [t,x,y]=path[k-1],[end,u,v]=path[k],dt=end-t;
          if(dt<.052||dt>.115)continue;
          let lo=0,hi=frames.length;
          while(lo<hi){const j=(lo+hi)>>1;if(frames[j][0]<=t+.008)lo=j+1;else hi=j;}
          for(let j=lo;j<frames.length&&frames[j][0]<end-.008;j++){
            const [at,row]=frames[j],f=(at-t)/dt;
            const px=x+(u-x)*f,py=y+(v-y)*f-.8*(30*dt)**2*f*(1-f);
            let err=9,hit;
            for(const s of row){
              const d=Math.hypot(px-s.x,py-s.y);
              if(s.temporal>=85&&d<err){err=d;hit=s;}
            }
            if(hit)links.push([+at.toFixed(3),hit.x,hit.y]);
          }
        }
      }
      if(links.length){ball.relinked=links;count+=links.length;}
    }
    return count;
  }
  return {count,sample,window5,network,refine,attach};
})();
if(typeof module!=='undefined')module.exports=TemporalBall;
