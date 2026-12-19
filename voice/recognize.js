'use strict';
// Worker-local models. Files contain only numeric parameters; never load code
// or an arbitrary ONNX graph from a user's profile.
importScripts('ort.wasm.min.js','vision.js?v=19','acoustics.js?v=19','strike.js?v=19');
ort.env.wasm.numThreads=1;
ort.env.wasm.wasmPaths=new URL('./',self.location.href).href;
ort.env.logLevel='error';
function bank(n,lo,hi){
  const base=Math.log1p(lo/700),step=(Math.log1p(hi/700)-base)/(n+1);
  const freq=x=>700*Math.expm1(base+step*x);
  return Array.from({length:n},(_,i)=>{
    const a=freq(i),b=freq(i+1),c=freq(i+2),row=[];
    for(let k=Math.ceil(a/31.25);k<=c/31.25;k++){
      const f=k*31.25;
      row.push([k,n===80?1-Math.abs((Math.log1p(f/700)-base)/step-i-1):Math.min((f-a)/(b-a),(c-f)/(c-b))]);
    }
    return row;
  });
}
function spectrum(x,n,progress){
  const m=n===80?400:512,hop=n===80?160:320;
  const mel=n===80?bank(n,20,7600):bank(n,65,7100);
  const count=n===80?Math.floor(x.length/hop)+1:Math.floor((x.length-m)/hop)+1;
  const out=new Float32Array(count*n);
  const win=Float64Array.from({length:m},(_,i)=>(.5-.5*Math.cos(2*Math.PI*i/(m-1)))**(n===80?.85:1));
  const re=new Float64Array(512),im=new Float64Array(512);
  for(let t=0;t<count;t++){
    const start=t*hop;
    im.fill(0);re.fill(0);
    let mean=0;
    if(n===80){for(let j=0;j<m;j++)mean+=x[start+j]||0;mean/=m;}
    let prev=(x[start]||0)-mean;
    for(let j=0;j<m;j++){
      const a=(x[start+j]||0)-mean;
      re[j]=(n===80?a-.97*prev:a)*win[j];prev=a;
    }
    fft(re,im);
    for(let j=0;j<257;j++)re[j]=re[j]*re[j]+im[j]*im[j];
    for(let j=0;j<n;j++){
      let s=0;
      for(const [k,v] of mel[j])s+=v*re[k];
      out[t*n+j]=Math.log(n===80?Math.max(1.19e-7,s):1e-8+s);
    }
    if(t%3000===0)progress((n===80?3:10)+7*t/count);
  }
  if(n===55){
    const sums=new Float64Array(count+1);
    for(let j=0;j<55;j++){
      for(let t=0;t<count;t++)sums[t+1]=sums[t]+out[t*n+j];
      const first=out[j],last=out[(count-1)*n+j];
      for(let t=0;t<count;t++){
        const a=t-75,b=t+76;
        const sum=sums[Math.min(count,b)]-sums[Math.max(0,a)]+Math.max(0,-a)*first+Math.max(0,b-count)*last;
        out[t*n+j]=(out[t*n+j]-sum/151)/2;
      }
    }
  }
  return out;
}
const tensor=(a,dims)=>new ort.Tensor('float32',a,dims);
function parameters(buf){
  if(new TextDecoder().decode(buf.slice(0,8))!=='TTSCORE1')throw Error('辨識檔格式不符。');
  const values=new Float32Array(buf,8);
  let i=0;
  const take=dims=>{
    const n=dims.reduce((a,b)=>a*b,1);
    const a=values.subarray(i,i+n);i+=n;
    if(a.length!==n || !a.every(x=>Number.isFinite(x)&&Math.abs(x)<1000))throw Error('辨識檔資料不完整。');
    return tensor(a,dims);
  };
  const heads=[24,13].map(n=>{
    const data={};
    [1,n===24?5:3,n===24?5:3,1].forEach((k,l)=>{
      const c=l===3?n:64;
      data['w'+l]=take([c,l?64:511,k]);data['b'+l]=take([c]);
    });
    return data;
  });
  if(i!==values.length)throw Error('辨識檔版本不符。');
  return heads;
}
async function run(x,profile,grid,mandarin,enhance,side){
  const heads=parameters(profile.slice(0,TableVision.audioBytes));
  const vision=grid?TableVision.infer(grid,new Float32Array(profile,TableVision.audioBytes)):null;
  const sessions=[];
  for(const f of ['zh','pair','digits']){
    const res=await fetch(f+'.onnx');
    if(!res.ok)throw Error('無法載入辨識程式，請確認網路。');
    sessions.push(await ort.InferenceSession.create(await res.arrayBuffer(),{executionProviders:['wasm'],graphOptimizationLevel:'basic'}));
  }
  const progress=(percent,phase)=>postMessage({percent,phase});
  const impact=enhance?Strike.peaks(x,side):null;
  const {raw,speech}=await infer(x,heads,sessions,mandarin,
    p=>progress(enhance?p*.45:p,'偵測回合和報分'));
  let clear=null;
  if(enhance){
    const pcm=CourtAudio.separate(x,side,fft,p=>progress(44+p*10,'分離人聲與背景'));
    clear={...await infer(pcm,heads,sessions,true,p=>progress(55+p*.45,'比對降噪報分與觸球聲')),pcm};
  }
  const arrays=[raw,vision,speech,clear?.raw,clear?.speech,clear?.pcm];
  postMessage({raw,vision,speech,clear,impact},arrays.filter(Boolean).map(a=>a.buffer));
}
async function infer(x,heads,sessions,mandarin,progress){
  const a=spectrum(x,80,progress),b=spectrum(x,55,progress);
  const frames=b.length/55;
  const feats=new Float32Array(960*80);
  const raw=new Float32Array(37*frames);
  const len=new ort.Tensor('int64',BigInt64Array.of(960n),[1]);
  // Keep the three frozen Mandarin encoder streams at 25 Hz for the
  // short score-call classifier. Older profiles do not need this buffer.
  const speech=mandarin?new Float32Array(Math.ceil(frames/2)*456):null;
  const earlier=new Float32Array(511*12);
  for(let step=0;step<frames;step+=400){
    for(let t=0;t<960;t++){
      const i=Math.min(a.length-80,Math.max(0,(step*2+t-80)*80));
      feats.set(a.subarray(i,i+80),t*80);
    }
    const enc=Object.values(await sessions[0].run({x:tensor(feats,[1,960,80]),x_lens:len}));
    const width=412,features=new Float32Array(511*width);
    for(let c=0;c<511;c++)features.set(earlier.subarray(12*c,12*c+12),c*width);
    for(let t=0;t<400;t++){
      let j=t+12;
      for(let k=0;k<55;k++,j+=width)features[j]=b[(step+t)*55+k]||0;
      for(let u=0;u<3;u++){
        const size=[96,144,216][u],start=((40+t)>>u)*size;
        if(speech&&!(t%2)&&step+t<frames){
          const index=(step+t)/2*456+[0,96,240][u];
          speech.set(enc[u].data.subarray(start,start+size),index);
        }
        for(let k=0;k<size;k++,j+=width)features[j]=enc[u].data[start+k]*4;
      }
    }
    for(let c=0;c<511;c++)earlier.set(features.subarray(c*width+400,c*width+412),c*12);
    for(let h=0;h<2;h++){
      const r=(await sessions[h+1].run({...heads[h],x:tensor(features,[1,511,width])})).y3.data;
      for(let t=step?6:12;t<(step+400>=frames?width:width-6);t++){
        const dest=(step+t-12)*37+(h?24:0);
        for(let c=0;c<(h?13:24);c++)raw[dest+c]=r[c*width+t]+(h&&c===11?3.9:0);
      }
    }
    progress(17+80*Math.min(frames,step+400)/frames);
  }
  return {raw,speech};
}
onmessage=({data})=>run(data.samples,data.profile,data.grid,data.mandarin,data.enhance,data.side).catch(e=>postMessage({error:String(e.message||e)}));
function fft(re, im){   // in-place radix-2
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++){ let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j){ let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let len = 2; len <= n; len <<= 1){
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len){
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++){
        const ar = re[i+k], ai = im[i+k], br = re[i+k+len/2], bi = im[i+k+len/2];
        const tr = br*cr - bi*ci, ti = br*ci + bi*cr;
        re[i+k] = ar + tr; im[i+k] = ai + ti; re[i+k+len/2] = ar - tr; im[i+k+len/2] = ai - ti;
        const ncr = cr*wr - ci*wi; ci = cr*wi + ci*wr; cr = ncr;
      }
    }
  }
}
