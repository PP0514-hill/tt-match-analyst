// Learn a small appearance correction locally. Each named venue and each
// class has equal influence, regardless of how often one court was clicked.
const VenueBall=(()=>{
  function features(x){
    let avg=0;
    for(let j=0;j<49;j++)avg+=x[j]/49;
    const v=[1,(avg-128)/128];
    for(let j=0;j<49;j++)v.push((x[j]-avg)/128);
    return v;
  }
  function valid(r){
    return r&&typeof r.site==='string'&&r.site.length<=32&&r.site.trim()&&
      typeof r.key==='string'&&[0,1].includes(r.y)&&Array.isArray(r.x)&&r.x.length===49&&
      r.x.every(n=>Number.isInteger(n)&&n>=0&&n<=255);
  }
  const dot=(w,x)=>x.reduce((n,v,i)=>n+w[i]*v,0);
  function train(rows,exclude){
    const sites=new Map();
    for(const r of rows){
      if(!valid(r)||r.key===exclude)continue;
      if(!sites.has(r.site))sites.set(r.site,[[],[]]);
      sites.get(r.site)[r.y].push(features(r.x));
    }
    const sets=[...sites.values()].filter(pair=>pair.every(c=>c.length>=2));
    if(!sets.length)return null;
    const w=new Float32Array(51);
    for(let epoch=0;epoch<38;epoch++){
      const g=new Float32Array(w.length);
      for(const pair of sets)for(const [y,xs] of pair.entries())for(const x of xs){
        const err=(y-1/(1+Math.exp(-dot(w,x))))/(xs.length*sets.length*2);
        for(let j=0;j<w.length;j++)g[j]+=err*x[j];
      }
      for(let i=0;i<w.length;i++)w[i]+=.24*(g[i]-.03*w[i]);
    }
    return {sites:sets.length,boost:x=>Math.tanh(dot(w,features(x))/2)*12};
  }
  function combine(base,extra,local,side,stats){
    if(!extra&&!local)return side?null:base;
    return (p,x)=>{
      const raw=p.q;
      if(!side)base(p,x);
      if(extra){
        const q={q:raw};extra(q,x);
        const mix=side ? .88 : .16;
        p.q+=mix*(q.q-p.q);
        stats.proposals++;
        if(q.q-.5*raw>=45)stats.positive++;
      }
      if(local)p.q+=local.boost(x);
      p.q=Math.round(p.q);
    };
  }
  function panel({$,source,video,ready,stop,reset,current,blind}){
    const ui=id=>$('voice-'+id);
    const storage='tt.courts.v1';
    let rows=[],sample;
    try{rows=JSON.parse(localStorage.getItem(storage)||'[]').filter(valid).slice(-600);}catch{}
    function report(message=''){
      const m=train(rows);
      ui('siteReport').textContent=message||('本機 '+rows.length+' 筆 · '+(m?.sites||0)+' 個場地可用');
      ui('siteUndo').disabled=!rows.length;
    }
    function save(next){
      try{localStorage.setItem(storage,JSON.stringify(next));rows=next;reset();$('voice-clear').hidden=false;report();}
      catch{report('本機容量不足，樣本未儲存。');}
    }
    const allowed=()=>!blind()&&!current().voice?.audit&&ui('learn').checked&&ui('stop').hidden;
    ui('siteUndo').onclick=()=>{if(allowed())save(rows.slice(0,-1));};
    ui('siteCapture').onclick=()=>{
      if(!allowed()||!ready()||video.readyState<2)return report('請先載入影片並開啟跨場持續學習。');
      stop();video.pause();
      const c=ui('siteFrame'),ctx=c.getContext('2d',{willReadFrequently:true});
      c.hidden=false;ctx.drawImage(video,0,0,960,540);
      sample={file:source(),at:video.currentTime,pixels:ctx.getImageData(0,0,960,540)};
      report('點選球心或誤認的亮點。');
    };
    ui('siteFrame').onclick=async e=>{
      const site=ui('site').value.trim(),frame=sample;
      if(!allowed()||!frame||source()!==frame.file)return report('請重新擷取畫面。');
      if(!site)return report('請填寫場地代號。');
      const canvas=e.currentTarget,r=canvas.getBoundingClientRect();
      const u=Math.round((e.clientX-r.left)*960/r.width),v=Math.round((e.clientY-r.top)*540/r.height);
      if(u<6||u>953||v<6||v>533)return report('請選離邊緣較遠的位置。');
      const x=[],y=Number(ui('siteClass').value);
      for(let j=-6;j<=6;j+=2)for(let i=-6;i<=6;i+=2)x.push(frame.pixels.data[4*((v+j)*960+u+i)+1]);
      const key=await Validation.fingerprint(frame.file);
      if(sample!==frame||source()!==frame.file||!allowed())return;
      const id=[key,frame.at,u,v].join('/');
      save([...rows.filter(r=>r.id!==id),{site,key,id,x,y}].slice(-600));
      const ctx=canvas.getContext('2d');
      ctx.putImageData(frame.pixels,0,0);ctx.strokeStyle=y?'#fbb942':'#e05cff';
      ctx.lineWidth=2;ctx.strokeRect(u-9,v-9,18,18);
    };
    report();
    return {
      get:key=>train(rows,key),
      has:()=>rows.length>0,
      clear(){rows=[];try{localStorage.removeItem(storage);report();}catch{report("無法清除本機儲存。");}},
      lock(disabled){
        ui('siteTools').hidden=disabled;
        if(disabled||sample&&sample.file!==source()){
          sample=null;ui('siteFrame').hidden=true;ui('siteFrame').width=960;
        }
      }
    };
  }
  return {features,train,combine,panel};
})();
if(typeof module!=='undefined')module.exports=VenueBall;
