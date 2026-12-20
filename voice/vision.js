// The camera is fixed, with the two halves of the court on opposite sides.
// Keep only motion and dark-pixel occupancy in a coarse 8 x 5 grid at 10 Hz.
const TableVision=(()=>{
  const width=160,height=90,channels=80;
  async function extract(file,signal,progress,ball,offset,monitor){
    const B=window.Mediabunny;
    if(!window.VideoDecoder||!B)throw Error('影像判讀需要桌面 Chrome，可切換成聲音模式。');
    const input=new B.Input({source:new B.BlobSource(file),formats:B.ALL_FORMATS});
    try{
      const track=await input.getPrimaryVideoTrack();
      if(!track||!await track.canDecode())throw Error('無法讀取影像，請使用 H.264 或改用聲音模式。');
      const duration=await track.computeDuration();
      if(!Number.isFinite(duration)||duration<1||duration>14400)throw Error('影像長度須在 1 秒至 4 小時之間。');
      const output=new Float32Array(Math.ceil(duration*10)*channels);
      const canvas=document.createElement('canvas');
      canvas.width=width;canvas.height=height;
      const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
      const prev=new Uint8Array(width*height);
      let t=0;
      for await(const sample of new B.VideoSampleSink(track).samples()){
        try{
          signal.throwIfAborted();
          monitor?.read(sample);
          ball?.read(sample);
          if(sample.timestamp+.001<t/10||t*channels>=output.length)continue;
          sample.draw(ctx,(offset?.x||0)/6,(offset?.y||0)/6,width,height);
          const pixels=ctx.getImageData(0,0,width,height).data;
          const row=new Float32Array(channels);
          for(let y=30;y<90;y++){
            for(let x=0;x<width;x++){
              if(monitor&&!monitor.motion(x*6,y*6))continue;
              const i=y*width+x,j=i*4,zone=8*Math.floor((y-30)/12)+Math.floor(x/20);
              const gray=(pixels[j]+2*pixels[j+1]+pixels[j+2])>>2;
              row[zone]+=Math.max(0,Math.abs(gray-prev[i])-6);
              row[40+zone]+=Math.max(0,75-gray);
              prev[i]=gray;
            }
          }
          if(!t)row.fill(0,0,40);
          do{output.set(row,t++*channels);}while(t*channels<output.length&&t/10<=sample.timestamp+.001);
          if(t%50===1)progress(Math.min(1,t/10/duration));
        }finally{sample.close();}
      }
      if(t<duration*9.8)throw Error('影像解碼不完整，請改用聲音模式。');
      return output.subarray(0,t*channels);
    }finally{input.dispose();}
  }
  const audioBytes=534940,ensemble=3,profileBytes=audioBytes+ensemble*113940;
  function infer(grid,weights){
    const frames=grid.length/channels;
    if(!frames||!Number.isInteger(frames)||weights.byteLength!==profileBytes-audioBytes)
      throw Error('影像特徵或辨識檔不完整。');
    const x=grid.map(Math.sqrt);
    for(let c=0;c<channels;c++){
      let sum=0,sq=0;
      for(let j=c;j<x.length;j+=channels){sum+=x[j];sq+=x[j]*x[j];}
      const mean=sum/frames,std=Math.sqrt(Math.max(0,sq/frames-mean*mean))+3;
      for(let j=c;j<x.length;j+=channels)x[j]=Math.max(-4,Math.min(4,(x[j]-mean)/std));
    }
    let offset=0;
    // Fixed numeric layers only. Filters are stored as [output,kernel,input].
    function layer(input,cin,cout,k,d){
      const out=new Float32Array(frames*cout);
      const bias=offset+cin*cout*k,half=k>>1;
      for(let t=0;t<frames;t++){
        const lo=Math.max(0,half-Math.floor(t/d));
        const hi=Math.min(k,half+1+Math.floor((frames-1-t)/d));
        for(let j=0;j<cout;j++){
          let v=weights[bias+j];
          for(let u=lo;u<hi;u++){
            const a=(t+(u-half)*d)*cin,b=offset+(j*k+u)*cin;
            for(let c=0;c<cin;c++)v+=input[a+c]*weights[b+c];
          }
          out[t*cout+j]=k===1?v:Math.max(0,v);
        }
      }
      offset=bias+cout;
      return out;
    }
    const result=new Float32Array(frames*5);
    for(let n=0;n<ensemble;n++){
      let a=layer(x,channels,32,3,1);
      for(const d of [1,2,4,8])a=layer(a,32,32,5,d);
      const z=layer(a,32,5,1,1);
      for(let j=0;j<z.length;j++)result[j]+=z[j]/ensemble;
    }
    if(!result.every(Number.isFinite))throw Error('影像判讀失敗。');
    return result;
  }
  return {extract,infer,audioBytes,profileBytes};
})();
if(typeof module!=='undefined')module.exports=TableVision;
