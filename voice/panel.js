function voicePanel({app,ready,play,stop,select,switchTo,warn}) {
  const {current,source,video,$}=app;
  const ui=name=>$('voice-'+name);
  const say=msg=>ui('state').textContent=msg;
  let profile,job,base,candidate,session;
  const format=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
  function db(action,value){
    return new Promise((resolve,reject)=>{
      const req=indexedDB.open('tt-local-voice',1);
      req.onupgradeneeded=()=>req.result.createObjectStore('profiles');
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>{
        const idb=req.result;
        const tx=idb.transaction('profiles',action==='get'?'readonly':'readwrite');
        const profiles=tx.objectStore('profiles');
        const op=action==='put'?profiles.put(value,'active'):profiles[action]('active');
        tx.oncomplete=()=>{idb.close();resolve(op.result);};
        tx.onabort=()=>{idb.close();reject(tx.error);};
      };
    });
  }
  function updateProfile(){
    ui('profile').textContent=profile?'已載入本機辨識檔':'第一次使用請選取 .ttvoice 檔';
    ui('forget').hidden=!profile;
    ui('pick').textContent=profile?'更換辨識檔':'匯入辨識檔';
  }
  db('get').then(p=>{if(!profile){profile=p;updateProfile();}}).catch(()=>{});
  ui('pick').onclick=()=>ui('file').click();
  ui('file').onchange=async e=>{
    const file=e.target.files[0];e.target.value='';
    if(!file)return;
    try {
      if(file.size!==534940)throw Error('請選擇相容的 .ttvoice 辨識檔。');
      const bytes=await file.arrayBuffer();
      if(new TextDecoder().decode(bytes.slice(0,8))!=='TTSCORE1' ||
          !new Float32Array(bytes,8).every(x=>Number.isFinite(x)&&Math.abs(x)<1000))
        throw Error('這份辨識檔損壞或版本不相符。');
      profile=bytes;updateProfile();say('已載入，請確認首發和報分順序。');
      await db('put',bytes).catch(()=>say('這次可用，瀏覽器無法儲存辨識檔。'));
    }catch(e){say(e.message);}
  };
  ui('forget').onclick=async()=>{
    try{await db('delete');profile=null;updateProfile();say('已移除本機辨識檔。');}
    catch{say('瀏覽器無法移除儲存的辨識檔。');}
  };
  function running(on){
    for(const id of ['pick','forget','run','first','order','mode'])ui(id).disabled=on;
    ui('stop').hidden=ui('progress').hidden=!on;
  }
  function reset(){
    job?.worker?.terminate();job=null;running(false);
    candidate=null;ui('apply').hidden=true;
  }
  ui('stop').onclick=()=>{reset();say('已取消，原有逐分紀錄未變更。');};
  for(const id of ['first','order','mode'])ui(id).onchange=()=>{
    if(candidate){reset();say('設定已變更，請重新辨識。');}
  };
  // Decode locally and transfer only the downmixed samples to the worker.
  async function start(){
    if(job||warn())return;
    if(!ready())return say('請先載入對應的原始影片，再到這裡開始辨識。');
    if(!profile)return say('請先匯入本機的 .ttvoice 辨識檔。');
    const m=current(),meta=m.meta,file=source();
    if(meta.mode==='doubles'||+meta.game_to!==11||+meta.start_games_me||+meta.start_games_op)
      return say('請到比賽設定選擇單打、每局 11 分、從第一局開始。');
    if(file.size>1500000000)return say('影片過大，請先轉成 1.5 GB 以內的 MP4。');
    const opts={first_server:ui('first').value,best_of:+meta.best_of,order:ui('order').value};
    if(ui('mode').selectedIndex===1){
      if(!m.points.length)return say('尚無可沿用的逐分時間。');
      opts.times=m.points.map(({t_start,t_end})=>({t_start,t_end}));
    }
    reset();stop();video.pause();
    const task=job={m,file};
    const fail=e=>{
      if(job!==task)return;
      reset();say('辨識未完成。'+(e.message||e)+' 原紀錄未變更。');
    };
    running(true);say('正在本機解碼音軌，請保持分頁開啟。');ui('progress').value=1;
    try{
      const ac=new OfflineAudioContext(1,1,16000);
      const audio=await ac.decodeAudioData(await file.arrayBuffer());
      if(job!==task)return;
      if(audio.duration<3)throw Error('音軌太短。');
      const samples=new Float32Array(audio.length);
      for(let ch=0;ch<audio.numberOfChannels;ch++){
        const a=audio.getChannelData(ch);
        for(let i=0;i<a.length;i++)samples[i]+=a[i]/audio.numberOfChannels;
      }
      say('正在載入辨識引擎，首次約需下載 30 MB。');
      const worker=task.worker=new Worker('voice/recognize.js');
      worker.onerror=()=>fail(Error('無法啟動本機引擎，請從正式網站用桌面 Chrome 重試。'));
      worker.onmessage=({data})=>{
        if(job!==task)return;
        if(data.error)return fail(Error(data.error));
        if(data.percent){
          ui('progress').value=data.percent;
          say('偵測回合和報分中　'+Math.floor(data.percent)+'%');
          return;
        }
        try{
          if(file!==source() || m!==current())throw Error('已切換比賽。');
          const result=TableVoice.decode(data.raw,opts);
          const n=result.points.length;
          if(!n)throw Error('沒有辨識出回合。');
          const calls=result.points.filter(p=>p.auto.heard).length;
          reset();
          candidate={result,opts,raw:data.raw,m,file};
          say('建議計入 '+n+' 球，找到 '+calls+' 個疑似報分，另略過 '+result.skipped.length+' 段。分數可能有誤，請核對後再輸出。');
          ui('apply').hidden=false;
        }catch(e){fail(e);}
      };
      worker.postMessage({samples,profile},[samples.buffer]);
    }catch(e){fail(e);}
  }
  ui('run').onclick=start;
  ui('apply').onclick=()=>{
    if(warn()||!candidate)return;
    const {result,opts,m,file,raw}=candidate;
    if(current()!==m||file!==source()){reset();say('影片已變更，請重新辨識。');return;}
    const id='auto-'+crypto.randomUUID();
    const draft={schema:'tt-match/2',id,meta:{...m.meta,first_server:opts.first_server,
      title:(m.meta.title||file.name)+' · 自動草稿',note:'音訊試判，待人工核對。'},
      video:file.name,video_fp:app.videoFp(file),points:result.points,
      voice:{version:1,order:opts.order,skipped:result.skipped,sourceId:m.id}};
    session={id,opts,raw,original:m};
    reset();switchTo(draft);
    ui('box').open=false;
    select(0);
  };
  ui('return').onclick=()=>{if(session && !warn())switchTo(session.original);};
  function refresh(){
    const m=current();
    if(base!==m || (job&&job.file!==source()) || (candidate&&candidate.file!==source())){
      reset();base=m;
      ui('first').value=m.meta.first_server==='op'?'op':'me';
      ui('order').value=m.voice?.order==='fixed'?'fixed':'server';
      ui('mode').selectedIndex=0;
      say(m.voice?'自動草稿可先看「優先核對」，報分不清時請對照原片。':'原有逐分紀錄不會被覆寫。');
    }
    ui('mode').options[1].disabled=!m.points.length;
    ui('return').hidden=session?.id!==m.id;
    const skipped=Array.isArray(m.voice?.skipped)?m.voice.skipped:[];
    ui('skipped').hidden=!skipped.length;
    ui('other').replaceChildren();
    for(const item of skipped){
      if(!Number.isFinite(item?.t_end)||!Number.isFinite(item.t_start))continue;
      const btn=document.createElement('button');
      btn.className='btn small';btn.textContent='▶ '+format(item.t_end);
      btn.onclick=()=>play([{start:Math.max(0,item.t_start-1),end:item.t_end+4}]);
      ui('other').append(btn);
    }
  }
  function point(r,index){
    const m=current(),ev=r?.auto;
    ui('anchor').hidden=!(ev && session?.id===m.id);
    ui('clue').hidden=!ev;
    if(!ev)return;
    ui('clue').textContent=(Array.isArray(ev.heard)?'原音候選 '+ev.heard.join('、')+'（'+(ev.order==='me'?'我方':'對手')+'在前）':'未聽清報分')+
      '。計分依整段順序推算，請回聽確認。';
    ui('anchor').onclick=()=>{
      if(!session||session.id!==m.id||warn())return;
      const a=$('st-a').valueAsNumber,b=$('st-b').valueAsNumber;
      if(![a,b].every(x=>Number.isSafeInteger(x)&&x>=0)||a+b===0)return app.toast('請輸入球後比分。');
      try{
        const locks=m.points.map(p=>['confirmed','call'].includes(p.review?.kind)?p.review:null);
        locks[index]={game:r.game,a,b};
        const {points}=TableVoice.decode(session.raw,{...session.opts,first_server:m.meta.first_server,best_of:+m.meta.best_of,
          times:m.points.map(({t_start,t_end})=>({t_start,t_end})),locks});
        const changes=points.filter((p,i)=>p.winner!==m.points[i].winner);
        if(!confirm('以第 '+r.game+' 局 '+a+'–'+b+' 重新推算，共改判 '+changes.length+' 球。手動確認的其他比分會保留。要套用嗎？'))return;
        m.points=points.map((p,i)=>{
          const old=m.points[i];
          if(i!==index && locks[i])return old;
          if(i===index){p.review={...p.review,kind:'call',at:r.ev.at};delete p.unsure;}
          const changed=p.winner!==old.winner;
          const out={...old,...p,note:old.note,rally:old.rally,unsure:!!p.unsure,
            end_type:changed?null:old.end_type,reason:changed?null:old.reason};
          if(changed)delete out.by;
          return out;
        });
        $('st-filter').value='all';app.changed();select(index);
      }catch(e){app.toast(e.message);}
    };
  }
  return {refresh,point};
}
