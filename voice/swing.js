// Motion in mirrored upper-body windows, at the same cadence as the ball.
// Store regional motion and colour changes, never the player's image.
const Swing=(()=>{
  const width=240;
  function sample(rgb,prev){
    const row=new Float32Array(width);
    for(let side=0;side<2;side++){
      const dx=side?60:72,dy=side?45:60;
      for(let j=0;j<24;j++){
        const x0=side?960-(j%6+1)*dx:j%6*dx;
        const y0=(side?216:160)-128+Math.floor(j/6)*dy;
        const k=120*side+j*5;
        for(let y=y0;y<y0+dy;y+=3){
          for(let x=x0;x<x0+dx;x+=3){
            const i=y*960+x,r=rgb[4*i],g=rgb[4*i+1],b=rgb[4*i+2];
            const diff=g-prev[i],move=Math.max(0,Math.abs(diff)-12);
            row[k]+=move;
            row[k+1]+=Math.max(0,diff-12);
            row[k+2]+=Math.max(0,80-g);
            if(r>g+8&&r>b+15)row[k+3]+=move;
            if(r>g+35&&r>b+25)row[k+4]+=Math.min(r-g,move);
          }
        }
      }
    }
    return row;
  }
  const count=2*(120*16*3+16+16*12*5+12+12+1);
  function infer(rows,weights){
    if(!rows.length||weights.length!==count)throw Error('缺少揮拍特徵或模型。');
    const n=rows.length;
    const left=new Float32Array(n),right=new Float32Array(n);
    const times=Float32Array.from(rows,r=>r[0]);
    for(let side=0;side<2;side++){
      const x=new Float32Array(n*120),out=side?right:left;
      for(let c=0;c<120;c++){
        let sum=0,sq=0;
        for(let t=0;t<n;t++){
          const v=Math.sqrt(rows[t][1][side*120+c]);
          x[t*120+c]=v;sum+=v;sq+=v*v;
        }
        const mean=sum/n,std=Math.sqrt(Math.max(0,sq/n-mean*mean))+3;
        for(let j=c;j<x.length;j+=120)x[j]=Math.min(4,Math.max(-4,(x[j]-mean)/std));
      }
      let offset=0;
      function layer(input,a,b,k,d){
        const y=new Float32Array(n*b),bias=offset+a*b*k;
        for(let t=0;t<n;t++)for(let j=0;j<b;j++){
          let v=weights[bias+j];
          for(let u=0;u<k;u++){
            const frame=t+(u-(k>>1))*d;
            if(frame<0||frame>=n)continue;
            const from=frame*a,w=offset+(j*k+u)*a;
            for(let h=0;h<a;h++)v+=input[from+h]*weights[w+h];
          }
          y[t*b+j]=k===1?v:Math.max(0,v);
        }
        offset=bias+b;
        return y;
      }
      for(let model=0;model<2;model++){
        const z=layer(layer(layer(x,120,16,3,1),16,12,5,3),12,1,1,1);
        for(let j=0;j<n;j++)out[j]+=z[j]/2;
      }
      if(!out.every(Number.isFinite))throw Error('揮拍模型無法讀取這支影片。');
    }
    return {times,left,right};
  }
  function lower(times,t){
    let l=0,h=times.length;
    while(l<h){const m=(l+h)>>1;if(times[m]<t)l=m+1;else h=m;}
    return l;
  }
  function peak(m,side,lo,hi){
    let best=-10,at=null;
    for(let i=lower(m.times,lo);i<m.times.length&&m.times[i]<=hi;i++){
      if(m[side][i]>best){best=m[side][i];at=m.times[i];}
    }
    return {side,at:at===null?null:+at.toFixed(3),strength:+best.toFixed(2)};
  }
  return {sample,width,count,infer,peak};
})();
if(typeof module!=='undefined')module.exports=Swing;
