// Local 16 kHz processing. Preserve the original channels for impact timing.
// fft is the same unnormalized forward transform used by the speech encoder.
const CourtAudio=(()=>{
  function separate(mono,side,fft,progress=()=>{}){
    const n=512,hop=160,out=new Float32Array(mono.length);
    const win=Float64Array.from({length:n},(_,i)=>Math.sin(Math.PI*(i+.5)/n));
    const [re,im,lateral,imag,floor,memory]=Array.from({length:6},()=>new Float64Array(n));
    const frames=Math.ceil(mono.length/hop);
    for(let t=-2;t<frames;t++){
      const start=t*hop;
      im.fill(0);imag.fill(0);
      for(let k=0;k<n;k++){
        re[k]=(mono[start+k]||0)*win[k];
        if(side)lateral[k]=(side[start+k]||0)*win[k];
      }
      fft(re,im);
      if(side)fft(lateral,imag);
      // Slow upward noise tracking, fast downward recovery. Reduce diffuse
      // energy, isolated transients, low rumble and out-of-band squeaks.
      for(let j=0;j<=n/2;j++){
        const p=re[j]**2+im[j]**2+1e-10,q=lateral[j]**2+imag[j]**2;
        const prev=memory[j]||p;
        memory[j]=.72*prev+.28*p;
        floor[j]=floor[j]?Math.min(floor[j]*1.025+1e-9,.88*floor[j]+.12*memory[j]):p;
        const spatial=side?Math.sqrt(p/(p+1.5*q)) : 1;
        const band=j<4 ? .08 : j<7 ? .60 : j<116 ? 1 : j<175 ? .72 : .30;
        const snr=memory[j]/(floor[j]+1e-10);
        const g=band*(.18+.82*spatial)*(.20+.8*Math.sqrt(Math.max(0,1-1.25/snr)))*
          Math.max(.36,Math.min(1,Math.sqrt(12*prev/p)));
        re[j]*=g;im[j]*=-g;
        if(j>0&&j<n/2){re[n-j]=re[j];im[n-j]=-im[j];}
      }
      fft(re,im);
      for(let k=Math.max(0,-start);k<n&&start+k<out.length;k++)
        out[start+k]+=re[k]*win[k]*(2*hop/(n*n))*1.8;
      if(t%2000===0)progress(t/frames);
    }
    return out;
  }
  return {separate};
})();
if(typeof module!=='undefined')module.exports=CourtAudio;
