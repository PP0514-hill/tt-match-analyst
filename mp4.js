// Local-only MP4 export. Decode each selected span, re-encode the overlaid
// frames, and remux the original AAC packets on the same timeline.
async function writeMatchVideo(jobs, target, signal, progress) {
  if (!window.VideoEncoder || !window.VideoDecoder || !window.Mediabunny)
    throw Error('請用支援 WebCodecs 的桌面版 Chrome 開啟。');
  const B = window.Mediabunny;
  const sources=[];
  let out;
  try {
    for (const job of jobs) {
      const input=new B.Input({source:new B.BlobSource(job.file),formats:B.ALL_FORMATS});
      const s={input,...job};sources.push(s);
      s.v=await input.getPrimaryVideoTrack();
      if(!s.v || !await s.v.canDecode()) throw Error('無法解碼影片，請使用 H.264 MP4。');
      s.a=await input.getPrimaryAudioTrack();
      if(s.a && await s.a.getCodec()!=='aac') throw Error('請使用 AAC 音軌的 MP4，以保留現場聲音。');
      s.config=s.a && await s.a.getDecoderConfig();
      if(s.a && !s.config) throw Error('讀不到音軌設定。');
      const first=sources[0].config;
      if(!!s.a!==!!first || s.a && (first.sampleRate!==s.config.sampleRate ||
         first.numberOfChannels!==s.config.numberOfChannels || first.codec!==s.config.codec))
        throw Error('各場音軌格式不同，請分場輸出。');
      const duration=await s.v.computeDuration();
      if(s.info.rows.at(-1).t_end>duration+.1) throw Error('比分超過影片長度，請確認是否為同一支原片。');
      // Use frame-aligned cuts. Two partial frames on either side of a
      // splice can otherwise quantize to the same presentation timestamp.
      const fps=(await s.v.computePacketStats(120)).averagePacketRate;
      const align=t=>Number.isFinite(fps) && fps>0 ? Math.round(t*fps)/fps : t;
      s.spans=s.spans ? s.spans.map(c=>({start:align(c.start),end:Math.min(align(c.end),duration)}))
        : [{start:0,end:duration}];
    }
    const base=sources[0];
    const w=await base.v.getDisplayWidth(),h=await base.v.getDisplayHeight();
    const scale=Math.min(1,1920/Math.max(w,h));
    const canvas=document.createElement('canvas');
    canvas.width=2*Math.round(w*scale/2);canvas.height=2*Math.round(h*scale/2);
    const ctx=canvas.getContext('2d',{alpha:false});
    const video=new B.CanvasSource(canvas,{codec:'avc',bitrate:B.QUALITY_HIGH,keyFrameInterval:2});
    const audio=base.a && new B.EncodedAudioPacketSource('aac');
    out=new B.Output({format:new B.Mp4OutputFormat({fastStart:false}),target});
    out.addVideoTrack(video);
    if(audio) out.addAudioTrack(audio);
    const total=sources.reduce((n,s)=>n+s.spans.reduce((v,c)=>v+c.end-c.start,0),0);
    let offset=0,frames=0,packets=0,lastAt=-1;
    await out.start();
    for(const s of sources){
      const vs=new B.VideoSampleSink(s.v),as=s.a && new B.EncodedPacketSink(s.a);
      const ratio=Math.min(canvas.width/await s.v.getDisplayWidth(),canvas.height/await s.v.getDisplayHeight());
      const dw=ratio*await s.v.getDisplayWidth(),dh=ratio*await s.v.getDisplayHeight();
      for(const {start,end} of s.spans){
        signal.throwIfAborted();
        const from=as && await as.getPacket(start);
        const sound=as && as.packets(from || undefined);
        let packet=as && (await sound.next()).value;
        const flush=async limit=>{
          while(packet && packet.timestamp<limit){
            signal.throwIfAborted();
            if(packet.timestamp>=start){
              await audio.add(packet.clone({timestamp:offset+packet.timestamp-start}),packets++?undefined:{decoderConfig:s.config});
            }
            packet=(await sound.next()).value;
          }
        };
        let first=true;
        try{
          for await (const sample of vs.samples(start,end)){
            try {
              signal.throwIfAborted();
              const t=Math.max(start,sample.timestamp);
              if(t>=end-.0001) break;
              if(sample.timestamp+sample.duration<=start+.0001) continue;
              const at=offset+t-start;
              if(at-lastAt<.0001) continue;
              lastAt=at;
              await flush(t);
              ctx.fillStyle='#111';ctx.fillRect(0,0,canvas.width,canvas.height);
              sample.draw(ctx,(canvas.width-dw)/2,(canvas.height-dh)/2,dw,dh);
              TTReview.paint(ctx,s.info.names,TTReview.boardAt(s.info.events,t),t,canvas.width,canvas.height);
              if(s.label){
                ctx.save();
                const unit=Math.min(canvas.width/1280,canvas.height/720);
                ctx.translate(canvas.width-21*unit,20*unit);ctx.scale(unit,unit);
                ctx.fillStyle='rgba(13,42,55,.95)';
                ctx.beginPath();ctx.roundRect(-110,0,110,42,7);ctx.fill();
                ctx.fillStyle='#a1e4bf';ctx.font='bold 20px "PingFang TC",sans-serif';
                ctx.textAlign='center';ctx.fillText(s.label,-55,28);
                ctx.restore();
              }
              await video.add(at,Math.min(end-t,sample.duration || 1/30),{keyFrame:first});
              first=false;
              if(++frames%15===0) progress(at/total);
            } finally { sample.close(); }
          }
          if(first) throw Error('片段沒有可解碼的畫面，請檢查時間。');
          await flush(end);
        } finally { if(sound) await sound.return(); }
        offset+=end-start;
      }
    }
    if(audio && !packets) throw Error('選取片段沒有音訊，請檢查原片。');
    signal.throwIfAborted();
    await out.finalize();
    progress(1);
  } catch(err) {
    if(out?.state==='started') await out.cancel().catch(()=>{});
    throw err;
  } finally { for(const s of sources) s.input.dispose(); }
}
