// Predict whether the striker of the final visible flight won. Mirror the
// court before fitting so camera side, name and service order are not inputs.
const FinalStroke=(()=>{
  const size=25,clip=(x,l=-2,h=2)=>Math.min(h,Math.max(l,x));
  const valid=x=>Array.isArray(x)&&x.length===size&&x.every(v=>Number.isFinite(v)&&Math.abs(v)<=2);
  function follow(frames,z,d,vx,vy,s){
    let lo=0,hi=frames.length;
    while(lo<hi){const k=(lo+hi)>>1;if(frames[k][0]<=z.t+.008)lo=k+1;else hi=k;}
    let direct=0,high=0,reverse=0,low=0,stuck=0;
    const seen=[];
    for(let j=lo;j<frames.length;j++){
      const [t,row]=frames[j],dt=(t-z.t)*30;
      if(dt>14)break;
      const u0=d*(z.x-s.x),y0=z.y+vy*dt+.8*dt*dt;
      const hits=new Set();
      for(const p of row){
        if(p.q<55||p.temporal<10&&p.q<100)continue;
        const u=d*(p.x-s.x),v=(p.y-s.y)/s.depth;
        if(v< -1.95||v>1||Math.abs(u)>1.95*s.half)continue;
        if(Math.abs(u0)<.22*s.half&&Math.abs(u)<.22*s.half&&Math.abs(z.y-p.y)<30)hits.add('stop');
        if(dt<=5&&Math.abs(u-u0-vx*dt)<12+.18*vx*dt){
          if(Math.abs(p.y-y0)<10+dt*3)hits.add('direct');
          if(u>.88*s.half&&v>-.25&&p.y>=z.y+6)hits.add('low');
          if(u>0&&p.y<y0-12&&p.y<z.y-2&&u>u0+12)hits.add('high');
        }
        if(u>-.25*s.half&&u<1.65*s.half&&v<0&&u0>.32*s.half){
          const prior=seen.find(a=>dt-a.dt>.6&&dt-a.dt<2.2&&
            (a.u-u)/(dt-a.dt)>10&&(a.u-u)/(dt-a.dt)<98&&Math.abs(a.y-p.y)<32*(dt-a.dt));
          if(prior)hits.add('return');
          seen.push({dt,u,y:p.y});
        }
      }
      direct+=+hits.has('direct');high+=+hits.has('high');low+=+hits.has('low');
      stuck+=+hits.has('stop');reverse+=+hits.has('return');
    }
    return [direct,high,low,stuck,reverse].map(x=>Math.min(1,x/2));
  }
  function features(g,s,e,frames=[]){
    if(!s||s.half<100||s.depth<12||!g?.shots?.length)return null;
    const {path,dir:d}=g.shots.at(-1);
    if(path.length<3)return null;
    const a=path[0],z=path.at(-1);
    // Keep the velocity baseline close to two 30 Hz frames on native
    // high-rate tracks. Two adjacent samples at 120 Hz are too close.
    const p=z.t-path.at(-3).t<.033?
      path.findLast(q=>z.t-q.t>=.065)||a:path.at(-3);
    const dt=(z.t-p.t)*30;
    if(dt<1||dt>7)return null;
    const vx=Math.abs(z.x-p.x)/dt,vy=(z.y-p.y)/dt+.8*dt;
    const u=d*z.u/s.half,v=z.v/s.depth,h=d*a.u/s.half;
    let bounce=0;
    for(let i=1;i<path.length-1;i++){
      const r=path[i],l=path[i-1],b=path[i+1];
      if(r.u*d>0&&r.u*d<s.half&&r.v>=-s.depth-6&&r.v<7&&b.t-l.t<.092)
        bounce=Math.max(bounce,Math.min(r.y-l.y,r.y-b.y)/5);
    }
    const beyond=u+(2*vx/s.half),fall=v+(2*vy+3.2)/s.depth;
    const post=follow(frames,z,d,vx,vy,s);
    const x=[1,+(e.reason==='net'),+(e.reason==='long'),+(e.reason==='bounce'),
      bounce,u-.8,v+.5,h,vy/15,vx/30-1,(u-h)-1,path.length/12-1,
      +(beyond>1&&fall>-.55&&vy>2),+(u>1&&v<-.55),+(h>0),
      +(u>0&&v<-.65&&vy<3),+(v>-.1&&vy>0),+(u<.16&&u>-.45),
      Math.abs(v+.55),+(u>1.18&&vy>5),...post];
    return x.map(a=>+clip(a).toFixed(4));
  }
  function predict(x,w){
    return 1/(1+Math.exp(-x.reduce((s,v,i)=>s+v*w[i],0)));
  }
  // Penalised logistic regression. Each camera source contributes equal
  // total weight. Adaptation is centred on the shipped coefficients.
  function fit(rows,base=new Float32Array(size),penalty=.004){
    const w=Float64Array.from(base),counts=new Map();
    for(const r of rows)counts.set(r.key,(counts.get(r.key)||0)+1);
    if(!rows.length)return Float32Array.from(w);
    for(let it=0;it<160;it++){
      const grad=Float64Array.from(w,(v,i)=>(base[i]-v)*penalty*(i?1:.3));
      for(const {x,y,key} of rows){
        const err=(y-predict(x,w))/(counts.get(key)*counts.size);
        for(let j=0;j<size;j++)grad[j]+=err*x[j];
      }
      for(let i=0;i<size;i++)w[i]+=grad[i]*.75;
    }
    return Float32Array.from(w);
  }
  const source=fp=>{const k=String(fp).split('|').at(-1);return /^\d{1,16}$/.test(k)?k:null;};
  function clean(rows){
    return Array.isArray(rows)?rows.slice(-600).filter(r=>r&&source(r.key)===r.key&&
      Number.isSafeInteger(r.ms)&&[0,1].includes(r.y)&&valid(r.x)):[];
  }
  function update(rows,fp,p,learn){
    const key=source(fp),ms=Math.round(p.t_end*1000),a=p.auto,e=a?.terminal;
    if(!key||!Number.isSafeInteger(ms))return rows;
    const next=rows.filter(r=>r.key!==key||r.ms!==ms);
    if(learn&&valid(e?.x)&&['left','right'].includes(e.striker)&&typeof a.flight?.meLeft==='boolean'&&
      !a.timeEdited&&['confirmed','call'].includes(p.review?.kind)&&['me','op'].includes(p.winner)){
      const left=a.flight.meLeft===(p.winner==='me');
      next.push({key,ms,x:e.x,y:+(left===(e.striker==='left'))});
    }
    return next.slice(-600);
  }
  function adapt(w,rows,fp){
    const key=source(fp),other=key?clean(rows).filter(r=>r.key!==key):[];
    return {weights:other.length>=6?fit(other,w,.18):w,n:other.length>=6?other.length:0};
  }
  // Confirm a side-view bounce from three consecutive observations.
  // The oblique view's perspective transform does not apply to this table.
  function landings(g,s){
    const hits=[];
    for(const {path} of g.shots)for(let i=1;i<path.length-1;i++){
      const a=path[i-1],p=path[i],b=path[i+1];
      if(Math.abs(p.u)>s.half||p.v< -s.depth-6||p.v>6||b.t-a.t>.09||
         p.y-a.y<=1||b.y-p.y>=-1||2*p.y-a.y-b.y<7)continue;
      if(hits.length&&p.t-hits.at(-1).t<.09)continue;
      hits.push({t:p.t,x:p.x,y:p.y,side:p.u<0?'left':'right',across:+(.5+p.u/(2*s.half)).toFixed(3)});
    }
    return hits;
  }
  function infer(g,s,e,frames,weights){
    const x=features(g,s,e,frames);
    if(!weights||!valid(x))return e;
    const striker=g.shots.at(-1).dir>0?'left':'right',receiver=striker==='left'?'right':'left';
    const prob=predict(x,weights),base=e.side;
    const side=prob>=.5?striker:receiver;
    const support=Math.max(prob,1-prob);
    // A bounce is often followed by a valid return. Require run-out or
    // several rising observations, with no sustained reverse flight.
    const missed=support>=.8&&x[24]<1&&(x[21]===1&&!x[20]||x[3]&&x[5]>.38);
    const fault=side===striker?(missed?'miss':null):
      (x[1]||x[17]&&x[23]>=1?'net':x[2]||x[22]>=1||x[12]&&x[5]>.16?'out':null);
    return {...e,x,striker,side,base,fault,hits:landings(g,s),margin:Math.round(support*100),
      strong:!!fault&&base===side&&(e.strong||support>.84)&&support>.7&&x[24]<1};
  }
  return {size,landings,features,fit,predict,clean,update,adapt,infer};
})();
if(typeof module!=='undefined')module.exports=FinalStroke;
