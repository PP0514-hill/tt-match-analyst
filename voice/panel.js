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
  const aiBytes=TableVision.profileBytes+4*(PointAI.count+PointAI.size);
  const key='tt.flight.v1';
  let samples=[];
  function counts(){
    ui('count').textContent='本機 '+samples.length+' 球';
    ui('clear').hidden=!samples.length;
  }
  function save(next){
    samples=next;counts();
    try{localStorage.setItem(key,JSON.stringify({enabled:ui('learn').checked,samples}));}
    catch{ui('count').textContent+=' · 儲存失敗，僅本頁有效';}
  }
  try{
    const saved=JSON.parse(localStorage.getItem(key));
    samples=PointAI.clean(saved?.samples);
    ui('learn').checked=saved?.enabled===true;
  }catch{}
  counts();
  function learn(p,remove=false){
    const next=PointAI.update(samples,current().video_fp,p,!remove&&ui('learn').checked);
    if(next!==samples)save(next);
  }
  ui('learn').onchange=()=>{save(samples);reset();say('學習設定已更新，下一次辨識時生效。');};
  ui('clear').onclick=()=>{
    if(!confirm('清除這個瀏覽器的全部學習紀錄？已存的逐分資料不變。'))return;
    reset();save([]);say('已清除學習紀錄，下次辨識使用原始模型。');
  };
  function updateProfile(){
    const ai=profile?.byteLength===aiBytes,fusion=ai||profile?.byteLength===TableVision.profileBytes;
    for(const o of ui('engine').options)o.disabled=o.value==='ai'?!ai:!fusion&&o.value!=='audio';
    ui('engine').value=ai?'ai':fusion?'track':'audio';
    updateTip();
    ui('profile').textContent=profile?(ai?'已載入桌球 AI 辨識檔':fusion?'已載入影像與報分辨識檔':'已載入聲音辨識檔'):'第一次使用請選取 .ttvoice 檔';
    ui('forget').hidden=!profile;
    ui('pick').textContent=profile?'更換辨識檔':'匯入辨識檔';
  }
  function updateTip(){
    ui('tip').textContent=ui('engine').value==='ai'?
      '固定橫拍、白球藍桌、近左遠右。AI 以相鄰影格辨認白球，再依最後一拍、發球與報分判分。':
      ui('engine').value==='track'?
      '匯入 v15 辨識檔可啟用桌球 AI。白球、藍桌、橫拍，近端在左、遠端在右。建議固定鏡位 30 fps。球路追蹤較耗時，未看清時沿用影像與報分。':
      ui('engine').value==='fusion'?
      '適用固定鏡位、兩人分居畫面左右的比賽。以發球動作、輪發與換邊核對報分，無法確認每一球落點。':
      ui('engine').options[0].disabled?'匯入新版辨識檔可啟用影像交叉判讀。':'只使用音軌與計分規則，適用不同拍攝角度。';
  }
  db('get').then(p=>{if(!profile){profile=p;updateProfile();}}).catch(()=>{});
  ui('pick').onclick=()=>ui('file').click();
  ui('file').onchange=async e=>{
    const file=e.target.files[0];e.target.value='';
    if(!file)return;
    try {
      if(![TableVision.audioBytes,TableVision.profileBytes,aiBytes].includes(file.size))throw Error('請選擇相容的 .ttvoice 辨識檔。');
      const bytes=await file.arrayBuffer();
      if(new TextDecoder().decode(bytes.slice(0,8))!=='TTSCORE1' ||
          !new Float32Array(bytes,8).every(x=>Number.isFinite(x)&&Math.abs(x)<1000))
        throw Error('這份辨識檔損壞或版本不相符。');
      reset();profile=bytes;updateProfile();say('已載入，請確認首發和報分順序。');
      await db('put',bytes).catch(()=>say('這次可用，瀏覽器無法儲存辨識檔。'));
    }catch(e){say(e.message);}
  };
  ui('forget').onclick=async()=>{
    try{await db('delete');reset();profile=null;updateProfile();say('已移除本機辨識檔。');}
    catch{say('瀏覽器無法移除儲存的辨識檔。');}
  };
  function running(on){
    for(const id of ['pick','forget','run','first','order','mode','engine','learn','clear'])ui(id).disabled=on;
    ui('stop').hidden=ui('progress').hidden=!on;
  }
  function reset(){
    job?.controller.abort();job?.worker?.terminate();job=null;running(false);
    candidate=null;ui('apply').hidden=true;
  }
  ui('stop').onclick=()=>{reset();say('已取消，原有逐分紀錄未變更。');};
  for(const id of ['first','order','mode','engine'])ui(id).onchange=()=>{
    updateTip();
    if(candidate){reset();say('設定已變更，請重新辨識。');}
  };
  // Decode locally and transfer downmixed samples and optional motion features to the worker.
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
    const ai=ui('engine').value==='ai';
    const tracking=ai||ui('engine').value==='track',fusion=tracking||ui('engine').value==='fusion';
    const task=job={m,file,controller:new AbortController()};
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
      const pcm=new Float32Array(audio.length);
      for(let ch=0;ch<audio.numberOfChannels;ch++){
        const a=audio.getChannelData(ch);
        for(let i=0;i<a.length;i++)pcm[i]+=a[i]/audio.numberOfChannels;
      }
      let grid;
      if(fusion){
        say('正在本機讀取影像，偵測發球與回合。');
        let detector;
        if(ai){
          const model=new Float32Array(profile,TableVision.profileBytes);
          detector=PointAI.detector(model.subarray(0,PointAI.count));
          opts.ai=true;
          Object.assign(opts,PointAI.adapt(model.subarray(PointAI.count),ui('learn').checked?samples:[],app.videoFp(file)));
        }
        const sampler=tracking?TableBall.sampler(detector):null;
        grid=await TableVision.extract(file,task.controller.signal,fraction=>{
          if(job!==task)return;
          ui('progress').value=1+fraction*39;
          say((tracking?'追蹤白球與發球動作　':'讀取球桌兩側動作　')+Math.floor(fraction*100)+'%');
        },sampler);
        if(job!==task)return;
        if(sampler)opts.ball={frames:sampler.frames,edges:sampler.edges};
      }
      say('正在載入辨識引擎，首次約需下載 30 MB。');
      const worker=task.worker=new Worker('voice/recognize.js?v=15');
      worker.onerror=()=>fail(Error('無法啟動本機引擎，請從正式網站用桌面 Chrome 重試。'));
      worker.onmessage=({data})=>{
        if(job!==task)return;
        if(data.error)return fail(Error(data.error));
        if(data.percent){
          ui('progress').value=fusion?40+.6*data.percent:data.percent;
          say('偵測回合和報分中　'+Math.floor(data.percent)+'%');
          return;
        }
        try{
          if(file!==source() || m!==current())throw Error('已切換比賽。');
          if(fusion){
            if(!data.vision)throw Error('影像引擎未載入，請重新整理。');
            opts.vision=data.vision;
          }
          const result=TableVoice.decode(data.raw,opts);
          const n=result.points.length;
          if(!n)throw Error('沒有辨識出回合。');
          const calls=result.points.filter(p=>p.auto.heard).length;
          reset();
          candidate={result,opts,raw:data.raw,m,file};
          const conflicts=result.points.filter(p=>p.auto.view?.clear&&p.auto.view.left!==p.auto.view.expectedLeft).length;
          const tracked=result.points.filter(p=>p.auto.ball?.paths?.length).length;
          const ballMsg=tracking?(tracked?'追蹤到 '+tracked+' 球的部分球路。':'無法辨認桌面或白球，已改用影像與報分。'):'';
          say((opts.ai?'桌球 AI 已採用其他影片的 '+opts.examples+' 筆學習紀錄。':'')+ballMsg+(fusion?'交叉判讀完成，發球側不符 '+conflicts+' 球。':'')+'建議計入 '+n+' 球，找到 '+calls+' 個疑似報分，另略過 '+result.skipped.length+' 段。分數可能有誤，請核對後再輸出。');
          ui('apply').hidden=false;
        }catch(e){fail(e);}
      };
      worker.postMessage({samples:pcm,profile:profile.slice(0,TableVision.profileBytes),grid},grid?[pcm.buffer,grid.buffer]:[pcm.buffer]);
    }catch(e){fail(e);}
  }
  ui('run').onclick=start;
  ui('apply').onclick=()=>{
    if(warn()||!candidate)return;
    const {result,opts,m,file,raw}=candidate;
    if(current()!==m||file!==source()){reset();say('影片已變更，請重新辨識。');return;}
    const id='auto-'+crypto.randomUUID();
    const draft={schema:'tt-match/2',id,meta:{...m.meta,first_server:opts.first_server,
      title:(m.meta.title||file.name)+' · 自動草稿',note:opts.ball?'球路、動作與報分試判，待人工核對。':opts.vision?'影像、報分與規則交叉試判，待人工核對。':'音訊試判，待人工核對。'},
      video:file.name,video_fp:app.videoFp(file),points:result.points,
      voice:{version:opts.ai?4:opts.ball?3:opts.vision?2:1,examples:opts.examples,engine:opts.ai?'ai':opts.ball?'track':opts.vision?'fusion':'audio',order:opts.order,skipped:result.skipped,sourceId:m.id}};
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
      say(m.voice?'自動草稿可先看「智慧核對」，報分不清時請對照原片。':'原有逐分紀錄不會被覆寫。');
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
    const view=ev.view;
    const side=left=>left?'左側':'右側';
    const clue=!view?'':!view.clear?'未看清發球側。':
      '影像推測'+side(view.left)+'發球，'+(view.left===view.expectedLeft?'符合試判輪發。':
      '試判輪發為'+side(view.expectedLeft)+'，請檢查前後有無漏球或重發。');
    const f=ev.flight;
    const model=f?'末拍模型'+(Math.abs(f.left)<.35?'無明顯傾向':((f.left>0)===f.meLeft?'偏向我方得分':'偏向對手得分'))+'。':'';
    ui('clue').textContent=model+clue+(Array.isArray(ev.heard)?'原音候選 '+ev.heard.join('、')+'（'+(ev.order==='me'?'我方':'對手')+'在前）':'未聽清報分')+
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
  return {refresh,point,learn};
}
