// Sparse, local BlazePose inference. Never use face landmarks or infer identity.
// Each body is expressed in the original camera's normalized 960 x 540 frame.
const StrokePose=(()=>{
  const scene=typeof module==='undefined'?MatchScene:require('./scene.js');
  const joints=[11,12,13,14,15,16,23,24,25,26,27,28];
  const bones=[[0,1],[0,2],[2,4],[1,3],[3,5],[0,6],[1,7],[6,7],[6,8],[8,10],[7,9],[9,11]];
  const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
  function bodies(poses,mid=480,table=null){
    const best=[null,null];
    for(const raw of poses){
      const xy=joints.map(i=>{
        const p=raw[i];
        return p&&p.visibility>=.42&&p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1?
          [Math.round(p.x*960),Math.round(p.y*540)]:null;
      });
      const shoulder=xy[0]||xy[1],hip=xy[6]||xy[7];
      if(!shoulder||!hip)continue;
      const scale=distance(hip,shoulder),cx=(hip[0]+shoulder[0])/2;
      if(scale<38||hip[1]-shoulder[1]<22||Math.abs(cx-mid)<68)continue;
      const i=Number(cx>mid);
      const rank=scene.rank(cx,hip,scale,i,table);
      if(rank&&(!best[i]||best[i].rank<rank))best[i]={xy,scale,rank};
    }
    return best;
  }
  function action(frames,ball){
    let best=null;
    for(let i=1;i<frames.length;i++){
      const [t,...now]=frames[i],[prev,...old]=frames[i-1],dt=t-prev;
      if(dt<.045||dt>.21)continue;
      for(const side of [0,1])for(const arm of [0,1]){
        const a=old[side],b=now[side];
        if(!a||!b||Math.abs(a.scale-b.scale)>.38*a.scale)continue;
        const s=a.xy[arm],z=b.xy[arm],u=a.xy[arm+4],v=b.xy[arm+4];
        if(!s||!z||!u||!v||!b.xy[arm+2]||distance(s,z)>b.scale*.6)continue;
        const dx=v[0]-u[0]-(z[0]-s[0]),dy=v[1]-u[1]-(z[1]-s[1]);
        const speed=Math.hypot(dx,dy)/dt/b.scale;
        if(speed<1.8||speed>14||distance(v,z)>1.85*b.scale)continue;
        let linked=false;
        for(const path of ball?.paths||[]){
          if(path.length<3)continue;
          const [time,x,y]=path[0],end=path.at(-1);
          if(Math.abs(time-t)>.26||(end[1]-x)*(side?-1:1)<75)continue;
          const start=[x-(ball.dx||0),y-(ball.dy||0)];
          if(Math.min(distance(u,start),distance(v,start))<b.scale*1.3+34)linked=true;
        }
        const value=(linked?15:0)+speed+(dx*(side?-1:1)>0?1:0);
        if(best&&best.value>=value)continue;
        best={value,at:t,side:side?'right':'left',arm:arm?'右':'左',
          kind:Math.abs(dy)>Math.abs(dx)?(dy<0?'上揮':'下揮'):(dx*(side?-1:1)>0?'前揮':'回收'),
          linked,xy:b.xy,previous:a.xy,from:prev};
      }
    }
    return best;
  }
  async function inspect(file,result,signal,progress,center,table=null,anchors=null){
    const B=window.Mediabunny;
    const {FilesetResolver,PoseLandmarker}=await import('../vendor/pose/vision_bundle.mjs');
    const files=await FilesetResolver.forVisionTasks('vendor/pose/wasm');
    signal.throwIfAborted();
    const model=await PoseLandmarker.createFromOptions(files,{baseOptions:{modelAssetPath:'vendor/pose/pose.task',delegate:'CPU'},
      runningMode:'IMAGE',numPoses:3,minPoseDetectionConfidence:.36,minPosePresenceConfidence:.40});
    const input=new B.Input({source:new B.BlobSource(file),formats:B.ALL_FORMATS});
    try{
      const track=await input.getPrimaryVideoTrack(),duration=await track.computeDuration();
      const canvas=document.createElement('canvas');canvas.width=640;canvas.height=360;
      const ctx=canvas.getContext('2d',{alpha:false});
      const rows=[...result.points,...result.skipped].sort((a,b)=>a.t_end-b.t_end);
      const targets=[];
      for(const row of rows){
        const last=row.auto?.ball?.paths?.at(-1)?.[0]?.[0];
        const at=Number.isFinite(last)&&Math.abs(last-row.t_end)<1.1?last:row.t_end-.35;
        const frames=[];
        for(let k=-4;k<=3;k++){
          const t=at+k*.12;
          if(t>=0&&t<duration)targets.push({row,frames,t});
        }
      }
      targets.sort((a,b)=>a.t-b.t);
      let i=0,seen=0,count=0,linked=0,pairs=0;
      for await(const frame of new B.VideoSampleSink(track).samplesAtTimestamps(targets.map(x=>x.t))){
        const item=targets[i++];
        try{
          signal.throwIfAborted();
          if(!frame)continue;
          frame.draw(ctx,0,0,640,360);
          const main=scene.at(table,anchors,frame.timestamp),mid=main?.x||center;
          const people=bodies(model.detect(canvas).landmarks,mid,main);
          // A smaller far-side player can be missed beside the foreground
          // player. Look once more inside the far half, preserving aspect.
          if(!people[1]&&(main?.multi||mid>=380&&mid<=600)){
            const scale=main?.multi?2.35:1.65;
            const left=main?.multi?Math.min(960-960/scale,Math.max(0,mid+main.half-480/scale)):mid-36;
            const top=main?.multi?Math.max(0,main.y-54-270/scale):72;
            frame.draw(ctx,-left*scale*2/3,-top*scale*2/3,640*scale,360*scale);
            const far=model.detect(canvas).landmarks.map(body=>body.map(p=>({
              x:p.x/scale+left/960,y:p.y/scale+top/540,visibility:p.visibility
            })));
            people[1]=bodies(far,mid,main)[1];
          }
          if(people.some(Boolean))seen++;
          if(people.every(Boolean))pairs++;
          item.frames.push([+frame.timestamp.toFixed(3),...people]);
          if(i%12===0){progress(i/targets.length);await new Promise(resolve=>setTimeout(resolve,0));}
        }finally{frame?.close();}
      }
      const done=new Set();
      for(const {row,frames} of targets){
        if(done.has(row))continue;
        done.add(row);
        const players=scene.boxes(frames,row.t_end);
        if(players)(row.auto||row).players=players;
        const stroke=action(frames,row.auto?.ball);
        if(!stroke)continue;
        delete stroke.value;
        if(row.auto){
          row.auto.pose=stroke;count++;
          if(stroke.linked)linked++;
          // Opposing same-time swing evidence merits inspection. A wrist
          // movement cannot establish who won an exchange by itself.
          const sw=row.auto.swing;
          if(stroke.linked&&sw?.side&&sw.side!==stroke.side&&Math.abs(stroke.at-sw.at)<.24)
            row.auto.poseConflict=true;
        }else row.stroke={at:stroke.at,side:stroke.side};
      }
      return {version:2,frames:i,seen,count,linked,pairs};
    }finally{model.close();input.dispose();}
  }
  function paint(ctx,p,t,w,h){
    if(!p||!Number.isFinite(p.at)||Math.abs(t-p.at)>.28)return;
    const xy=t<(p.from+p.at)/2?p.previous:p.xy;
    if(!Array.isArray(xy))return;
    ctx.save();ctx.scale(w/960,h/540);
    ctx.strokeStyle='#ffb648';ctx.lineWidth=2.4;
    ctx.shadowColor='#101010';ctx.shadowBlur=3;
    for(const [a,b] of bones){
      const ok=q=>Array.isArray(q)&&q.length===2&&q.every(Number.isFinite);
      if(!ok(xy[a])||!ok(xy[b]))continue;
      ctx.beginPath();ctx.moveTo(...xy[a]);ctx.lineTo(...xy[b]);ctx.stroke();
      ctx.beginPath();ctx.arc(...xy[b],3,0,2*Math.PI);ctx.fillStyle='#fff';ctx.fill();
    }
    ctx.restore();
  }
  return {inspect,bodies,action,paint};
})();
if(typeof module!=='undefined')module.exports=StrokePose;
