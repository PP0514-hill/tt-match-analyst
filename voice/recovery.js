// Predict in 960 x 540 camera coordinates. Estimated positions never feed
// the bounce detector, or become observations for later extrapolations.
const Recovery=(()=>{
  const swing=typeof module!=='undefined'?require('./swing.js'):Swing;
  const abs=Math.abs,clip=(v,n=2)=>Math.max(-n,Math.min(n,v));
  const point=(t,x,y)=>[+t.toFixed(3),Math.round(x),Math.round(y)];
  function extend(path,frames){
    const tail=path.at(-1),a=path.at(-2),b=path.at(-3);
    const dt=(tail.t-a.t)*30,prior=(a.t-b.t)*30;
    const vx=(tail.x-a.x)/dt,vy=(tail.y-a.y)/dt+.85*dt;
    const ax=(a.x-b.x)/prior;
    const pathOut=[],links=[];
    // Fill brief internal camera gaps between observed points. Never
    // bridge a direction reversal or a change of stroke.
    for(let i=1;i<path.length;i++){
      const p=path[i-1],q=path[i],gap=(q.t-p.t)*30;
      if(gap>1.5&&gap<4.5){
        const mid=point((p.t+q.t)/2,(p.x+q.x)/2,(p.y+q.y)/2-.21*gap*gap);
        links.push([point(p.t,p.x,p.y),mid,point(q.t,q.x,q.y)]);
      }
    }
    let lo=0,hi=frames.length;
    while(lo<hi){const m=(lo+hi)>>1;if(frames[m][0]<=tail.t)lo=m+1;else hi=m;}
    const dx=.72*vx+.28*ax;
    let recovered=null;
    if(dt>0&&prior>0&&abs(vx-ax)<10+abs(vx)*.45&&abs(vy)<33){
      for(let i=lo;i<frames.length;i++){
        const [t,spots]=frames[i],step=(t-tail.t)*30;
        if(step>5.1)break;
        const x=tail.x+dx*step,y=tail.y+vy*step+.85*step*step;
        if(x<25||x>935||y>464||y<144)break;
        let best=1;
        for(const p of spots){
          if(p.q<85||(p.x-tail.x)*dx<=0)continue;
          const err=((x-p.x)/(6+step*4))**2+((y-p.y)/(5+step*3))**2;
          if(err<best){best=err;recovered=point(t,p.x,p.y);}
        }
        if(recovered)break;
        pathOut.push(point(t,x,y));
      }
    }
    if(pathOut.length&&recovered)links.push([point(tail.t,tail.x,tail.y),...pathOut,recovered]);
    const forecast=recovered||!pathOut.length?[]:[point(tail.t,tail.x,tail.y),...pathOut];
    return {links,forecast,recovered,vx,vy};
  }
  function inspect(track,end,m,frames){
    const last=track.last;
    const recent=['left','right'].map(side=>swing.peak(m,side,end-1,end+.2));
    const strongest=recent[0].strength>recent[1].strength?recent[0]:recent[1];
    const action=strongest.strength>-.6?strongest:null;
    if(!last)return {action};
    const {dir:d,path,hits}=last,head=path[0],tail=path.at(-1);
    const {links,forecast,recovered,vx,vy}=extend(path,frames);
    const t=tail.t,stop=tail.u*d,far=stop>74,depth=tail.v+38+.17*tail.u;
    const side=d>0?'left':'right',other=d>0?'right':'left';
    const own=swing.peak(m,side,head.t-.23,head.t+.08);
    const reply=swing.peak(m,other,t-.10,t+.33);
    const after=swing.peak(m,side,t+.05,t+.48);
    const lag=end-t,reached=!!recovered,landed=hits.some(h=>h.side===other);
    const speed=abs(vx);
    const near=abs(tail.u)<115&&depth> -16&&vy>0;
    const expected=forecast.at(-1)||recovered;
    const advance=expected?(expected[1]-tail.x)*d:0;
    const forward=expected?expected[2]-tail.y:0;
    const pre=own.strength,post=reply.strength;
    const x=[1,pre/3,post/3,after.strength/3,pre>-.6,post>-.6,pre>post,post>0&&far,post>0&&near,
      lag,lag>.4,lag<0,stop/200,tail.v/50,depth/30,speed/30,vy/12,speed>24,landed,hits.length>0,near,
      near&&speed<18,near&&far,near&&lag>.2,near&&post>-.6,near&&reached,far&&landed,far&&!landed&&vy>0,
      reached,links.length>0,reached&&forward>5,advance/100,forward/50,lag>.4&&post>-.6,
      last.span/250,head.u*d/200,head.v/60,tail.v>0,far&&pre< -1,far&&post< -1,
      d,d*speed/30,d*lag,d*stop/200,d*tail.v/50,d*vy/12];
    return {action,own,reply,links,forecast,recovered,x:x.map(v=>+clip(Number(v)*d).toFixed(3))};
  }
  // Compare the two legal orders in a split pair. Speakers report the score
  // after the point, so only the first call distinguishes these orders.
  function exchange(a,b,best){
    const p=a.p,q=b.p,v=p.review;
    if(a.lock||b.lock||p.winner===q.winner||v.game!==q.review.game||
       p.auto.direct||Math.max(p.auto.support,q.auto.support)>=.8)return;
    const step=p.winner==='me'?-1:1;
    const x=v.a+step,y=v.b-step;
    if(x<0||y<0||(Math.max(x,y)>=11&&abs(x-y)>=2))return;
    // Do not move a change of ends in the deciding game.
    if(v.game===best&&(Math.max(v.a,v.b)>=5)!==(Math.max(x,y)>=5))return;
    const votes=[a,b].map(r=>r.old);
    const [s,t]=[a.track.last,b.track.last];
    const [f,g]=[a.f,b.f];
    const fault=h=>h?.label==='net'||h?.label==='out';
    let reason;
    if(fault(s)&&fault(t)&&s.dir!==t.dir&&(f.action||g.action)){
      // A fast flight that disappears beyond the centre can be mistaken
      // for a fault near the edge of the projected net. Check both sides.
      const plausible=(h,z)=>{
        const end=h.path.at(-1),u=end.u*h.dir;
        const next=z.recovered||z.forecast.at(-1);
        return u>60&&u<160&&next&&(next[1]-end.x)*h.dir>20;
      };
      if(!plausible(s,f)||!plausible(t,g))return;
      votes[0]=s.dir*.5;votes[1]=t.dir*.5;
      reason='edge';
    }else if(s&&t&&!s.label&&!t.label&&s.dir===t.dir&&f.action&&g.action&&
        f.action.side!==g.action.side&&(f.links.length||g.links.length)&&
        Math.max(abs(a.old),abs(b.old))<1){
      // The camera lost part of a return. Use contrasting late swings
      // only as weak evidence when both flight votes are inconclusive.
      for(const [i,z] of [f,g].entries())votes[i]=.3*votes[i]+(z.action.side==='left' ? .55 : -.55);
      reason='swing';
    }else if(Boolean(s)!==Boolean(t)){
      const r=s?a:b;
      if(r.old*r.alternative>=0||abs(r.old)>.75||abs(r.alternative)<.6||
         !(r.f.own.strength>-.6||r.f.reply.strength>-.6||r.f.links.length))return;
      votes[s?0:1]=.35*r.old+.65*r.alternative;
      reason='gap';
    }else return;
    const score=(m,n)=>(a.audio.left[m]??-1)+(a.audio.right[n]??-1);
    const audio=(m,n)=>p.auto.order==='me'?score(m,n):score(n,m);
    const [u,w]=a.audio.heard;
    const gain=(audio(x,y)-audio(v.a,v.b))*a.audio.level*(abs(u+w-x-y)>1 ? .15 : 1);
    const margin=gain+1.5*votes.reduce((sum,vote,i)=>{
      const r=i?b:a;
      return sum+(r.meLeft===(r.p.winner==='me')?-vote:vote);
    },0);
    if(!Number.isFinite(margin)||margin<.2)return;
    for(const [i,r] of [a,b].entries()){
      const h=r.p;
      h.auto.revision={reason,before:h.winner,peer:(i?p:q).t_end};
      h.winner=h.winner==='me'?'op':'me';
      h.review.kind='estimate';h.unsure=true;
      // A local reranking cannot provide calibrated global confidence.
      h.auto.support=Math.min(.5,h.auto.support);
    }
    v.a=x;v.b=y;
    const pair=p.auto.order==='me'?[x,y]:[y,x];
    p.auto.direct=!!p.auto.heard&&pair.every((d,i)=>d===p.auto.heard[i]);
    return true;
  }
  return {inspect,extend,exchange,size:46};
})();
if(typeof module!=='undefined')module.exports=Recovery;
