// Detect short transients in 2 ms windows. A peak alone is not a racket hit.
const Strike=(()=>{
  function peaks(samples,side){
    const n=Math.floor((samples.length-1)/32),sum=new Float64Array(n+1);
    for(let j=0;j<n;j++){
      let e=1e-10;
      for(let i=32*j;i<32*j+32;i++){
        const m=samples[i+1]-samples[i],s=side?side[i+1]-side[i]:0;
        e+=2*(m*m+s*s);
      }
      sum[j+1]=sum[j]+e;
    }
    const cand=[];
    for(let i=20;i<n-12;i++){
      const p=sum[i+3]-sum[i],bg=sum[i-1]-sum[i-16];
      const strength=Math.log(p*5/(bg+1e-6))+.35*Math.log(p/.01);
      if(strength>1.5)cand.push({i,strength});
    }
    const taken=new Uint8Array(n),out=[];
    for(const {i,strength} of cand.sort((a,b)=>b.strength-a.strength)){
      if(taken[i])continue;
      taken.fill(1,Math.max(0,i-23),i+24);
      out.push({at:i/500,q:+strength.toFixed(2)});
    }
    return out.sort((a,b)=>a.at-b.at);
  }
  const abs=Math.abs;
  function inspect(track,end,events,data){
    const last=track.last;
    if(!last)return null;
    const {path,dir:d,hits}=last,head=path[0],tail=path.at(-1),before=path.at(-2);
    const prior=track.shots[track.shots.indexOf(last)-1];
    const back=prior?.path.at(-1);
    const reversal=!!back&&prior.dir!==d&&head.t-back.t<.25&&abs(head.x-back.x)<135;
    const turn=reversal?(back.t+head.t)/2:head.t-.04;
    const speed=last.span/((tail.t-head.t)*30);
    const dy=(tail.v-before.v)/(30*(tail.t-before.t));
    const reach=-head.u*d,stop=tail.u*d;
    const nearby=events.filter(e=>e.at>=head.t-.30&&e.at<tail.t+.45);
    const impulse=(t,r)=>nearby.reduce((max,e)=>Math.max(max,e.q*Math.max(0,1-abs(e.at-t)/r)),0);
    const hit=nearby.filter(e=>abs(e.at-turn)<(reversal ? .105 : .15)&&e.at<head.t+.07&&
      !hits.some(h=>abs(h.t-e.at)<.055)).sort((a,b)=>b.q-a.q+12*(abs(a.at-turn)-abs(b.at-turn)))[0];
    const plausible=reach>70||(reversal&&reach>30);
    const at=plausible&&hit&&hit.q>=2.2?hit.at:plausible&&reversal?+turn.toFixed(3):null;
    const dt=tail.t-end,net=tail.v+38+.17*tail.u;
    const bounced=hits.some(h=>h.side===(d>0?'right':'left'));
    // Search even short tracks after the last flight. Rolling near the net,
    // continuing off the end and a possible counterstroke are distinct cues.
    let near=0,forward=0,reverse=0,below=0;
    const frames=data.frames;
    let lo=0,hi=frames.length;
    while(lo<hi){const m=(lo+hi)>>1;if(frames[m][0]<=tail.t)lo=m+1;else hi=m;}
    for(let j=lo;j<frames.length&&frames[j][0]<tail.t+.35;j++){
      const [t,spots]=frames[j],k=(t-tail.t)*30;
      for(const p of spots){
        const x=(p.x-tail.x)*d,y=p.y-tail.y;
        if(p.q<108||abs(x)>k*60+10||abs(y)>k*24+10)continue;
        if(abs(x)<42&&abs(y)<35)near++;
        if(x>14&&abs(x/k-speed)<.55*speed+6&&abs(y)<65)forward++;
        if(x< -12&&abs(y)<65)reverse++;
        if(tail.v+y>1&&x>0)below++;
      }
    }
    const evidence=[1,!!reversal,plausible,reach/180,stop/170,speed/30,dy/10,dt*2,dt<-.42,dt>.3,
      tail.v/50,net/25,abs(tail.u)<100&&net> -10,bounced,hits.length>0,!!hit&&plausible,
      impulse(turn,.11)/4,impulse(tail.t,.12)/4,impulse(tail.t+.17,.15)/4,
      near>=2,forward>=2,reverse>=2,below>=2,!bounced&&dy>0&&stop>90,stop>170&&tail.v> -30,
      stop>80&&dy<0,stop>80&&reverse>=2,near>=2&&abs(tail.u)<110,head.v/60,last.span/300,
      stop<0&&dy>0,tail.v>0,prior?.dir===d,dt<-.28&&bounced,dt>-.25&&bounced,
      d,d*dt,d*stop/180,d*dy/10,d*tail.v/50,d*net/25];
    const x=evidence.map(v=>+Math.max(-2,Math.min(2,d*Number(v))).toFixed(3));
    const contact=at===null?null:{at,side:d>0?'left':'right',sound:at===hit?.at,turn:!!reversal};
    return {x,contact};
  }
  return {peaks,inspect,size:41};
})();
if(typeof module!=='undefined')module.exports=Strike;
