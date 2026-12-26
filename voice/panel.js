function voicePanel({app,ready,play,stop,select,switchTo,warn,afterStructureEdit,recoverSkipped}) {
  const {current,source,video,$}=app;
  const ui=name=>$('voice-'+name);
  const say=msg=>ui('state').textContent=msg;
  let profile,job,base,candidate,session,hasDecision=false,hasExchange=false,hasFinish=false,hasTime=false,hasVenueModel=false;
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
  const zhBytes=aiBytes+4*Mandarin.count;
  const proBytes=zhBytes+4*(Mandarin.count+Strike.size);
  const actionBytes=proBytes+4*(Swing.count+Recovery.size);
  let card=null;
  function drawCard(){
    if(!card)return;
    const c=ui('crop'),ctx=c.getContext('2d');
    ctx.drawImage(video,0,0,c.width,c.height);
    const {x,y,width:w}=card;
    ctx.strokeStyle='#ffcc53';ctx.lineWidth=1.5;
    ctx.strokeRect(x-w/2,y-w/4,w,w/2);
    ctx.beginPath();ctx.moveTo(x,y-w/4);ctx.lineTo(x,y+w/4);ctx.stroke();
    if(candidate){reset();say('分牌位置已更改，請重新辨識。');}
  }
  ui('cardSnap').onclick=()=>{
    if(!ready())return say('請先載入原片。');
    stop();video.pause();
    card??={x:480,y:220,width:+ui('cardWidth').value};
    drawCard();
  };
  ui('crop').onclick=e=>{
    if(!card||job)return;
    const r=e.currentTarget.getBoundingClientRect();
    card.x=Math.round((e.clientX-r.left)*960/r.width);
    card.y=Math.round((e.clientY-r.top)*540/r.height);drawCard();
  };
  ui('crop').onkeydown=e=>{
    if(!card||job||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;
    e.preventDefault();e.stopPropagation();
    card.x+=(e.key==='ArrowRight')-(e.key==='ArrowLeft');
    card.y+=(e.key==='ArrowDown')-(e.key==='ArrowUp');drawCard();
  };
  ui('cardWidth').oninput=()=>{if(card&&!job){card.width=+ui('cardWidth').value;drawCard();}};
  for(const id of ['cards','judge','profileSide','multi'])ui(id).addEventListener('change',()=>{
    if(ui(id).checked){
      for(const name of ['cards','judge','profileSide','multi'])
        if(id!==name&&!(['multi','judge'].includes(id)&&['multi','judge'].includes(name)))ui(name).checked=false;
      if(id==='judge')ui('multi').checked=true;
    }else if(id==='multi')ui('judge').checked=false;
    ui('orientation').hidden=!ui('profileSide').checked&&!ui('judge').checked&&!ui('cards').checked;
    ui('cardSetup').hidden=!ui('cards').checked;
    if(!ui('cardSetup').hidden)ui('cardSnap').click();
  });
  let calibratedFile=null,offset=null,still=null,judgeFile=null;
  function position(value){
    if(job)return;
    offset=value;
    ui('offset').textContent=value?'已校正 · 水平 '+value.x+'，垂直 '+value.y:'原始鏡位';
    if(candidate){reset();say('鏡位已變更，請重新辨識。');}
    const c=ui('preview'),ctx=c.getContext('2d');
    if(!still)return;
    ctx.putImageData(still,0,0);
    if(value){
      ctx.beginPath();ctx.arc(550-value.x,360-value.y,12,0,2*Math.PI);
      ctx.lineWidth=5;ctx.strokeStyle='#ffd656';ctx.stroke();
    }
  }
  ui('capture').onclick=()=>{
    if(!ready())return say('請先載入原片。');
    stop();video.pause();
    const c=ui('preview'),ctx=c.getContext('2d');
    ctx.drawImage(video,0,0,c.width,c.height);
    still=ctx.getImageData(0,0,c.width,c.height);calibratedFile=source();
    c.hidden=false;position(offset);
  };
  ui('preview').onclick=e=>{
    if(job||calibratedFile!==source()||!still)return;
    const rect=ui('preview').getBoundingClientRect();
    const x=550-Math.round((e.clientX-rect.left)*960/rect.width);
    const y=360-Math.round((e.clientY-rect.top)*540/rect.height);
    if(Math.abs(x)>240||Math.abs(y)>160)return say('位置超出支援範圍，請選靠近鏡頭的桌角。');
    position({x,y});
  };
  ui('center').onclick=()=>position(null);
  const blind=()=>ui('engine').value==='action'&&ui('blind').checked;
  const venues=VenueBall.panel({$,source,video,ready,stop,reset,current,blind});
  function lock(){
    venues.lock(!!job||blind()||!ui('learn').checked||!!current()?.voice?.audit||ui('engine').value!=='action');
    ui('validation').hidden=ui('engine').value!=='action';
    if(blind())ui('mode').selectedIndex=0;
    for(const id of ['mode','learn','train','speaker'])ui(id).disabled=!!job||blind();
  }
  const enhanced=()=>['pro','action'].includes(ui('engine').value);
  const speaker=()=>enhanced()?ui('speaker').value.trim():'';
  const key='tt.flight.v1';
  let samples=[],calls=[],finishes=[],boundaries=[];
  function counts(){
    const sources=new Set([...samples,...calls,...finishes,...boundaries].map(r=>r.key));
    ui('count').textContent=sources.size+' 支影片 · 起訖 '+boundaries.length+' 球 · 末拍 '+samples.length+' 球 · 側拍 '+finishes.length+' 球 · 報分 '+calls.length+' 筆';
    const pro=enhanced();
    ui('personal').hidden=!pro;
    if(pro&&profile){
      const id=Mandarin.tag(new Float32Array(profile,zhBytes,Mandarin.count));
      const n=calls.filter(r=>r.id===id&&(r.player||'')===speaker()).length;
      ui('count').textContent+=' · 目前代號 '+n+' 筆';
      const options=new Set(calls.map(r=>r.player).filter(Boolean));
      ui('speakers').replaceChildren(...Array.from(options,x=>new Option(x,x)));
    }
    ui('train').hidden=!ui('learn').checked||!profile||profile.byteLength<zhBytes||(!pro&&ui('engine').value!=='zh');
    ui('trainTimes').hidden=!ui('learn').checked||!session?.opts.boundaryCache||session.id!==current()?.id||
      !!current()?.voice?.audit||blind();
    ui('clear').hidden=!boundaries.length&&!samples.length&&!calls.length&&!finishes.length&&!venues.has();
  }
  function save(next){
    samples=next;counts();
    try{localStorage.setItem(key,JSON.stringify({enabled:ui('learn').checked,samples,calls,finishes,boundaries}));}
    catch{ui('count').textContent+=' · 儲存失敗，僅本頁有效';}
  }
  try{
    const saved=JSON.parse(localStorage.getItem(key));
    boundaries=Exchange.clean(saved?.boundaries);finishes=FinalStroke.clean(saved?.finishes);samples=PointAI.clean(saved?.samples);calls=Mandarin.clean(saved?.calls);
    ui('learn').checked=saved?.enabled===true;
  }catch{}
  counts();
  function learn(p,remove=false){
    if(current().voice?.audit||blind())return;
    const next=PointAI.update(samples,current().video_fp,p,!remove&&ui('learn').checked);
    const m=current(),a=p.auto;
    if(remove||!['confirmed','call'].includes(p.review?.kind))
      boundaries=boundaries.filter(r=>r.key!==Mandarin.source(m.video_fp)||r.ms!==Math.round(p.t_end*1000));
    finishes=FinalStroke.update(finishes,m.video_fp,p,!remove&&ui('learn').checked);
    if(remove||p.review?.kind==='estimate'||a?.speech){
      const pair=!remove&&ui('learn').checked&&Math.abs(p.review?.at-a?.spokenAt)<1.2?
        Mandarin.target(p.review,m.meta.first_server,m.voice?.order):null;
      calls=Mandarin.update(calls,m.video_fp,p,pair,a?.speech,m.voice?.speechId,m.voice?.speaker||'');
    }
    save(next);
  }
  ui('learn').onchange=()=>{save(samples);reset();say('學習設定已更新，下一次辨識時生效。');};
  ui('clear').onclick=()=>{
    if(!confirm('清除這個瀏覽器的全部學習紀錄？已存的逐分資料不變。'))return;
    venues.clear();reset();calls=[];finishes=[];boundaries=[];save([]);say('已清除學習紀錄，下次辨識使用原始模型。');
  };
  function updateProfile(){
    const action=profile?.byteLength>=actionBytes,pro=action||profile?.byteLength===proBytes,zh=pro||profile?.byteLength===zhBytes,ai=zh||profile?.byteLength===aiBytes,fusion=ai||profile?.byteLength===TableVision.profileBytes;
    for(const o of ui('engine').options)o.disabled=o.value==='action'?!action:o.value==='pro'?!pro:o.value==='zh'?!zh:o.value==='ai'?!ai:!fusion&&o.value!=='audio';
    ui('engine').value=action?'action':pro?'pro':zh?'zh':ai?'ai':fusion?'track':'audio';
    updateTip();
    ui('profile').textContent=profile?(profile.byteLength>actionBytes?(hasDecision?'已載入 v28 回合分類與落點模型':hasExchange?'已載入 v27 · 換用 v28 可啟用回合分類':hasFinish?'已載入 v26 跨場地得分模型':hasTime?'已載入 v25 · 更換 v26 可啟用末拍判分':hasVenueModel?'已載入 v23 · 換用 v26 可啟用末拍判分':'跨場地判讀請更換 v26 辨識檔'):action?'已載入 v18 揮拍與球路辨識檔':pro?'已載入 v17 人聲與末拍辨識檔':zh?'已載入 v16 中文報分辨識檔':ai?'已載入桌球 AI 辨識檔':fusion?'已載入影像與報分辨識檔':'已載入聲音辨識檔'):'第一次使用請選取 .ttvoice 檔';
    ui('forget').hidden=!profile;
    ui('pick').textContent=profile?'更換辨識檔':'匯入辨識檔';
  }
  function updateTip(){
    lock();
    counts();
    const automatic=hasFinish&&ui('autoScene').checked&&!(calibratedFile===source()&&offset)&&!ui('multi').checked&&!ui('judge').checked&&!ui('cards').checked&&!ui('profileSide').checked;
    ui('autoScene').parentElement.hidden=!hasFinish;
    ui('orientation').hidden=!automatic&&!ui('profileSide').checked&&!ui('judge').checked&&!ui('cards').checked;
    const view=automatic?'自動辨識鏡位':ui('profileSide').checked?'無分牌側拍':ui('judge').checked?'多桌斜拍與裁判手勢':ui('multi').checked?'多桌斜拍':ui('cards').checked?'翻分牌':'一般斜拍';
    const detector=hasDecision&&!ui('cards').checked?'回合分類與末拍落點':hasExchange&&!ui('cards').checked?'逐幀追球與回合起訖':hasVenueModel&&view!=='一般斜拍'?'跨場地模型':'原鏡位模型';
    ui('tip').textContent=ui('engine').value==='action'?
      view+' · '+detector+'。'+(
      automatic?'側拍請設定開局位置。斜拍會結合聲音與影像。':ui('profileSide').checked?'側拍依球路判分，請核對短球與失誤。':ui('multi').checked?'追蹤前景球桌，排除鄰桌亮點與動作。':ui('cards').checked?'請確認左牌對應左側球員，換局時需特別核對。':'固定橫拍，近端在左、遠端在右。'):
      enhanced()?
      '建議固定橫拍，白球藍桌、近左遠右。會比對原音、降噪人聲與末拍，耗時較長。多人重疊仍可能聽錯。':
      ui('engine').value==='zh'?
      '適用固定橫拍、白球藍桌、近左遠右。整片模式會另查重發與漏球。報分不清時仍需回聽。':
      ui('engine').value==='ai'?
      '匯入 v16 辨識檔可啟用中文報分與漏球檢查。AI 以相鄰影格辨認白球，再依最後一拍、發球與報分判分。':
      ui('engine').value==='track'?
      '匯入 v15 辨識檔可啟用桌球 AI。白球、藍桌、橫拍，近端在左、遠端在右。建議固定鏡位 30 fps。球路追蹤較耗時，未看清時沿用影像與報分。':
      ui('engine').value==='fusion'?
      '適用固定鏡位、兩人分居畫面左右的比賽。以發球動作、輪發與換邊核對報分，無法確認每一球落點。':
      ui('engine').options[0].disabled?'匯入新版辨識檔可啟用影像交叉判讀。':'只使用音軌與計分規則，適用不同拍攝角度。';
  }
  db('get').then(async p=>{
    const data=p?.byteLength>actionBytes?await Validation.manifest(p,actionBytes):null;
    if(!profile){hasDecision=!!data?.decision;hasExchange=!!data?.exchange;hasFinish=!!data?.finishWeights;hasTime=!!data?.sequence;hasVenueModel=!!data?.weights;profile=p;updateProfile();}
  }).catch(()=>say('請重新匯入本機辨識檔。'));
  ui('pick').onclick=()=>ui('file').click();
  ui('file').onchange=async e=>{
    const file=e.target.files[0];e.target.value='';
    if(!file)return;
    try {
      if(!(file.size>actionBytes&&file.size<=actionBytes+98304)&&![TableVision.audioBytes,TableVision.profileBytes,aiBytes,zhBytes,proBytes,actionBytes].includes(file.size))throw Error('請選擇相容的 .ttvoice 辨識檔。');
      const bytes=await file.arrayBuffer();
      if(new TextDecoder().decode(bytes.slice(0,8))!=='TTSCORE1' ||
          !new Float32Array(bytes,8,(Math.min(bytes.byteLength,actionBytes)-8)/4).every(x=>Number.isFinite(x)&&Math.abs(x)<1000))
        throw Error('這份辨識檔損壞或版本不相符。');
      const info=bytes.byteLength>actionBytes?await Validation.manifest(bytes,actionBytes):null;
      hasDecision=!!info?.decision;hasExchange=!!info?.exchange;hasFinish=!!info?.finishWeights;hasTime=!!info?.sequence;hasVenueModel=!!info?.weights;
      reset();profile=bytes;updateProfile();say('已載入，請確認首發和報分順序。');
      await db('put',bytes).catch(()=>say('這次可用，瀏覽器無法儲存辨識檔。'));
    }catch(e){say(e.message);}
  };
  ui('forget').onclick=async()=>{
    try{await db('delete');reset();profile=null;hasDecision=hasExchange=hasFinish=hasTime=hasVenueModel=false;updateProfile();say('已移除本機辨識檔。');}
    catch{say('瀏覽器無法移除儲存的辨識檔。');}
  };
  function running(on){
    for(const id of ['autoScene','pose','cards','cardSnap','cardWidth','judge','multi','profileSide','side','capture','center','blind','pick','forget','run','first','order','mode','engine','speaker','learn','clear','train','trainTimes'])ui(id).disabled=on;
    lock();
    ui('stop').hidden=ui('progress').hidden=!on;
  }
  function reset(){
    job?.controller.abort();job?.worker?.terminate();job=null;running(false);
    candidate=null;ui('apply').hidden=true;
  }
  ui('stop').onclick=()=>{reset();say('已取消，原有逐分紀錄未變更。');};
  for(const id of ['autoScene','pose','first','order','mode','engine','blind','cards','judge','multi','profileSide','side'])ui(id).onchange=()=>{
    updateTip();
    if(candidate){reset();say('設定已變更，請重新辨識。');}
  };
  ui('speaker').oninput=()=>{
    if(candidate){reset();say('報分者已變更，請重新辨識。');}
    counts();
  };
  // Decode locally and transfer downmixed samples and optional motion features to the worker.
  async function start(training=false){
    if(job||warn())return;
    if(!ready())return say('請先載入對應的原始影片，再到這裡開始辨識。');
    if(!profile)return say('請先匯入本機的 .ttvoice 辨識檔。');
    const m=current(),meta=m.meta,file=source();
    if(meta.mode==='doubles'||+meta.game_to!==11||+meta.start_games_me||+meta.start_games_op)
      return say('請到比賽設定選擇單打、每局 11 分、從第一局開始。');
    if(file.size>1500000000)return say('影片過大，請先轉成 1.5 GB 以內的 MP4。');
    const opts={first_server:ui('first').value,best_of:+meta.best_of,order:ui('order').value};
    const isolated=blind();
    if(!training&&ui('engine').value==='action'){
      opts.trace=true;
      opts.profileSide=ui('profileSide').checked;opts.multi=ui('multi').checked;
      if(opts.profileSide||ui('judge').checked||ui('cards').checked)opts.judgeSide=ui('side').value;
      if(ui('cards').checked){
        if(!card||card.x<card.width/2||card.x>960-card.width/2||card.y<card.width/4||card.y>540-card.width/4)
          return say('請先擷取畫面，點選兩個分數的中間。');
        opts.card={...card};
      }
      if(!opts.profileSide&&!opts.card&&calibratedFile===file&&offset)opts.offset=offset;
    }
    if(training&&(isolated||m.voice?.audit))return say('驗證草稿不參與學習。');
    const enhance=enhanced();
    if(enhance)opts.speaker=isolated?'':speaker();
    const zh=enhance||training||ui('engine').value==='zh';
    let labels;
    if(training){
      if(profile.byteLength<zhBytes||!ui('learn').checked)return say('請先載入 v16 以上 辨識檔，並開啟跨場持續學習。');
      const state=TTReview.inspect(m,app.deriveFor(m));
      if(state.error||state.timing||state.conflicts)return say('請先核對比分衝突與時間。');
      labels=state.rows.filter(r=>r.ev.kind==='call'&&!r.unsure&&Number.isFinite(r.ev.at)&&
        r.ev.at>=r.t_end&&r.ev.at<Math.min(video.duration,state.rows[r.i+1]?.t_end??Infinity)&&
        Mandarin.target(r.ev,opts.first_server,opts.order));
      if(!labels.length)return say('沒有含時間的已核對報分。請先重聽並套用報分，暫估與自動草稿不會加入。');
      if(!confirm('使用本場 '+labels.length+' 筆已核對報分重新訓練？請確認首發與報分順序。只在本機保存數值特徵，本場的報分樣本將整批更新。'))return;
    }else if(!isolated&&ui('mode').selectedIndex===1){
      if(!m.points.length)return say('尚無可沿用的逐分時間。');
      opts.times=m.points.map(({t_start,t_end})=>({t_start,t_end}));
    }
    reset();stop();video.pause();
    const ai=zh||ui('engine').value==='ai';
    const tracking=ai||ui('engine').value==='track',fusion=!training&&(tracking||ui('engine').value==='fusion');
    const task=job={m,file,controller:new AbortController()};
    const fail=e=>{
      if(job!==task)return;
      reset();say('辨識未完成。'+(e.message||e)+' 原紀錄未變更。');
    };
    running(true);say('正在本機解碼音軌，請保持分頁開啟。');ui('progress').value=1;
    try{
      let auditMeta;
      let record;
      if(opts.trace){
        record=await Validation.manifest(profile,actionBytes);
        if(job!==task)return;
        if(record.finishWeights&&ui('autoScene').checked&&!opts.card&&!opts.multi&&!opts.judgeSide&&!opts.offset&&!opts.times){
          say('定位主桌，檢查鏡位…');
          const table=await MatchScene.probe(file,task.controller.signal);
          if(job!==task)return;
          if(table){opts.profileSide=true;opts.judgeSide=ui('side').value;opts.detected=table;}
        }
        opts.objects={proposals:0,positive:0,detector:record.detector,sites:0};
      }
      if(opts.profileSide&&record?.finishWeights&&!opts.times){
        const model=FinalStroke.adapt(record.finishWeights,!isolated&&ui('learn').checked?finishes:[],app.videoFp(file));
        opts.finishWeights=model.weights;
        opts.objects.finish={digest:record.finishDigest,adapted:model.n};
      }
      if(isolated){
        const key=await Validation.fingerprint(file),fp=app.videoFp(file);
        if(job!==task)return;
        const used=[...samples,...calls,...finishes,...boundaries].some(r=>r.key===Mandarin.source(fp));
        const {finishWeights,...metadata}=opts;
        auditMeta={...metadata,fp,key,model:record.model,category:Validation.category(record,key,used)};
      }
      const ac=new OfflineAudioContext(1,1,16000);
      let audio;
      try{audio=await ac.decodeAudioData(await file.arrayBuffer());}
      catch(error){
        if(!opts.trace||error.name!=='EncodingError')throw error;
        opts.silent=true;
      }
      if(job!==task)return;
      if(audio&&audio.duration<3)throw Error('音軌太短。');
      const pcm=new Float32Array(audio?.length||0);
      for(let ch=0;ch<(audio?.numberOfChannels||0);ch++){
        const a=audio.getChannelData(ch);
        for(let i=0;i<a.length;i++)pcm[i]+=a[i]/audio.numberOfChannels;
      }
      let side=null;
      if(enhance&&audio?.numberOfChannels===2){
        const right=audio.getChannelData(1);
        side=audio.getChannelData(0).map((v,i)=>(v-right[i])*.5);
      }
      let grid;
      if(fusion){
        say('正在本機讀取影像，偵測發球與回合。');
        let detector;
        if(ai){
          const model=new Float32Array(profile,TableVision.profileBytes,PointAI.count+PointAI.size);
          detector=PointAI.detector(model.subarray(0,PointAI.count));
          opts.ai=true;
          Object.assign(opts,PointAI.adapt(model.subarray(PointAI.count),!isolated&&ui('learn').checked?samples:[],app.videoFp(file)));
        }
        const motion=ui('engine').value==='action'?[]:null;
        const capture=motion?(t,rgb,prev)=>motion.push([Math.fround(t),Swing.sample(rgb,prev)]):null;
        const manual=!!opts.offset;
        if(opts.trace&&!manual)opts.offset={x:0,y:0};
        const cards=opts.card?Rally.reader(opts.card):null;
        if(opts.trace){
          // The motion and terminal models for the original oblique view
          // were fitted to the original detector's score distribution.
          // Use the cross-venue head only on explicitly selected new views.
          const extra=record.weights&&(opts.judgeSide||opts.multi)?PointAI.detector(record.weights):null;
          if(!extra)delete opts.objects.detector;
          opts.objects.view=(cards||opts.profileSide)?'side':opts.multi?'arena':'oblique';
          const local=!isolated&&ui('learn').checked?venues.get(await Validation.fingerprint(file)):null;
          if(job!==task)return;
          opts.objects.sites=local?.sites||0;
          detector=VenueBall.combine(detector,extra,local,!!cards||opts.profileSide,opts.objects);
        }
        if(record?.sequence){
          const baseDetector=detector;
          detector=(p,x)=>{p.feature=TemporalBall.sample(p,x);baseDetector?.(p,x);};
        }
        const monitor=opts.profileSide?{read(){},keep:()=>true,motion:()=>true,finish:()=>({mode:'side',signals:[]})}:cards?{read:cards.read,keep:()=>true,motion:()=>true,
          finish:()=>({mode:'board',judge:false,signals:cards.finish()})}:
          opts.trace?Court.monitor(opts.offset,manual,!!opts.judgeSide,opts.multi):null;
        const native=!!record?.exchange&&!opts.times&&!cards;
        const sampler=tracking?TableBall.sampler(detector,capture,opts.offset,monitor,!!cards||opts.profileSide,opts.profileSide,native):null;
        grid=await TableVision.extract(file,task.controller.signal,fraction=>{
          if(job!==task)return;
          ui('progress').value=1+fraction*39;
          say((native?'逐幀追球　':tracking?'追蹤白球與發球動作　':'讀取球桌兩側動作　')+Math.floor(fraction*100)+'%');
        },sampler,opts.offset,monitor);
        if(monitor){
          opts.court=monitor.finish();
          if(auditMeta)Object.assign(auditMeta,{court:opts.court,offset:opts.offset,silent:opts.silent,stage:17});
        }
        if(job!==task)return;
        if(motion){
          opts.swing=Swing.infer(motion,new Float32Array(profile,proBytes,Swing.count));
          opts.sweight=new Float32Array(profile,proBytes+4*Swing.count,Recovery.size);
          opts.shifts=ScoreTrace.balance(opts.swing);
          if(auditMeta)auditMeta.shifts=opts.shifts;
          motion.length=0;
        }
        if(sampler)opts.ball={frames:sampler.frames,edges:sampler.edges,fast:opts.trace,side:!!cards||opts.profileSide,center:opts.card?.x};
        if(record?.sequence&&sampler){
          opts.objects.temporal=TemporalBall.refine(sampler.frames,record.sequence,opts.objects.view);
          if(auditMeta)auditMeta.temporal=record.temporal;
        }
        if(opts.profileSide){
          opts.ball.surface=opts.court.surface=sampler.table()||(opts.detected?{...opts.detected,m:0}:null);
          if(opts.detected)opts.court.automatic=true;
        }
        if(native&&sampler){
          say('分析發球、連續回擊與回合結束…');
          await new Promise(resolve=>setTimeout(resolve,0));
          if(job!==task)return;
          const key=Mandarin.source(app.videoFp(file)),id=record.exchangeDigest;
          const local=!isolated&&ui('learn').checked&&key;
          const model=Exchange.adapt(record.exchange,local?boundaries:[],key,id);
          if(!isolated&&key)opts.boundaryCache={key,id};
          opts.exchange=Exchange.analyse(grid,opts.ball,model.w,sampler.decoded(),opts.boundaryCache);
          opts.exchange.stats.adapted=model.n;
          if(record.decision){
            opts.decision=record.decision;
            opts.objects.decision={digest:record.decisionDigest};
            if(auditMeta)Object.assign(auditMeta,{stage:18,decision:record.decisionDigest});
          }
          opts.objects.exchange={...opts.exchange.stats,digest:record.exchangeDigest};
          if(auditMeta)auditMeta.exchange=record.exchangeDigest;
        }
        if(opts.trace)opts.court.table=MatchScene.anchor(opts.court,opts.offset);
        if(cards&&opts.court.signals.length===0)throw Error('找不到翻分，請檢查框選位置及白色分牌。');
      }
      say(opts.silent?'無可用音軌，正在分析畫面。':'正在載入辨識引擎，首次約需下載 30 MB。');
      const worker=task.worker=opts.silent?{terminate(){}}:new Worker('voice/recognize.js?v=28');
      worker.onerror=()=>fail(Error('無法啟動本機引擎，請從正式網站用桌面 Chrome 重試。'));
      worker.onmessage=async({data})=>{
        if(job!==task)return;
        if(data.error)return fail(Error(data.error));
        if(data.percent){
          ui('progress').value=fusion?40+(opts.trace&&ui('pose').checked ? .5 : .6)*data.percent:data.percent;
          say(data.phase+'中　'+Math.floor(data.percent)+'%');
          return;
        }
        try{
          if(file!==source() || m!==current())throw Error('已切換比賽。');
          if(zh&&!opts.silent){
            const weights=new Float32Array(profile,enhance?zhBytes:aiBytes,Mandarin.count),id=Mandarin.tag(weights);
            const signal=enhance?data.clear?.speech:data.speech;
            if(!signal?.length||signal.length%456||!signal.every(Number.isFinite))throw Error('中文報分特徵不完整。');
            if(training){
              const fp=app.videoFp(file);
              const check=TTReview.inspect(m,app.deriveFor(m));
              if(check.conflicts||check.error||check.timing||labels.some(r=>{
                const q=check.rows[r.i];
                return !q||q.unsure||q.t_end!==r.t_end||q.ev.at!==r.ev.at||q.ev.kind!=='call'||q.ev.a!==r.ev.a||q.ev.b!==r.ev.b;
              }))throw Error('核對資料已變動，請重新學習。');
              let next=calls.filter(c=>c.key!==Mandarin.source(fp));
              for(const r of labels){
                const codes=Mandarin.classify(signal,weights,r.ev.at-.37).codes;
                next=Mandarin.update(next,fp,r,Mandarin.target(r.ev,opts.first_server,opts.order),codes,id,opts.speaker);
              }
              calls=next;save(samples);reset();
              return say('已處理 '+labels.length+' 筆報分，下次分析其他影片將重新訓練。本場紀錄不變。');
            }
            const model=Mandarin.fit(!isolated&&ui('learn').checked?calls:[],app.videoFp(file),id,opts.speaker);
            const classify=t=>model.apply(Mandarin.classify(signal,weights,t));
            if(enhance){
              const baseWeights=new Float32Array(profile,aiBytes,Mandarin.count);
              opts.zh=t=>Mandarin.classify(data.speech,baseWeights,t);
              opts.clear={call:classify,raw:data.clear.raw,pcm:data.clear.pcm};
              opts.impact=data.impact;
              opts.racket=new Float32Array(profile,zhBytes+4*Mandarin.count,Strike.size);
            }else opts.zh=classify;
            opts.speechId=id;opts.callCount=model.count;
          }
          if(fusion){
            if(!data.vision)throw Error('影像引擎未載入，請重新整理。');
            opts.vision=data.vision;
          }
          const result=Confidence.evaluate(TableVoice.decode,data.raw,opts);
          if(opts.exchange){
            Exchange.annotate(result,opts.exchange,opts.objects.exchange);
            if(opts.decision){
              Object.assign(opts.objects.decision,Decision.annotate(result,opts));
              delete opts.decision;
            }
            Confidence.sequence(result.points);
            // Keep the per-point evidence in the draft, release full-video tracks.
            delete opts.exchange;
          }
          if(opts.objects?.temporal)opts.objects.temporal.relinked=TemporalBall.attach(result.points,opts.ball.frames);
          const n=result.points.length;
          if(!n&&!result.skipped.length)throw Error(opts.card?'找不到與球路相符的翻分，請檢查框選位置。':'沒有辨識出回合。');
          if(opts.trace&&ui('pose').checked){
            const phase='分析骨架與揮拍';
            say(phase+'…');
            try{
              opts.pose=await StrokePose.inspect(file,result,task.controller.signal,f=>{
                if(job===task){ui('progress').value=90+9*f;say(phase+' '+Math.round(f*100)+'%');}
              },opts.card?.x||opts.court.table?.x||480,opts.court.table,opts.court.anchors);
            }catch(error){
              if(job!==task)return;
              throw Error('骨架模型未完成，請重新整理，或取消勾選「骨架與揮拍」再試。'+error.message);
            }
            if(job!==task)return;
            Confidence.sequence(result.points);
            if(auditMeta)auditMeta.pose=opts.pose;
          }
          const heardCount=result.points.filter(p=>p.auto.heard).length;
          const audit=isolated?await Validation.freeze(auditMeta,result):undefined;
          if(job!==task)return;
          reset();
          candidate={audit,result,opts,raw:data.raw,m,file};
          say((audit?Validation.titles[audit.data.category]+' · ':'')+'建議計入 '+n+' 球，疑似報分 '+heardCount+' 次，另查 '+(result.skipped.length+(result.quality?.unpaired||0))+' 段。'+
            (opts.objects?.exchange?'逐幀分析 '+opts.objects.exchange.decoded+' 幀，補回 '+opts.objects.exchange.rescued+' 球。':'')+(opts.pose?'雙方同框 '+opts.pose.pairs+'／'+opts.pose.frames+' 幀。':'')+
            (opts.objects?.finish?'末拍失誤線索 '+result.points.filter(p=>p.auto.terminal?.fault).length+' 球。'+(opts.objects.finish.adapted?'另參考 '+opts.objects.finish.adapted+' 筆跨場修正。':''):'')+(opts.court?Court.describe(opts.court,result.quality):'')+(opts.silent?'無音軌，僅用畫面。':'')+(result.quality?.risky&&!result.quality?.partialSupport?'請逐球核對。':'請核對後再輸出。'));
          ui('apply').hidden=false;
        }catch(e){fail(e);}
      };
      if(opts.silent){
        const vision=TableVision.infer(grid,new Float32Array(profile,TableVision.audioBytes,(TableVision.profileBytes-TableVision.audioBytes)/4));
        const raw=new Float32Array(vision.length*37);
        for(let i=0;i<raw.length;i+=37)raw[i+22]=raw[i+23]=raw[i+36]=-20;
        await worker.onmessage({data:{vision,raw}});
        return;
      }
      worker.postMessage({samples:pcm,mandarin:zh,enhance,side,profile:profile.slice(0,TableVision.profileBytes),grid},[pcm,grid,side].filter(Boolean).map(a=>a.buffer));
    }catch(e){fail(e);}
  }
  ui('run').onclick=()=>start();
  ui('train').onclick=()=>start(true);
  ui('trainTimes').onclick=()=>{
    const m=current(),cache=session?.opts.boundaryCache;
    if(job||!cache||session.id!==m.id||m.voice?.audit||blind()||!ui('learn').checked)return;
    const state=TTReview.inspect(m,app.deriveFor(m));
    if(state.error||state.timing||state.conflicts)return say('請先排除時間或比分衝突。');
    const next=Exchange.trainTimes(boundaries,m.points,cache);
    if(!next.saved)return say('請先核對回合起訖並確認得分。');
    if(!confirm('已核對這 '+next.saved+' 球的發球和結束時間？將更新本場的起訖樣本，僅供其他影片使用。'))return;
    boundaries=next.rows;
    save(samples);reset();say('已加入 '+next.saved+' 筆起訖。其他影片合計六筆後，會微調回合模型。');
  };
  ui('apply').onclick=()=>{
    if(warn()||!candidate)return;
    const {result,opts,m,file,raw}=candidate;
    if(current()!==m||file!==source()||+m.meta.best_of!==opts.best_of){reset();say('影片或賽制已變更，請重新辨識。');return;}
    const id='auto-'+crypto.randomUUID();
    const draft={schema:'tt-match/2',id,meta:{...m.meta,first_server:opts.first_server,
      title:(m.meta.title||file.name)+' · 自動草稿',note:opts.ball?opts.silent?'無音軌，影像試判待核對。':'球路、動作與報分試判，待人工核對。':opts.vision?'影像、報分與規則交叉試判，待人工核對。':'音訊試判，待人工核對。'},
      video:file.name,video_fp:app.videoFp(file),points:result.points,
      voice:{pose:opts.pose,objects:opts.objects,silent:opts.silent,court:opts.court,audit:candidate.audit,quality:result.quality,shifts:opts.shifts,offset:opts.offset,speechId:opts.speechId,callCount:opts.callCount,speaker:opts.speaker,version:opts.swing?9:opts.clear?6:opts.zh?5:opts.ai?4:opts.ball?3:opts.vision?2:1,examples:opts.examples,engine:opts.swing?'action':opts.clear?'pro':opts.zh?'zh':opts.ai?'ai':opts.ball?'track':opts.vision?'fusion':'audio',order:opts.order,skipped:result.skipped,sourceId:m.id}};
    session={id,opts,raw,original:m,file};
    reset();switchTo(draft);
    ui('box').open=false;
    select(0);
  };
  ui('return').onclick=()=>{if(session && !warn())switchTo(session.original);};
  function refresh(){
    const m=current();
    lock();
    if(judgeFile!==source()){
      judgeFile=source();card=null;ui('cards').checked=false;ui('cardSetup').hidden=true;ui('judge').checked=ui('multi').checked=ui('profileSide').checked=false;ui('orientation').hidden=true;updateTip();
    }
    if(calibratedFile&&calibratedFile!==source()){
      still=offset=calibratedFile=null;ui('preview').hidden=true;ui('preview').width=960;ui('offset').textContent='原始鏡位';
    }
    if(session&&session.file!==source()){hush();session=null;}
    if(base!==m || (job&&job.file!==source()) || (candidate&&candidate.file!==source())){
      hush();reset();base=m;
      ui('speaker').value=typeof m.voice?.speaker==='string'?m.voice.speaker.slice(0,40):'';
      counts();
      ui('first').value=m.meta.first_server==='op'?'op':'me';
      ui('order').value=m.voice?.order==='fixed'?'fixed':'server';
      ui('mode').selectedIndex=0;
      say(m.voice?'自動草稿可先看「信心核對」，報分不清時請對照原片。':'原有逐分紀錄不會被覆寫。');
    }
    ui('mode').options[1].disabled=!m.points.length;
    ui('return').hidden=session?.id!==m.id;
    const skipped=Array.isArray(m.voice?.skipped)?m.voice.skipped:[];
    const cues=m.voice?.court?.signals;
    const unpaired=Array.isArray(cues)?cues.filter(s=>Number.isFinite(s?.at)&&!m.points.some(p=>p.auto?.gesture?.at===s.at)):[];
    ui('unpaired').hidden=!unpaired.length;
    ui('unassigned').replaceChildren();
    for(const sign of unpaired){
      const button=document.createElement('button');
      button.className='btn small';
      button.textContent='▶ '+format(sign.at)+' 疑似'+(sign.side==='left'?'左':'右')+'側得分';
      button.onclick=()=>{if(!warn())play([{start:Math.max(0,sign.at-3),end:sign.at+1}],.5);};
      ui('unassigned').append(button);
    }
    const events=[];
    for(const p of skipped){
      if(!Number.isFinite(p?.t_start)||!Number.isFinite(p.t_end))continue;
      if(p.event==='repeat'||p.event==='missing'||p.event==='manualLet')
        events.push({p,label:p.event==='manualLet'?'已標重發 · 未計分':p.event==='repeat'?'疑似重發 · 未計分':'可能漏記 · 未計分'});
    }
    for(const [i,p] of m.points.entries()){
      if(!p.unsure||!Number.isFinite(p.t_end))continue;
      if(p.auto?.event==='recovered'||p.auto?.event==='repeat')
        events.push({p,i,label:p.auto.event==='repeat'?'疑似重發 · 已計分':'補入短回合 · 已計分'});
    }
    ui('events').hidden=!events.length;
    ui('eventTitle').textContent='重發與漏球檢查 · '+events.length+' 段';
    ui('eventList').replaceChildren();
    for(const {p,i,label} of events.sort((a,b)=>a.p.t_end-b.p.t_end)){
      const row=document.createElement('div');row.className='row';
      const watch=document.createElement('button');watch.className='btn small';
      watch.textContent='▶ '+format(p.t_end)+'　'+label;
      watch.onclick=()=>{
        if(i!=null){$('st-filter').value='all';select(i);}
        if(!ready())return app.toast('請先配對原片。');
        play([{start:Math.max(0,(p.t_start??p.t_end-2)-1),end:p.t_end+4}]);
      };
      const action=document.createElement('button');action.className='btn small';
      action.textContent=i==null?'補記這球':'核對本球';
      action.onclick=()=>{
        if(i!=null){
          $('st-filter').value='all';select(i);$('st-editor').scrollIntoView({block:'nearest'});return;
        }
        if(!ready())return app.toast('請先配對原片。');
        stop();video.pause();video.currentTime=p.t_end;
        $('st-left').value=$('st-right').value='';
        $('st-at').value=p.t_end.toFixed(2);
        $('st-add').open=true;
        $('st-feedback').textContent='已帶入回合結束時間。播放至報分後暫停，輸入比分並按「記下報分」。';
        $('st-add').scrollIntoView({block:'nearest'});
      };
      row.append(watch,action);ui('eventList').append(row);
    }
    ui('skipped').hidden=!skipped.length;
    ui('skipCount').textContent='未計分片段 · '+skipped.length;
    const category=ui('category'),previous=category.dataset.match===String(m.id)?category.value:'';
    category.dataset.match=String(m.id);
    const tagOf=p=>Object.hasOwn(Rally.tags,p?.tag)?p.tag:'unclear';
    const tagCounts=new Map();
    for(const p of skipped)tagCounts.set(tagOf(p),(tagCounts.get(tagOf(p))||0)+1);
    category.replaceChildren(new Option('全部片段',''));
    for(const [key,n] of tagCounts)category.add(new Option(Rally.tags[key]+' · '+n,key));
    category.hidden=tagCounts.size<2;
    category.value=!category.hidden&&tagCounts.has(previous)?previous:'';
    category.onchange=()=>{
      ui('restore').hidden=true;
      ui('restoreMe').onclick=ui('restoreOp').onclick=null;
      for(const b of ui('other').children)b.hidden=!!category.value&&b.dataset.tag!==category.value;
    };
    ui('other').replaceChildren();
    for(const item of skipped){
      if(!Number.isFinite(item?.t_end)||!Number.isFinite(item.t_start))continue;
      const btn=document.createElement('button');
      btn.className='btn small';btn.textContent='▶ '+format(item.t_end)+(Object.hasOwn(Rally.tags,item.tag)?' '+Rally.tags[item.tag]:'')+(item.stroke?' 有揮拍':'')+(item.event==='manualLet'?' 已標重發':item.tag?'':item.event==='repeat'?' 疑似重發':item.event==='missing'?' 疑似漏球':'');
      btn.onclick=()=>{
        if(warn())return;
        if(!ready())return app.toast('請先配對原片。');
        ui('restore').hidden=false;
        ui('restoreTime').textContent=format(item.t_end);
        ui('restoreMe').onclick=()=>recoverSkipped(item,'me');
        ui('restoreOp').onclick=()=>recoverSkipped(item,'op');
        play([{start:Math.max(0,item.t_start-1),end:item.t_end+4}]);
      };
      btn.dataset.tag=tagOf(item);
      ui('other').append(btn);
    }
    category.onchange();
  }
  let context,playing;
  function hush(){
    if(playing){playing.stop();playing=null;}
  }
  video.addEventListener('play',hush);
  function movement(r,m){
    const a=r?.auto,sw=a?.swing,b=a?.ball,change=a?.revision;
    const gap=b?.bridges?.[0]?.[0]?.[0]??b?.forecast?.[0]?.[0];
    const hasSwing=Number.isFinite(sw?.at),hasGap=Number.isFinite(gap);
    const sign=a?.gesture,pose=a?.pose;
    ui('posePlay').hidden=!Number.isFinite(pose?.at);
    ui('sign').hidden=!sign;ui('sign').textContent=sign?.board?'回看翻分':'回看手勢';
    ui('motion').hidden=!(hasSwing||hasGap||change||sign||pose);
    ui('swing').hidden=!hasSwing;
    ui('gap').hidden=!hasGap;
    const slow=t=>{
      if(warn())return;
      $('st-trail').checked=true;
      play([{start:Math.max(0,t-.5),end:t+.75}],.35);
    };
    ui('posePlay').onclick=()=>slow(pose.at);
    ui('sign').onclick=()=>slow(sign.at);
    ui('swing').onclick=()=>slow(sw.at);
    ui('gap').onclick=()=>slow(gap);
    const clue=hasSwing?format(sw.at)+' 疑似'+(sw.side==='left'?'左':'右')+'側揮拍。':'';
    ui('action').textContent=(pose?format(pose.at)+' '+(pose.side==='left'?'左側':'右側')+pose.arm+'手'+pose.kind+(pose.linked?'，與出球相符。':'，未證實觸球。'):'')+(sign?format(sign.at)+(sign.board?' 翻分牌變化在':' 手勢偏向')+(sign.side==='left'?'左':'右')+'側得分。':'')+clue+(hasGap?'青色為追蹤，橙色虛線為推算，不能據此確認落點。':'');
    const other=change&&m.points.find(p=>p.t_end===change.peer);
    ui('pair').hidden=!other;
    ui('revision').hidden=!change;
    if(change){
      const why={sequence:'後續比分、輪發和末拍證據支持調整先前順序',voice:'重複數字與累計分數不合，降噪報分和另一種判法支持交換得分順序',edge:'兩球的掛網或出界判斷與延伸球路有出入',gap:'末拍不清，揮拍與部分球路提供不同線索',swing:'球路中斷，兩側揮拍時間與原判不符'};
      ui('revision').textContent='連續判分修正 · '+(why[change.reason]||'相鄰球順序有疑慮')+'。初判為'+
        (change.before==='me'?'我方':'對手')+'得分。'+(r.check?'請回看這段確認。':'已核對。');
      ui('pair').onclick=()=>{
        if(!other||warn())return;
        play((a.rewind?m.points.filter(p=>p.t_end>=a.rewind.from&&p.t_end<=a.rewind.to):[other,r]).sort((x,y)=>x.t_end-y.t_end).map(p=>({
          start:Math.max(0,p.t_end-3),end:Math.max(p.t_end+3,(p.review?.at??p.ev?.at??0)+1.5)
        })));
      };
    }else ui('pair').onclick=null;
  }
  function point(r,index){
    hush();
    const m=current(),ev=r?.auto;
    ui('anchor').hidden=m.voice?.silent||!(ev && session?.id===m.id);
    ui('clue').hidden=!ev;
    const hit=ev?.contact,pcm=session?.id===m.id&&source()===session.file&&session.opts.clear?.pcm;
    ui('contact').hidden=ui('strike').hidden=!Number.isFinite(hit?.at);
    ui('clean').hidden=!ev||!pcm;
    movement(r,m);
    ui('clean').onclick=()=>{
      if(!pcm||warn())return;
      stop();video.pause();
      try{
        context??=new AudioContext();
        context.resume().catch(()=>app.toast('請允許播放聲音。'));
        const at=ev.spokenAt??r.ev.at;
        const start=Math.max(0,(at??r.t_end)-.9),end=at==null?r.t_end+6:at+1.8;
        const samples=pcm.subarray(Math.floor(start*16000),Math.ceil(end*16000));
        const clip=context.createBuffer(1,samples.length,16000);
        clip.copyToChannel(samples,0);
        const node=playing=context.createBufferSource();
        node.buffer=clip;node.connect(context.destination);
        node.onended=()=>{if(playing===node)playing=null;};
        node.start();
      }catch{app.toast('無法播放降噪片段，請回聽原片。');}
    };
    if(Number.isFinite(hit?.at)){
      ui('strike').textContent=format(hit.at)+' 疑似'+(hit.side==='left'?'左':'右')+'側末拍 · '+
        (hit.sound?(hit.turn?'觸球聲與球路轉向':'短促聲與出球軌跡'):'僅球路轉向');
      ui('contact').onclick=()=>{
        if(warn())return;
        $('st-trail').checked=true;
        play([{start:Math.max(0,hit.at-.55),end:hit.at+.8}],.35);
      };
    }else ui('contact').onclick=null;
    if(!ev)return;
    const view=ev.view;
    const side=left=>left?'左側':'右側';
    const clue=!view?'':!view.clear?'未看清發球側。':
      '影像推測'+side(view.left)+'發球，'+(view.left===view.expectedLeft?'符合試判輪發。':
      '試判輪發為'+side(view.expectedLeft)+'，請檢查前後有無漏球或重發。');
    const f=ev.flight;
    const model=ev.terminal?'無分牌側拍 · 依球路試判。':f?'末拍模型'+(Math.abs(f.left)<.35?'無明顯傾向':((f.left>0)===f.meLeft?'偏向我方得分':'偏向對手得分'))+'。':'';
    const event=ev.event==='repeat'?'疑似重發，已計分。':ev.event==='recovered'?'補入短回合，已計分。':'';
    ui('clue').textContent=event+model+clue+(Array.isArray(ev.heard)?(['action','pro'].includes(m.voice?.engine)?'雙路報分候選 ':'原音候選 ')+ev.heard.join('、')+'（'+(ev.order==='me'?'我方':'對手')+'在前）':m.voice?.silent?'無音軌':'未聽清報分')+
      (m.voice?.silent?'，請回看畫面確認。':'。請回聽確認。');
    ui('anchor').onclick=()=>{
      if(m.voice?.silent||!session||session.id!==m.id||warn())return;
      const a=$('st-a').valueAsNumber,b=$('st-b').valueAsNumber;
      if(![a,b].every(x=>Number.isSafeInteger(x)&&x>=0)||a+b===0)return app.toast('請輸入球後比分。');
      try{
        const locks=m.points.map(p=>['confirmed','call'].includes(p.review?.kind)?p.review:null);
        locks[index]={game:r.game,a,b};
        const {points}=Confidence.evaluate(TableVoice.decode,session.raw,{...session.opts,recovered:m.voice?.quality?.recovered,first_server:m.meta.first_server,best_of:+m.meta.best_of,
          times:m.points.map(({t_start,t_end})=>({t_start,t_end})),locks});
        const changes=points.filter((p,i)=>p.winner!==m.points[i].winner);
        if(!confirm('以第 '+r.game+' 局 '+a+'–'+b+' 重新推算，共改判 '+changes.length+' 球。手動確認的其他比分會保留。要套用嗎？'))return;
        m.points=points.map((p,i)=>{
          const old=m.points[i];
          if(i!==index && locks[i])return old;
          if(i===index){p.review={...p.review,kind:'call',at:r.ev.at};delete p.unsure;}
          if(old.auto?.pose){
            p.auto.pose=old.auto.pose;
            if(old.auto.poseConflict)p.auto.poseConflict=true;
          }
          if(old.auto?.event)p.auto.event=old.auto.event;
          if(old.auto?.arc)p.auto.arc=old.auto.arc;
          if(old.auto?.assessment)p.auto.assessment=old.auto.assessment;
          if(old.auto?.startOnly)p.auto.startOnly=true;
          if(old.auto?.exchange)p.auto.exchange=old.auto.exchange;
          if(old.auto?.players)p.auto.players=old.auto.players;
          if(old.auto?.ball?.nativePaths&&p.auto.ball){
            p.auto.ball.nativePaths=old.auto.ball.nativePaths;
            p.auto.ball.nativeFast=old.auto.ball.nativeFast;
          }
          p.auto.confidence=Confidence.rate(p).score;
          const changed=p.winner!==old.winner;
          const out={...old,...p,note:old.note,rally:old.rally,unsure:!!p.unsure,
            end_type:changed?null:old.end_type,reason:changed?null:old.reason};
          if(changed)delete out.by;
          return out;
        });
        learn(m.points[index],true);
        afterStructureEdit();
      }catch(e){app.toast(e.message);}
    };
  }
  return {refresh,point,learn,hush};
}
