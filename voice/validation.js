// Local reproducibility checks. Fingerprints catch renamed copies, not edits.
// The checksum detects accidental edits; it does not authenticate a reference.
const Validation=(()=>{
  const confidence=typeof module!=='undefined'?require('./confidence.js'):Confidence;
  const utf=s=>new TextEncoder().encode(s);
  async function hash(bytes){
    const digest=await crypto.subtle.digest('SHA-256',bytes);
    return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
  }
  async function fingerprint(file){
    const size=65536;
    const parts=[0,Math.max(0,Math.floor((file.size-size)/2)),Math.max(0,file.size-size)];
    return hash(await new Blob([String(file.size),...parts.map(i=>file.slice(i,i+size))]).arrayBuffer());
  }
  async function manifest(bytes,length){
    const model=await hash(bytes.slice(0,length));
    if(bytes.byteLength===length)return {model};
    try{
      const record=JSON.parse(new TextDecoder().decode(bytes.slice(length)));
      if(record.decision!==undefined||record.exchange!==undefined||record.finishWeights!==undefined||record.sequence!==undefined||record.weights!==undefined)throw Error();
      if(record.publicNet!==undefined||record.detector!==undefined){
        if(typeof record.publicNet!=='string'||record.publicNet.length>22000)throw Error();
        const raw=Uint8Array.from(atob(record.publicNet),s=>s.charCodeAt(0));
        if(raw.length!==3865*4||await hash(raw)!==record.detector)throw Error();
        const weights=new Float32Array(raw.buffer);
        if(!weights.every(v=>Number.isFinite(v)&&Math.abs(v)<1000))throw Error();
        record.weights=weights;
      }
      if(record.timeNet!==undefined||record.temporal!==undefined){
        if(!record.weights||typeof record.timeNet!=='string'||record.timeNet.length>4600)throw Error();
        const bytes=Uint8Array.from(atob(record.timeNet),s=>s.charCodeAt(0));
        if(bytes.length!==829*4||await hash(bytes)!==record.temporal)throw Error();
        record.sequence=new Float32Array(bytes.buffer);
        if(!record.sequence.every(x=>Number.isFinite(x)&&Math.abs(x)<100))throw Error();
      }
      if(record.finishNet!==undefined||record.finishDigest!==undefined){
        if(!record.sequence||typeof record.finishNet!=='string'||record.finishNet.length>150)throw Error();
        const bytes=Uint8Array.from(atob(record.finishNet),s=>s.charCodeAt(0));
        if(bytes.length!==25*4||await hash(bytes)!==record.finishDigest)throw Error();
        record.finishWeights=new Float32Array(bytes.buffer);
        if(!record.finishWeights.every(x=>Number.isFinite(x)&&Math.abs(x)<100))throw Error();
      }
      if(record.exchangeDigest!==undefined||record.exchangeNet!==undefined){
        if(!record.finishWeights||typeof record.exchangeNet!=='string'||record.exchangeNet.length!==47120)throw Error();
        const raw=Uint8Array.from(atob(record.exchangeNet),c=>c.charCodeAt(0));
        if(raw.byteLength!==8835*4||await hash(raw)!==record.exchangeDigest)throw Error();
        record.exchange=new Float32Array(raw.buffer);
        if(!record.exchange.every(x=>Number.isFinite(x)&&Math.abs(x)<100))throw Error();
      }
      if(record.decisionNet!==undefined||record.decisionDigest!==undefined){
        if(!record.exchange||typeof record.decisionNet!=='string'||record.decisionNet.length!==128)throw Error();
        const raw=Uint8Array.from(atob(record.decisionNet),c=>c.charCodeAt(0));
        if(raw.length!==96||await hash(raw)!==record.decisionDigest)throw Error();
        record.decision=new Float32Array(raw.buffer);
        if(!record.decision.every(x=>Number.isFinite(x)&&Math.abs(x)<20))throw Error();
      }
      if(record.version===19&&record.model===model&&[record.training,record.development].every(
        list=>Array.isArray(list)&&list.every(x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x))))return record;
    }catch{}
    throw Error('辨識檔與來源清單不符。');
  }
  function category(record,key,used){
    if(record.training?.includes(key))return 'training';
    if(record.development?.includes(key))return 'development';
    if(used)return 'local';
    return record.version===19?'candidate':'unknown';
  }
  const titles={training:'訓練片重測',development:'開發片重測',local:'本機有學習紀錄',candidate:'新片候選，請確認未曾用於訓練或調整規則',unknown:'辨識檔未提供來源清單'};
  async function freeze(meta,result){
    const rows=result.points.map(p=>({t:p.t_end,w:p.winner,c:p.auto.confidence,
      ...(meta.stage>=17?{start:p.t_start,meLeft:p.auto.meLeft,exchange:p.auto.exchange}:{}),
      ...(meta.stage===18?{assessment:p.auto.assessment,arc:p.auto.arc,adjusted:!!p.auto.terminal?.adjusted}:{}),
      force:meta.stage>=14?confidence.force(p):!!(p.auto.gesture&&!(p.auto.cardStable||p.auto.corroborated)||p.auto.poseConflict||p.auto.revision||p.auto.event||p.auto.trace||p.auto.unfamiliar),game:p.review.game,a:p.review.a,b:p.review.b}));
    const data={...meta,version:meta.stage===18?28:meta.stage===17?27:meta.stage===16?26:meta.stage===15?25:meta.stage===14?24:meta.stage===13?23:meta.stage===12?22:meta.court?21:result.quality?20:19,quality:result.quality,created:new Date().toISOString(),rows,skipped:result.skipped.length+(result.quality?.unpaired||0)};
    return {data,checksum:await hash(utf(JSON.stringify(data)))};
  }
  function reference(data,ref,partial){
    const m=ref?.meta;
    if(!data.fp||data.fp!==ref?.video_fp)throw Error('請選取相同原片的逐分 JSON（檔名與大小須相同）。');
    if(!m||m.first_server!==data.first_server||+m.best_of!==data.best_of||+m.game_to!==11||
      m.mode==='doubles'||+m.start_games_me||+m.start_games_op||![1,3,5,7,9].includes(data.best_of))
      throw Error('請核對參考檔的賽制、我方與首發。');
    if(!Array.isArray(ref.points)||!ref.points.length||ref.points.length>5000||ref.points.some(p=>!p||p.ai||p.auto)||ref.voice)
      throw Error('需要獨立記錄的完整逐分資料，請勿使用自動草稿。');
    let last=-1,a=0,b=0,gm=0,go=0;
    const done=()=>Math.max(gm,go)>data.best_of/2;
    return ref.points.map((p,i)=>{
      if(done()||!['me','op'].includes(p.winner)||!Number.isFinite(p.t_end)||p.t_end<0||p.t_end<=last)
        throw Error('參考檔的時間或得分順序有誤。');
      last=p.t_end;
      p.winner==='me'?a++:b++;
      const e=p.review,game=gm+go+1;
      if(e&&e.kind!=='manual'&&(e.game!==game||e.a!==a||e.b!==b||!['confirmed','call','estimate'].includes(e.kind)))
        throw Error('參考檔第 '+(i+1)+' 分與累計比分不符。');
      const row={t:last,w:p.winner,game,a,b,uncertain:!!p.unsure||e?.kind==='estimate'};
      if(Math.max(a,b)>=11&&Math.abs(a-b)>=2){a>b?gm++:go++;a=b=0;}
      if(!partial&&i===ref.points.length-1&&!done())throw Error('參考檔尚未完賽。');
      return row;
    });
  }
  async function compare(audit,ref,limit=85,partial=false){
    const data=audit?.data;
    if(!data||![19,20,21,22,23,24,25,26,27,28].includes(data.version)||await hash(utf(JSON.stringify(data)))!==audit.checksum)
      throw Error('原始判分紀錄不完整，請重新驗證。');
    const truth=reference(data,ref,partial),edges=[];
    // For a marked prefix only, score predictions up to the last labelled
    // end plus tolerance. A prefix result is never promoted to a full match.
    const pred=partial?data.rows.filter(p=>p.t<=truth.at(-1).t+2):data.rows;
    // Closest end time first, stable ties by reference then prediction.
    for(const [j,r] of truth.entries())for(const [i,p] of pred.entries()){
      const delta=Math.abs(r.t-p.t);
      if(delta<=2)edges.push({j,i,delta});
    }
    const used=new Set(),matches=new Map();
    for(const {i,j} of edges.sort((a,b)=>a.delta-b.delta)){
      if(!used.has(j)&&!matches.has(i)){used.add(j);matches.set(i,j);}
    }
    const list=pred.map((p,i)=>{
      const j=matches.get(i),r=truth[j];
      return {p,i,j,r,ok:p.w===r?.w,low:p.force||p.c<limit};
    });
    const missing=truth.filter((_,j)=>!used.has(j));
    const count=f=>list.filter(f).length;
    const ok=count(x=>x.ok),low=count(x=>x.low),fixed=count(x=>x.low&&x.r&&!x.ok);
    const certain=truth.filter(r=>!r.uncertain).length;
    return {list,missing,partial,total:truth.length,n:pred.length,extra:pred.length-matches.size,
      ok,low,fixed,highWrong:count(x=>!x.low&&x.r&&!x.ok),certain,certainOk:count(x=>x.ok&&!x.r.uncertain),
      scoreOk:count(({p,r})=>r&&p.game===r.game&&p.a===r.a&&p.b===r.b)};
  }
  return {hash,fingerprint,manifest,category,titles,freeze,compare};
})();
if(typeof module!=='undefined')module.exports=Validation;
