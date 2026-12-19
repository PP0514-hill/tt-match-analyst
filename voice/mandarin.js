// Fixed Mandarin score recognizer. Input is the 25 Hz encoder stream produced
// by recognize.js. Each attention head selects one spoken number in order.
const Mandarin=(()=>{
  const block=456*48+48+48*48*3+48+48*13+13,count=3*block;
  function classify(signal,weights,seconds){
    if(!signal?.length||signal.length%456||weights?.length!==count||!Number.isFinite(seconds))
      throw Error('中文報分特徵或辨識檔不完整。');
    const centre=Math.round(seconds*25);
    const x=new Float32Array(43*48),z=new Float32Array(41*48),y=new Float32Array(41*13);
    const scores=new Float64Array(22);
    const codes=[];
    for(let base=0;base<count;base+=block){
      const conv=base+456*48+48,head=conv+48*48*3+48;
      for(let i=0;i<41;i++){
        const t=456*Math.max(0,Math.min(signal.length/456-1,centre+i-20));
        let k=base;
        for(let j=0;j<48;j++){
          let a=weights[conv-48+j];
          for(let c=0;c<456;c++)a+=signal[t+c]*weights[k++];
          x[(i+1)*48+j]=Math.max(0,a);
        }
      }
      for(let i=0;i<41;i++){
        let k=conv;
        for(let j=0;j<48;j++){
          let a=weights[head-48+j];
          for(let c=i*48;c<i*48+48;c++)
            a+=x[c]*weights[k++]+x[c+48]*weights[k++]+x[c+96]*weights[k++];
          z[i*48+j]=Math.max(0,a);
        }
        k=head;
        for(let j=0;j<13;j++){
          let a=weights[base+block-13+j];
          for(let c=0;c<48;c++)a+=z[i*48+c]*weights[k++];
          y[i*13+j]=a;
        }
      }
      for(let side=0;side<2;side++){
        const a=Array.from({length:41},(_,i)=>y[i*13+11+side]-.009*(i-17-side*6)**2);
        const max=Math.max(...a),exp=a.map(v=>Math.exp(v-max)),mass=exp.reduce((s,v)=>s+v,0);
        const code=new Float64Array(48);
        for(let i=0;i<41;i++){
          const p=exp[i]/mass;
          for(let j=0;j<11;j++)scores[side*11+j]+=p*y[i*13+j]/3;
          if(!base)for(let j=0;j<48;j++)code[j]+=p*z[i*48+j];
        }
        if(!base){
          const norm=Math.hypot(...code)||1;
          codes.push(Array.from(code,v=>Math.round(255*v/norm)));
        }
      }
    }
    return {scores:Array.from(scores),codes};
  }
  // Compact representations only. Do not pool embeddings from unrelated
  // profile networks. Use the same source grouping as the flight learner.
  function tag(weights){
    return Array.from(new Uint32Array(weights.buffer,weights.byteOffset,4),v=>v.toString(16)).join('.');
  }
  function valid(codes){
    return Array.isArray(codes)&&codes.length===2&&codes.every(code=>Array.isArray(code)&&
      code.length===48&&code.every(v=>Number.isInteger(v)&&v>=0&&v<=255)&&code.some(Boolean));
  }
  const digit=n=>Number.isInteger(n)&&n>=0&&n<=10;
  function clean(rows){
    return Array.isArray(rows)?rows.slice(-500).filter(r=>r&&typeof r.key==='string'&&/^\d+$/.test(r.key)&&
      Number.isSafeInteger(r.ms)&&r.ms>=0&&typeof r.id==='string'&&r.id.length<=40&&
      (r.player===undefined||typeof r.player==='string'&&r.player.length<=40)&&
      valid(r.codes)&&Array.isArray(r.pair)&&r.pair.length===2&&r.pair.every(digit)):[];
  }
  function source(fp){
    const key=typeof fp==='string'?fp.split('|').at(-1):'';
    return /^\d+$/.test(key)&&Number(key)>0?key:null;
  }
  function target(review,first,order){
    const {a,b,kind,game}=review||{};
    if(kind!=='call'||!digit(a)||!digit(b)||a+b===0||!Number.isInteger(game)||game<1)return null;
    const swap=order!=='fixed'&&(Number(first==='op')+game-1+Math.floor((a+b)/2))%2;
    return swap?[b,a]:[a,b];
  }
  function update(rows,fp,point,pair,codes,id,player=''){
    const key=source(fp),ms=Math.round(point.t_end*1000);
    if(!key||!Number.isSafeInteger(ms)||ms<0)return rows;
    const next=rows.filter(r=>r.key!==key||r.ms!==ms);
    if(pair&&valid(codes)&&id)next.push({key,ms,id,pair,codes,...(player?{player}:{})});
    return next.slice(-500);
  }
  // Learn a speaker-specific, regularized number classifier from manually heard calls.
  // Rebuild every run so deleting a label also removes its influence.
  function fit(rows,fp,id,player=''){
    const key=source(fp);
    const samples=key?clean(rows).filter(r=>r.key!==key&&r.id===id&&(r.player||'')===player):[];
    const w=new Float64Array(11*48);
    function logits(x){
      const z=new Float64Array(11);
      for(let i=0;i<11;i++)for(let j=0;j<48;j++)z[i]+=w[i*48+j]*x[j]/255;
      return z;
    }
    const step=1/(3+samples.length);
    for(let n=0;n<60&&samples.length;n++){
      const grad=w.map(v=>-3*v);
      for(const {codes,pair} of samples){
        for(let k=0;k<2;k++){
          const z=logits(codes[k]),mx=Math.max(...z);
          const e=z.map(v=>Math.exp(v-mx)),sum=e.reduce((s,v)=>s+v,0);
          for(let i=0;i<11;i++){
            const d=Number(i===pair[k])-e[i]/sum;
            for(let j=0;j<48;j++)grad[i*48+j]+=d*codes[k][j]/255;
          }
        }
      }
      for(let i=0;i<w.length;i++)w[i]+=step*grad[i];
    }
    return {count:samples.length,apply(call){
      if(!samples.length)return call;
      const correction=call.codes.map(logits);
      return {...call,scores:call.scores.map((v,i)=>v+Math.max(-2,Math.min(2,correction[+(i>=11)][i%11])))};
    }};
  }
  return {count,classify,tag,clean,fit,update,target,source,valid};
})();
if(typeof module!=='undefined')module.exports=Mandarin;
