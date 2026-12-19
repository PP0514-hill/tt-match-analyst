// A fixed numeric patch network. The profile contains no executable code.
// Inputs: a 7x7 centre patch, adjacent-frame average and absolute difference.
const PointAI=(()=>{
  const count=147*24+24+24*12+12+12+1;
  function detector(weights){
    if(weights.length!==count||!weights.every(x=>Number.isFinite(x)&&Math.abs(x)<1000))
      throw Error('桌球模型不完整，請重新匯入辨識檔。');
    const a=new Float32Array(147),b=new Float32Array(24),c=new Float32Array(12);
    function dense(from,to,offset){
      const bias=offset+from.length*to.length;
      for(let i=0;i<to.length;i++){
        let y=weights[bias+i];
        for(let j=0;j<from.length;j++)y+=from[j]*weights[offset++];
        to[i]=Math.max(0,y);
      }
      return bias+to.length;
    }
    return (p,patch)=>{
      for(let j=0;j<147;j++)a[j]=patch[j]/64-1.5;
      const k=dense(b,c,dense(a,b,0));
      let z=weights[k+c.length];
      for(let j=0;j<c.length;j++)z+=c[j]*weights[k+j];
      // Re-rank local maxima before trajectory linking. A bright reflection
      // alone cannot establish a flight; temporal continuity is still required.
      const prob=1/(1+Math.exp(-z));
      p.q=Math.round(.5*p.q+90*prob);
    };
  }
  // All terms predict the physical left side. Mirror flights to pool both ends.
  const size=19;
  function features(track,end){
    const s=track?.last;
    if(!s)return null;
    const {path,dir:d,hits}=s,b=path.at(-1),c=path.at(-2);
    const dt=b.t-end,stop=b.u*d,dy=(b.v-c.v)/(30*(b.t-c.t));
    const landing=hits.some(h=>h.side===(d>0?'right':'left'));
    const high=b.v< -42,crossed=stop>85;
    const velocity=s.span/(30*(b.t-path[0].t));
    return [1,dt*2,dt<-.22,dt>.12,stop/200,b.v/50,dy/12,velocity/35,
      landing,landing&&dt>-.15,!landing&&crossed&&dy>1,high&&crossed,
      !crossed&&dy>0,s.span/300,d,Math.abs(b.u)<90&&!high,
      s.label==='out',s.label==='net',s.label==='miss']
      .map(x=>+Math.min(2,Math.max(-2,x*d)).toFixed(3));
  }
  function logit(x,w){
    return x&&w?x.reduce((z,v,i)=>z+v*w[i],0):0;
  }
  // Regularized logistic fit around the fixed profile. Refit from the examples
  // so re-labelling or clearing them does not leave stale gradients behind.
  function fit(samples,base=new Float32Array(size),penalty=5){
    const w=Float64Array.from(base);
    const step=1/(penalty+samples.reduce((s,r)=>s+.25*logit(r.x,r.x),0));
    for(let i=0;i<160;i++){
      const g=w.map((v,j)=>(base[j]-v)*penalty);
      for(const {x,y} of samples){
        const residual=y-1/(1+Math.exp(-logit(x,w)));
        for(let j=0;j<size;j++)g[j]+=residual*x[j];
      }
      for(let j=0;j<size;j++)w[j]+=step*g[j];
    }
    return Float32Array.from(w);
  }
  // No file names or media in the sample store. A video is grouped by file
  // size so a renamed copy is also excluded from its own future predictions.
  function sourceKey(fp){
    const k=typeof fp==='string'?fp.split('|').at(-1):'';
    return /^\d+$/.test(k)&&Number(k)>0?k:null;
  }
  function valid(x){
    return Array.isArray(x)&&x.length===size&&x.every(v=>Number.isFinite(v)&&Math.abs(v)<=2);
  }
  function clean(rows){
    return Array.isArray(rows)?rows.slice(-500).filter(r=>r&&valid(r.x)&&[0,1].includes(r.y)&&
      Number.isFinite(r.ms)&&typeof r.key==='string'&&sourceKey(r.key)===r.key):[];
  }
  function update(rows,fp,p,enabled){
    const key=sourceKey(fp),f=p.auto?.flight;
    if(!key||!Number.isFinite(p.t_end)||!f)return rows;
    const ms=Math.round(p.t_end*1000);
    const next=rows.filter(r=>r.key!==key||r.ms!==ms);
    if(enabled&&['confirmed','call'].includes(p.review?.kind)&&['me','op'].includes(p.winner)&&
      valid(f.x)&&typeof f.meLeft==='boolean'){
      next.push({key,ms,x:f.x,y:+(f.meLeft===(p.winner==='me'))});
    }
    return next.slice(-500);
  }
  function adapt(base,rows,fp){
    const key=sourceKey(fp),others=key?clean(rows).filter(r=>r.key!==key):[];
    return {weights:others.length?fit(others,base,10):base,examples:others.length};
  }
  function priority(r){
    const a=r.auto,why=[];
    const support=Number.isFinite(a?.support)?Math.max(0,Math.min(1,a.support)):0;
    let risk=1-support;
    if(a?.revision){risk+=.85;why.push('已調整相鄰兩球，請成對核對');}
    if(a?.event==='repeat'){risk+=.55;why.push('已計分，疑似重發');}
    if(a?.event==='recovered'){risk+=.55;why.push('已補入短回合');}
    if(r.conflict){risk+=2;why.push('前後比分衝突');}
    if(support<.65&&a)why.push('得分方不確定');
    if(a?.view?.clear&&a.view.left!==a.view.expectedLeft){risk+=.12;why.push('發球側不符');}
    if(a?.ball?.winner&&a.ball.winner!==r.winner){risk+=.06;why.push('球路與判分不符');}
    if(!a?.heard)why.push('報分不清');
    else if(!a.direct)why.push('報分候選與推算不同');
    return {risk,why:why.join(' · ')||'待人工確認'};
  }
  function rank(rows){
    return rows.filter(r=>r.check??(r.unsure||r.review?.kind==='estimate'))
      .sort((a,b)=>priority(b).risk-priority(a).risk||a.t_end-b.t_end);
  }
  return {detector,count,size,features,logit,fit,clean,update,adapt,priority,rank};
})();
if(typeof module!=='undefined')module.exports=PointAI;
