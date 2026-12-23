// Input views are 480x270 RGBA. All persisted coordinates use 960x540.
const MatchScene=(()=>{
  function horizontal(p){
    let best=null;
    const blue=(x,y)=>{
      const j=4*(y*480+x);
      return p[j+2]>68&&p[j+2]-p[j]>42&&p[j+2]-p[j+1]>19;
    };
    // Find a connected foreground rail and test for a blue surface behind
    // it. A backdrop alone or two isolated adjacent tables cannot join it.
    for(let y=229;y>=127;y-=2){
      let start=-1,last=0,count=0;
      for(let x=18;x<=462;x+=2){
        if(blue(x,y)&&blue(x,y-6)&&!blue(x,y+7)){
          if(start<0)start=x;
          last=x;count++;
        }
        if(start<0||x-last<=10&&x<462)continue;
        const span=last-start,mid=(start+last)/2;
        if(span>=179&&span<=346&&Math.abs(mid-240)<84&&count*2/span>.83){
          let depth=0;
          for(let d=0;d<93;d+=2){
            let n=0;
            for(let k=-5;k<=5;k++)if(blue(Math.round(mid+span*k*.061),y-d))n++;
            if(n<8)break;
            depth+=2;
          }
          const score=span+count+y*.35-Math.abs(mid-240)*.65;
          if(depth>=17&&depth<80&&(!best||score>best.score))
            best={x:mid*2,y:y*2,half:span,depth:depth*2,score};
        }
        start=-1;count=0;
      }
    }
    return best;
  }
  const median=a=>a.sort((x,y)=>x-y)[a.length>>1];
  function consensus(samples){
    const rows=samples.filter(Boolean);
    if(rows.length<Math.max(3,samples.length*.6))return null;
    const result={};
    for(const k of ['x','y','half','depth'])result[k]=median(rows.map(p=>p[k]));
    const steady=rows.filter(p=>Math.abs(p.x-result.x)<32&&Math.abs(p.y-result.y)<16&&Math.abs(p.half-result.half)<40);
    return steady.length>=Math.max(3,samples.length*.6)?{...result,hits:steady.length}:null;
  }
  async function probe(file,signal){
    const B=window.Mediabunny,input=new B.Input({source:new B.BlobSource(file),formats:B.ALL_FORMATS});
    try{
      const track=await input.getPrimaryVideoTrack();
      if(!track)return null;
      const duration=await track.computeDuration(),canvas=document.createElement('canvas');
      canvas.width=480;canvas.height=270;
      const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
      const times=Array.from({length:7},(_,i)=>(i+.5)*Math.min(duration,18)/7);
      const samples=[];
      for await(const frame of new B.VideoSampleSink(track).samplesAtTimestamps(times)){
        try{
          signal.throwIfAborted();
          if(!frame){samples.push(null);continue;}
          frame.draw(ctx,0,0,480,270);
          samples.push(horizontal(ctx.getImageData(0,0,480,270).data));
        }finally{frame?.close();}
      }
      return consensus(samples);
    }finally{input.dispose();}
  }
  function anchor(c,offset){
    const s=c?.surface;
    if(s)return {x:s.x,y:s.y,half:s.half,depth:s.depth,side:true};
    const p=c?.mode==='manual'?null:c?.origin;
    if(!p&&c?.mode!=='manual')return null;
    const x=p?2*p.x:550-(offset?.x||0),y=p?2*p.y:360-(offset?.y||0);
    return {x:x-52,y,half:185,depth:65,side:false,multi:!!c.multi};
  }
  function at(table,anchors,t){
    if(!table?.multi||!anchors?.length)return table;
    let lo=0,hi=anchors.length;
    while(lo<hi){const k=(lo+hi)>>1;if(anchors[k][0]<t)lo=k+1;else hi=k;}
    const closest=anchors.slice(Math.max(0,lo-1),lo+1).sort((a,b)=>Math.abs(a[0]-t)-Math.abs(b[0]-t))[0];
    if(!closest||Math.abs(closest[0]-t)>1.25)return table;
    return {...table,x:closest[1],y:closest[2]};
  }
  // Prefer an active player near each end over a seated umpire and
  // smaller bodies behind the table. Do not infer names from appearance.
  function rank(cx,hip,scale,index,table){
    if(!table)return scale;
    const reach=(cx-table.x)*(index?1:-1);
    const target=table.half*(table.side?1.22:1.04);
    const dy=hip[1]-table.y;
    if(reach<table.half*.48||reach>table.half*2.45||dy>128||dy< -136)return 0;
    if(table.multi&&index&&(reach>1.82*table.half||dy>34||scale<44))return 0;
    const expected=table.side?-24:index?-49:6;
    return scale/(1+Math.abs(reach-target)/230+Math.abs(dy-expected)/140);
  }
  function boxes(frames,end){
    let pick=null,score=-Infinity;
    for(const [t,...bodies] of frames){
      const value=bodies.filter(Boolean).length-Math.min(.95,Math.abs(end-t));
      if(value<=score||!bodies.some(Boolean))continue;
      score=value;
      pick={t,boxes:bodies.map(b=>{
        if(!b)return null;
        const pts=b.xy.filter(Boolean),xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]);
        return [Math.max(0,Math.min(...xs)-12),Math.max(0,Math.round(Math.min(...ys)-.35*b.scale)),
          Math.min(959,Math.max(...xs)+12),Math.min(539,Math.max(...ys)+10)];
      })};
    }
    return pick;
  }
  function paint(ctx,players,t,w,h){
    if(!players||!Number.isFinite(players.t)||Math.abs(t-players.t)>.15||!Array.isArray(players.boxes))return;
    ctx.save();ctx.scale(w/960,h/540);
    for(const [i,b] of players.boxes.slice(0,2).entries()){
      if(!Array.isArray(b)||b.length!==4||!b.every(Number.isFinite))continue;
      const [l,y,r,v]=b;
      ctx.strokeStyle=i?'#ffd280':'#73f4df';ctx.lineWidth=2;
      for(const [x,a,dx,dy] of [[l,y,1,1],[r,y,-1,1],[l,v,1,-1],[r,v,-1,-1]]){
        ctx.beginPath();ctx.moveTo(x+12*dx,a);ctx.lineTo(x,a);ctx.lineTo(x,a+12*dy);ctx.stroke();
      }
    }
    ctx.restore();
  }
  return {horizontal,consensus,probe,anchor,at,rank,boxes,paint};
})();
if(typeof module!=='undefined')module.exports=MatchScene;
