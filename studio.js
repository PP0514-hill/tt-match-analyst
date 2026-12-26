function createStudio(app) {
  'use strict';
  const {$,esc,video,P,current,source,toast,videoFp}=app;
  const el=id=>$('st-'+id), put=(id,text)=>el(id).textContent=text;
  const view=$('pane-studio'), nav=view.querySelectorAll('[data-step]');
  const {inspect,cuts,filters,validTime}=TTReview;
  const number=t=>validTime(t)?Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0'):'—';
  const total=(rs,fn)=>rs.filter(fn).length, won=r=>r.winner==='me';
  const describe=m=>m.meta.title || [m.meta.date,m.meta.opponent||'未命名比賽'].join(' ');
  const inspectMatch=m=>inspect(m,app.deriveFor(m));
  const files=new Map();
  let batch=[], active=null, info, index=0, step='check', playlist=null, aborter;
  const error=msg=>{put('error',msg);el('error').hidden=!msg;};
  const bound=m=>[source(),...files.values()].find(f=>f &&
    (m.video_fp ? videoFp(f)===m.video_fp : m.video && f.name===m.video));
  const ready=()=>!!source() && bound(current())===source() && P.duration>0 && video.readyState>0;
  const group=()=>batch.includes(current()) ? batch : [current()];
  const groupInfo=()=>group().map(inspectMatch);
  const stem=()=>app.slugify(describe(current())) || '復盤';
  const nOf=r=>r.game+' 局 · '+r.no+' 分';
  const after=r=>r.after_me+'–'+r.after_op;
  const warn=()=>app.busy() && (toast('請先在記分頁完成或取消編輯。'),true);

  // A session keeps file handles only in memory. The app's normal library
  // remains the source for previously saved edits.
  function switchTo(m) {
    stop();video.pause();
    app.loadMatchObj(m);
    const file=bound(current());
    if(file && file!==source()) app.loadVideoFile(file);
    refresh();
  }
  async function importBatch(list) {
    if(warn())return;
    const json=list.filter(f=>/\.json$/i.test(f.name));
    const movies=list.filter(f=>f.type.startsWith('video/') || /\.(mov|mp4|m4v|webm)$/i.test(f.name));
    try {
      const ms=[];
      for(const f of json){
        const raw=JSON.parse(await f.text());
        if (!raw?.meta || !Array.isArray(raw.points) ||
            raw.points.some(p=>!['op','me'].includes(p?.winner))) throw Error(f.name+' 不是有效的逐分 JSON。');
        if(!raw.id) raw.id='m'+crypto.randomUUID();
        const m=app.migrateMatch(raw);
        if(ms.some(x=>x.id===m.id)) throw Error('同一場請只選一份逐分紀錄。');
        inspectMatch(m);
        ms.push(m);
      }
      if (ms.length>1 && new Set(ms.map(m=>m.meta.me)).size>1) throw Error('同批復盤請選同一名球員的比賽。');
      if (!movies.length && !ms.length) throw Error('請選逐分 JSON 或原始影片，可同時多選。');
      if (ms.some(m=>app.libRead()[m.id] || (!app.sample() && current().points.length && m.id===current().id)) &&
        !confirm('本機已有同場紀錄。載入檔案將以檔案內容取代，確定繼續？')) return;
      movies.forEach(f=>files.set(videoFp(f),f));
      if (ms.length){
        batch=ms;
        if(ms.length===1 && !ms[0].video_fp && movies.length===1 && !ms[0].video){
          ms[0].video_fp=videoFp(movies[0]);ms[0].video=movies[0].name;
        }
        switchTo(ms[0]);
      } else if(app.sample() || !current().points.length) {
        if(movies.length!==1)throw Error('新比賽請選一支影片。多場請一併選取對應的 JSON。');
        app.loadVideoFile(movies[0]);$('tab-annot').click();return;
      } else {
        let f=bound(current());
        if(!f && movies.length===1 && !current().video_fp && !current().video){
          f=movies[0];current().video_fp=videoFp(f);current().video=f.name;app.changed();
        }
        if(f && f!==source()) app.loadVideoFile(f);
      }
      refresh();
      if(movies.some(f=>!group().some(m=>bound(m)===f)))
        error('部分影片與紀錄中的原始檔名或大小不符。請選原片，或在「記分」更換影片並確認配對。');
    } catch(e) {error(e.message);}
  }
  el('files').onchange=e=>{
    const list=Array.from(e.target.files);e.target.value='';
    if(list.length)importBatch(list);
  };
  el('import').onclick=()=>el('files').click();
  el('match').onchange=()=>{if(warn()){refresh();return;}switchTo(group()[el('match').selectedIndex]);};
  el('backup').onclick=()=>$('btnExport').click();
  el('annot').onclick=()=>$('tab-annot').click();
  el('more').onclick=()=>$('tab-analysis').click();
  el('print').onclick=()=>window.print();
  for (const item of nav) item.onclick=()=>choose(item.dataset.step);
  function choose(next){
    stop();step=next;error('');
    for(const item of nav){
      const on=step===item.dataset.step;
      item.setAttribute('aria-pressed',String(on));
      el(item.dataset.step).hidden=!on;
    }
    refresh();
    view.closest('.panel').scrollTop=0;
  }
  const canvas=el('bug'),ctx=canvas.getContext('2d');
  const flight=r=>r.auto?.ball??r.ball;
  function draw(){
    const show=!view.hidden && ready() && info && !info.timing && info.rows.length && $('drop').hidden;
    canvas.hidden=!show;
    if(!show)return;
    const w=1280,h=Math.round(w*video.videoHeight/video.videoWidth);
    if(canvas.width!==w || canvas.height!==h){canvas.width=w;canvas.height=h;}
    ctx.clearRect(0,0,w,h);
    TTReview.paint(ctx,info.names,TTReview.boardAt(info.events,P.time),P.time,w,h);
    if(step==='check'&&el('trail').checked){
      const r=info.rows.find(x=>flight(x)&&x.begin-.45<=P.time&&P.time<=x.t_end+1.1);
      if(r)TableBall.paint(ctx,flight(r),P.time,w,h);
      const players=info.rows.find(x=>Math.abs(x.auto?.players?.t-P.time)<=.15);
      if(players)MatchScene.paint(ctx,players.auto.players,P.time,w,h);
      const stroke=info.rows.find(x=>Math.abs(x.auto?.pose?.at-P.time)<=.28);
      if(stroke)StrokePose.paint(ctx,stroke.auto.pose,P.time,w,h);
    }
  }
  function refresh(){
    if(view.hidden)return;
    const m=current();
    if(source() && m.video_fp===videoFp(source())) files.set(m.video_fp,source());
    if(active!==m){
      stop();active=m;index=0;clearComparison();el('prefix').checked=false;
      el('limit').value=m.voice?.quality&&(!m.voice.quality.risky||m.voice.quality.partialSupport)?'45':'85';
      for(const k of ['at','left','right'])el(k).value='';
      el('add').open=false;put('feedback','');el('filter').value='all';put('result','');
      const k=batch.findIndex(x=>x.id===m.id);
      if(k>=0)batch[k]=m;
    }
    voice.refresh();
    info=inspectMatch(m);
    ScoreTrace.conflicts(info.rows);
    index=Math.max(0,Math.min(index,info.rows.length-1));
    const ms=group();
    el('match').innerHTML=ms.map((x,i)=>'<option '+(x===m?'selected':'')+'>'+esc((ms.length>1?'第 '+(i+1)+' 場 · ':'')+describe(x))+'</option>').join('');
    el('scope').options[1].disabled=el('mode').options[2].disabled=ms.length===1;
    if(ms.length===1){
      el('scope').selectedIndex=0;
      if(el('mode').selectedIndex===2)el('mode').selectedIndex=1;
    }
    put('media',app.sample()?'範例資料 · 載入逐分 JSON 和原始影片，可一次選多場。':
      ready()?'已配對 · '+source().name+'　｜　本機處理':
      '可同時選取逐分 JSON 和原片。'+(m.video?'請載入 '+m.video:'新比賽先到「記分」記分。'));
    error(info.error||info.timing);
    if(step==='check')renderCheck();
    if(step==='summary')report();
    if(step==='movie')plan();
    draw();
  }

  function stop(){
    voice.hush();
    if(!playlist)return;
    video.pause();video.playbackRate=playlist.rate;playlist=null;
  }
  function play(spans,rate=1){
    if(!ready()){toast('請先載入對應的原始影片。');return;}
    if(!spans.length)return;
    stop();app.stopReplay(true);
    playlist={spans,idx:0,rate:video.playbackRate};
    video.playbackRate=rate;
    playNext();
  }
  function playNext(){
    const q=playlist;
    const span=q.spans[q.idx];
    if(!span || span.start>=P.duration){stop();return;}
    video.currentTime=span.start;draw();
    video.play().catch(e=>{if(playlist===q){stop();error(e.message);}});
  }
  function tick(){
    if(view.hidden)return;
    draw();
    if(playlist && !video.seeking && (video.ended || P.time>=playlist.spans[playlist.idx].end)){
      playlist.idx++;playNext();
    }
  }
  video.addEventListener('ended',tick);
  video.addEventListener('seeked',draw);
  video.addEventListener('loadeddata',draw);
  el('stop').onclick=el('halt').onclick=()=>{stop();video.pause();};
  function listen(slow=false){
    const r=info.rows[index]; if(!r)return;
    const t=r.ev.at;
    if(!validTime(t) && !validTime(r.t_end))return error('請先補上時間。');
    play([validTime(t)?{start:Math.max(0,t-1.4),end:t+2.5}:
      {start:Math.max(0,r.t_end-.3),end:Math.min(r.t_end+7,info.rows[index+1]?.t_end??Infinity)}],slow?.8:1);
  }
  el('listen').onclick=()=>listen();
  el('slow').onclick=()=>listen(true);
  el('replay').onclick=()=>{
    const r=info.rows[index];
    if(validTime(r?.t_end)) play([{start:Math.max(0,r.begin-1),end:r.t_end+2}]);
  };
  function select(i){
    stop();index=i;error('');renderCheck();
    const list=el('points'),btn=list.querySelector('[aria-current=true]');
    if(btn)list.scrollTop+=btn.getBoundingClientRect().top-list.getBoundingClientRect().top-60;
  }
  const low=()=>el('filter').value==='low';
  const limit=()=>+el('limit').value;
  const percent=(a,b)=>b?(100*a/b).toFixed(1)+'%':'—';
  let auditToken=0,auditResult=null,auditRef=null;
  function clearComparison(){
    auditToken++;auditResult=auditRef=null;
    put('outcome','');el('audit-save').hidden=true;
  }
  el('omitted').onclick=()=>{
    const panels=[$('voice-skipped'),$('voice-unpaired')].filter(x=>!x.hidden);
    for(const panel of panels)panel.open=true;
    const target=panels[0]?.querySelector('summary');
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:'center'});
  };
  function triage(rows,checks){
    const audit=current().voice?.audit;
    el('triage').hidden=!audit&&!rows.some(r=>r.auto);
    el('audit').hidden=!audit?.data;
    put('next',low()?'下一顆低信心球 ›':'下一筆待核對 ›');
    const quality=current().voice?.quality;
    const {pose,objects}=current().voice||{};
    const fast=total(rows,r=>!!(r.auto?.ball?.fast||r.auto?.ball?.nativeFast));
    const ex=objects?.exchange;
    const dd=objects?.decision;
    const note=(dd?'末拍落點 '+dd.landings+' 球 · 另列未計分 '+dd.screened+' 段。':'')+(ex?'逐幀分析 '+ex.decoded+' 幀 · 核對到起訖 '+ex.aligned+' 球 · 補回 '+ex.rescued+' 球。':'')+(objects?.temporal?'時序追球 · 補回 '+(objects.temporal.relinked||0)+' 個觀測點。':'')+
      (quality?.rewound?'回溯修正 '+quality.rewound+' 段。':'')+(fast?'高速球路 '+fast+' 球。':'')+(objects?.detector?'跨場地桌球模型 · '+(objects.sites?'另用 '+objects.sites+' 個本機場地。':''):'')+
      (pose?'骨架揮拍 '+pose.count+' 球，與球路配對 '+pose.linked+' 球。':'');
    put('quality',quality?note+Court.describe(current().voice.court,quality)+'原判 '+quality.n+' 球 · 追蹤到球路 '+quality.seen+' 球 · 發球側符合輪發 '+quality.agree+' / '+quality.clear+' 球。'+
      (quality.recovered?'已用球路重找回合，請逐球核對。':quality.partialSupport?'手勢與末拍相符的球可稍後再看。':quality.risky?'訊號不足，全部列入核對。':'')+'未計分 '+(current().voice.skipped?.length||0)+' 段另查。':'');
    const count=total(rows,r=>Confidence.selected(r,limit()));
    const used=new Set(rows.map(p=>p.auto?.gesture?.at));
    const signs=current().voice?.court?.signals;
    const extra=(current().voice?.skipped?.length||0)+(Array.isArray(signs)?signs.filter(s=>s&&!used.has(s.at)).length:0);
    put('inclusive','需核對 '+(count+extra)+' / '+(rows.length+extra)+' 段（'+percent(count+extra,rows.length+extra)+'）');
    put('workload','優先 '+count+' 球 · 未計分 '+extra+' 段 · 可稍後核對 '+(checks-count)+' 球');
    el('omitted').hidden=!extra;
    put('omitted','未計分 '+extra);
    put('low',low()?'下一顆低信心球':'低信心球');
    el('low').disabled=!count;
    if(!audit?.data)return;
    const data=audit.data;
    put('category','原始判分 · '+(Validation.titles[data.category]||'來源未知'));
    put('audit-note','v'+data.version+' · '+String(data.created).slice(0,10)+' · 模型 '+String(data.model).slice(0,8)+
      '。已凍結原始判分，修改草稿不影響驗證。');
  }
  async function compare(ref){
    const token=++auditToken,audit=current().voice?.audit;
    auditResult=null;el('audit-save').hidden=true;
    try{
      const result=await Validation.compare(audit,ref,limit(),el('prefix').checked);
      if(token!==auditToken)return;
      auditRef=ref;auditResult=result;
      const {ok,n,total,missing,extra,fixed,low,highWrong,certain,certainOk,scoreOk}=result;
      const scope=result.partial?'片段抽查，僅含開頭至最後一筆手記後 2 秒，不代表全場。\n':'';
      put('outcome',scope+'原始得分方 '+ok+' / '+total+'（'+percent(ok,total)+'） · 累計比分 '+scoreOk+' / '+total+
        (certain?'\n未標存疑的參考分 '+certainOk+' / '+certain+' · 待確認 '+(total-certain)+' 分':'\n參考分全數標為存疑，結果只供抽查。')+
        '\n低信心清單 '+low+' / '+n+' 球，可少看 '+(n-low)+' 球（'+percent(n-low,n)+'）。清單內判反 '+fixed+' 球，清單外判反 '+highWrong+' 球。'+
        '\n結束時間 ±2 秒內一對一配對。漏配 '+missing.length+' 球計錯，多出 '+extra+' 球另列。全片略過的 '+audit.data.skipped+' 段另查。'+
        (!result.partial?'\n含未計分片段需看 '+(low+audit.data.skipped)+' / '+(n+audit.data.skipped)+' 段（'+percent(low+audit.data.skipped,n+audit.data.skipped)+'）。':'')+
        (certain&&!result.partial?'\n若清單內配對成功的誤判全改對，得分方可達 '+percent(ok+fixed,total)+'（模擬）。':''));
      el('audit-save').hidden=false;
    }catch(e){if(token===auditToken){auditRef=null;put('outcome',e.message);}}
  }
  el('prefix').onchange=clearComparison;
  el('compare').onclick=()=>el('audit-file').click();
  el('audit-file').onchange=async e=>{
    const file=e.target.files[0];e.target.value='';
    if(!file)return;
    clearComparison();
    const token=auditToken;
    try{
      if(file.size>20000000)throw Error();
      const ref=JSON.parse(await file.text());
      if(token===auditToken)await compare(ref);
    }catch{if(token===auditToken)put('outcome','請使用 20 MB 以內的逐分 JSON。');}
  };
  el('audit-save').onclick=()=>{
    if(!auditResult)return;
    const rows=[['參考結束秒','原判結束秒','參考得分','原判得分','信心','優先核對','結果','參考存疑','門檻']];
    const who=w=>w==='me'?'我方':w==='op'?'對手':'';
    for(const {p,r,low,ok} of auditResult.list)rows.push([r?.t,p.t,who(r?.w),who(p.w),p.c,low?'是':'否',!r?'多出':ok?'一致':'判反',r?.uncertain?'是':'',limit()]);
    for(const r of auditResult.missing)rows.push([r.t,'',who(r.w),'','','','漏配',r.uncertain?'是':'',limit()]);
    app.saveBlob(stem()+(auditResult.partial?'-開頭片段抽查.csv':'-原始判分驗證.csv'),csvText(rows),'text/csv');
  };
  function csvText(rows){
    const quote=x=>'"'+String(x??'').replace(/^\s*[=+\-@]/,"'$&").replaceAll('"','""')+'"';
    return '\uFEFF'+rows.map(row=>row.map(quote).join(',')).join('\r\n');
  }
  function nextLow(){
    const rows=Confidence.queue(info.rows,limit());
    const next=rows[low()?(rows.findIndex(r=>r.i===index)+1)%rows.length:0];
    if(!next)return toast('沒有低信心待核對球。其餘球仍保留原狀。');
    el('filter').value='low';select(next.i);
    if(ready())listen();
  }
  el('low').onclick=nextLow;
  el('full').onclick=()=>{el('filter').value='all';select(index);};
  el('limit').onchange=()=>{
    if(low())select(queue()[0]?.i??index);else renderCheck();
    if(auditRef)compare(auditRef);
  };
  const smart=()=>el('filter').value==='smart';
  const queue=()=>low()?Confidence.queue(info.rows,limit()):smart()?PointAI.rank(info.rows):info.rows.filter(fits);
  function reviewNext(){
    const rows=PointAI.rank(info.rows);
    const next=rows[smart()?(rows.findIndex(x=>x.i===index)+1)%rows.length:0];
    if(!next)return toast('已完成目前的核對清單。');
    el('filter').value='smart';select(next.i);
    if(ready())listen();
  }
  el('smart').onclick=reviewNext;
  el('next').onclick=()=>{
    if(low())return nextLow();
    if(smart())return reviewNext();
    const next=info.rows.find(r=>r.check && r.i>index) || info.rows.find(r=>r.check && r.i!==index);
    if(!next){toast('沒有其他待核對回合。');return;}
    el('filter').value='check';select(next.i);if(ready())listen();
  };
  const ballMismatch=r=>flight(r)?.winner&&flight(r).winner!==r.winner;
  const faults={out:'出界',net:'掛網',miss:'未接回'};
  // Orthographic display in metres. Height exaggeration is for the
  // thumbnail only. The dimension inferred from a single bounce is fixed.
  function elevation(ctx,a){
    const project=([x,y,z=0])=>[37+77*x+24*y,154-8*x-43*y-150*z];
    function line(vertices,stroke,weight=2,fill=null){
      ctx.beginPath();
      vertices.forEach((v,i)=>ctx[i?'lineTo':'moveTo'](...project(v)));
      if(fill){ctx.closePath();ctx.fillStyle=fill;ctx.fill();}
      ctx.lineWidth=weight;ctx.strokeStyle=stroke;ctx.stroke();
    }
    ctx.clearRect(0,0,300,182);
    line([[0,0],[2.74,0],[2.74,1.525],[0,1.525]],'#153c35',3,'#174940');
    line([[0,.7625],[2.74,.7625]],'#d5e3da');
    line([[1.37,0],[1.37,1.525],[1.37,1.525,.1525],[1.37,0,.1525]],'#849e93',2,'#96b1a888');
    const path=a.track.slice(0,14).filter(p=>Array.isArray(p)&&p.length===5&&p.every(Number.isFinite)).map(p=>p.slice(1));
    line(path.map(([x,y])=>[x,y]),'#89ac9e',2);
    line(path,'#ec8b14',4);
    ctx.beginPath();ctx.arc(...project([a.x,a.y,.02]),6,0,Math.PI*2);ctx.fillStyle='#ffcf4a';ctx.fill();
  }
  let raised=false;
  // A small court in table coordinates. Raw image coordinates and estimates
  // are deliberately separate: this jumps to the measured frame only.
  function landingCard(r){
    const button=el('arc'),a=r.auto?.arc;
    button.hidden=true;button.onclick=null;el('arcView').hidden=true;el('facing').onclick=null;
    if(!a||r.auto.timeEdited||![a.x,a.y,a.t,a.uncertainty].every(Number.isFinite)||
        a.x<0||a.x>2.74||a.y<0||a.y>1.525||a.t<0)return;
    const ctx=button.querySelector('canvas').getContext('2d');
    const x=13+100*a.x,y=167-100*a.y;
    ctx.clearRect(0,0,300,182);
    ctx.fillStyle='#174940';ctx.fillRect(10,11,280,160);
    ctx.strokeStyle='#e0eee8';ctx.lineWidth=2;ctx.strokeRect(13,14.5,274,152.5);
    ctx.beginPath();ctx.moveTo(13,91);ctx.lineTo(287,91);ctx.stroke();
    ctx.lineWidth=4;ctx.beginPath();ctx.moveTo(150,6);ctx.lineTo(150,176);ctx.stroke();
    ctx.fillStyle='#ffc24247';ctx.beginPath();ctx.arc(x,y,Math.max(10,Math.min(42,a.uncertainty*100)),0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#ffbe40';ctx.strokeStyle='#30291c';ctx.lineWidth=2;ctx.beginPath();
    ctx.arc(x,y,7,0,Math.PI*2);ctx.fill();ctx.stroke();
    const side=a.view==='side'?(a.x<1.37?'左半桌':'右半桌'):(a.x<1.37?'近台':'遠台');
    const cm=Math.round(100*Math.min(a.x,2.74-a.x));
    button.querySelector('span').textContent=side+' · 距端線約 '+cm+' 公分'+
      (a.edge?'，可能擦邊':'')+'。點圖回看推估落點';
    if(Array.isArray(a.track)&&a.track.length>1){
      el('arcView').hidden=false;
      const toggle=el('facing');
      toggle.setAttribute('aria-pressed',String(raised));
      toggle.textContent=raised?'看俯視圖':'看立體球路';
      toggle.onclick=()=>{raised=!raised;landingCard(r);};
      if(raised){
        elevation(ctx,a);
        button.querySelector('span').textContent=side+' · 高度放大示意，深度依落點估計。點圖回看';
      }
    }
    button.hidden=false;
    button.onclick=()=>{
      if(!ready())return toast('請先載入對應原片。');
      stop();video.pause();el('trail').checked=true;video.currentTime=Math.min(video.duration,a.t);
    };
  }
  function ballDetail(r){
    landingCard(r);
    const b=flight(r);
    el('ball').hidden=!b;
    if(!b)return;
    const hits=Array.isArray(b.landings)?b.landings:[];
    const n=b.nativePaths?.length||(Array.isArray(b.paths)?b.paths.length:0);
    const fault=faults[b.label];
    const label=fault&&b.winner?(b.winner==='me'?'對手':'我方')+'疑似'+fault+(b.used?'':'（僅供回看）'):'末球失誤未判定';
    const last=hits.at(-1);
    const detail=last?'最後落點疑似在'+(last.side==='left'?'左':'右')+'半桌':'未看清落點';
    put('ball-result',n?(b.relinked?.length?'藍點為時序補追。':'')+(b.fast?'補追高速球 '+b.fast+' 段 · ':'')+n+' 段軌跡 · '+hits.length+' 個可能落點。'+detail+'，'+label+'。'+
      (b.winner&&b.winner!==r.winner?'球路與目前判分不同，請回看。':''):'此回合沒有可靠軌跡，請依原片核對。');
    const e=r.auto?.terminal;
    if(e?.x)el('ball-result').textContent+=
      ' 末段往'+(e.striker==='left'?'右':'左')+'。模型估'+(e.side==='left'?'左':'右')+'側得分。'+
      (e.side!==e.base?'與球路初判不同，請核對。':'');
    const ex=r.auto?.exchange;
    const clip=el('exchange');
    clip.hidden=!ex||!validTime(ex.start)||!validTime(ex.end)||ex.end<=ex.start||!!r.auto.timeEdited;
    if(!clip.hidden){
      clip.textContent='▶ 完整回合 '+(ex.end-ex.start).toFixed(1)+' 秒';
      clip.onclick=()=>{
        el('trail').checked=true;
        play([{start:Math.max(0,ex.start-.6),end:Math.min(video.duration,ex.end+.7)}],1);
      };
      el('ball-result').textContent+=(ex.recovered?' 已補回，請確認是否得分。':ex.conflict?' 回合起訖不一致，請核對。':'');
    }
    if(e?.separated)el('ball-result').textContent+=' 送球已另列未計分。';
    if(e?.adjusted)el('ball-result').textContent+=' 空間推估與原判有分歧。';
    if(r.auto?.assessment&&r.auto.assessment.kind!=='play')
      el('ball-result').textContent+=' 可能不是完整回合。';
    if(e?.projected)el('ball-result').textContent+=' 末拍推估可能出界，尚未確認落點。';
    if(b.nativeFast)el('ball-result').textContent+=' 逐幀高速軌跡 '+b.nativeFast+' 段。';
    if(paired(r))el('ball-result').textContent+=' 已定位雙方球員。';
    el('bounce').disabled=!validTime(last?.t);
    el('bounce').onclick=()=>{
      if(!ready())return toast('請先載入對應原片。');
      stop();video.pause();el('trail').checked=true;video.currentTime=last.t;
    };
    el('flight').onclick=()=>{
      el('trail').checked=true;
      const speed=path=>Math.abs(path.at(-1)[1]-path[0][1])/Math.max(.01,path.at(-1)[0]-path[0][0]);
      const paths=b.nativeFast&&Array.isArray(b.nativePaths)?b.nativePaths:b.paths;
      const quick=(b.nativeFast||b.fast)&&el('filter').value==='fast'&&Array.isArray(paths)&&paths
        .filter(p=>Array.isArray(p)&&p.length>=3&&p.every(x=>Array.isArray(x)&&x.every(Number.isFinite)))
        .sort((a,z)=>speed(z)-speed(a))[0];
      const t=quick?quick.at(-1)[0]:validTime(b.at)?b.at:r.t_end;
      play([{start:Math.max(0,t-1.3),end:Math.min(t+.8,r.t_end+1.1)}],.35);
    };
  }
  el('trail').onchange=draw;
  const serveMismatch=r=>r.check && r.auto?.view?.clear && r.auto.view.left!==r.auto.view.expectedLeft;
  const paired=r=>Array.isArray(r.auto?.players?.boxes)&&r.auto.players.boxes.length===2&&r.auto.players.boxes.every(Boolean);
  const fits=r=>({all:true,low:Confidence.selected(r,limit()),smart:r.check,trace:!!(r.backtrack||r.auto?.rewind||r.auto?.trace||r.auto?.revision),revision:!!r.auto?.revision,board:!!r.auto?.gesture?.board,gesture:!!r.auto?.gesture&&!r.auto.gesture.board,swing:!!r.auto?.swing,rewind:!!r.auto?.rewind,fast:!!(flight(r)?.fast||flight(r)?.nativeFast),arc:!!r.auto?.arc,uncertain:!!r.auto?.assessment&&r.auto.assessment.kind!=='play',recover:!!r.auto?.exchange?.recovered,bounds:!!r.auto?.exchange?.conflict,gap:!!(flight(r)?.bridges?.length||flight(r)?.forecast?.length),ball:ballMismatch(r),fault:!!flight(r)?.label,out:flight(r)?.label==='out',net:flight(r)?.label==='net',miss:flight(r)?.label==='miss',pair:paired(r),serve:serveMismatch(r),priority:r.check && (r.conflict||ballMismatch(r)||serveMismatch(r)||!r.auto?.heard||r.auto.support<.7),check:r.check,conflict:r.conflict,call:r.ev.kind==='call',estimate:r.ev.kind==='estimate'})[el('filter').value];
  el('filter').onchange=()=>select(queue()[0]?.i??index);
  el('points').onclick=e=>{
    const btn=e.target.closest('button');
    if(btn){select(+btn.dataset.idx);if(ready())listen();}
  };
  function renderCheck(){
    const {d,rows,checks,conflicts,names}=info;
    const n=rows.length,r=rows[index];
    put('guide',current().voice?.silent?'在「未計分片段」選取漏球即可補記得分。':'在回合結束時記下時間，聽到報分後暫停。依 '+names[0]+'、'+names[1]+' 的順序填寫，系統會依比分判斷得分方。');
    el('head').innerHTML='<div class="st-between"><b>'+esc(names[0])+'　'+d.gm+' – '+d.go+'　'+esc(names[1])+'</b><span class="cap">'+n+' 分</span></div>'+
      '<div class="st-meter"><i style="width:'+(n?100*(n-checks)/n:0)+'%"></i></div>'+
      '<div class="cap">'+(n?'<em>報分 '+total(rows,x=>x.status==='報分')+'</em>　暫估 '+total(rows,x=>x.status==='暫估')+'　試判 '+total(rows,x=>x.status==='試判')+'　待核對 '+checks+'（含 '+conflicts+' 筆衝突）':'展開上方自動計分，或到「記分」記分。')+'</div>';
    const sorted=queue();
    triage(rows,checks);
    el('assist').hidden=low()||!checks||!rows.some(x=>x.auto);
    put('priority',smart()?'智慧核對 · 剩 '+checks+' 球':'先看最需要確認的球');
    put('smart',smart()?'跳至下一球':'智慧核對');
    put('reason',smart()&&r?.check?'本球優先原因　'+PointAI.priority(r).why:
      '依判分把握度、比分和球路衝突排序。確認或改判後，接著核對下一球。');
    el('editor').hidden=!r;
    el('csv').disabled=!n;
    const list=el('points'),top=list.scrollTop;
    list.innerHTML=sorted.map(x=>'<button data-idx="'+x.i+'" aria-current="'+(x.i===index)+'"><span>'+nOf(x)+(x.auto?'<span class="st-confidence">信心 '+Confidence.rate(x).score+'</span>':'')+'</span><span class="mono">'+number(x.t_end)+'</span><b>'+after(x)+'</b><small class="st-tag '+(x.check?'check':'')+'">'+(x.check&&ballMismatch(x)&&!x.conflict?'球路不符':serveMismatch(x)&&!x.conflict?'發球側不符':x.status)+(x.check&&!x.conflict?' *':'')+'</small></button>').join('')||'<div class="cap">沒有符合條件的回合。</div>';
    list.scrollTop=top;
    if(!r || !rows.some(fits) || (low()&&!fits(r))){el('editor').hidden=true;return;}
    const trace=r.backtrack||r.auto?.rewind||r.auto?.trace,rev=r.auto?.revision;
    const lo=trace?.from??Math.min(r.t_end,rev?.peer),hi=trace?.to??Math.max(r.t_end,rev?.peer);
    const span=rows.filter(x=>x.t_end>=lo&&x.t_end<=hi&&x.game===r.game);
    el('backtrack').hidden=!span.length||span.length<2&&!r.backtrack;
    if(span.length>1||r.backtrack&&span.length){
      el('replay-path').disabled=span.some(x=>!validTime(x.t_end));
      const before=span[0].score_me+'–'+span[0].score_op;
      const revised=span.map(x=>after(x)).join(' → ');
      const prior=span[0].auto?.revision?.before;
      const old=(span[0].score_me+Number(prior==='me'))+'–'+(span[0].score_op+Number(prior==='op'));
      put('path',(r.backtrack?r.backtrack.target+'，請從上次吻合的比分往後核對。':r.auto?.rewind?'回溯前 '+r.auto.rewind.before.join('–')+'，後續比分 '+r.auto.rewind.anchor.join('–')+'。':rev?'初判首球 '+old+'。':'可能影響後續比分，尚未改判。')+'目前 '+before+' → '+revised+'。');
      el('replay-path').onclick=()=>play(span.map(x=>({start:Math.max(0,x.t_end-3),
        end:Math.max(x.t_end+3,(x.ev.at??0)+1.5)})));
    }
    const rating=Confidence.rate(r);
    put('confidence',rating?'信心 '+rating.score+' / 100　'+(rating.why.join('、')||'各項判讀相符'):'');
    voice.point(r,index);ballDetail(r);
    el('let').hidden=!['zh','pro','action'].includes(current().voice?.engine)||!r.auto||!r.check;
    put('title','第 '+nOf(r)+'　'+r.score_me+'–'+r.score_op+' → '+after(r));
    put('status',r.status+(r.check?' · 待核對':''));
    el('status').classList.toggle('check',r.check);
    put('detail',names[r.server==='me'?0:1]+' 發球 · '+names[won(r)?0:1]+' 得分　'+number(r.t_end)+' 結束'+
      (validTime(r.ev.at)?' · '+number(r.ev.at)+(r.auto?' 疑似報分':' 報分'):' · 從回合結尾重聽')+(r.note?'　'+r.note:''));
    put('order',names[0]+' 在前，'+names[1]+' 在後。'+(r.conflict?'原紀錄為第 '+r.ev.game+' 局 '+r.ev.a+'–'+r.ev.b+'，請先核對較早的分數。':'依聽到的球後比分填寫，系統會核對得分方。'));
    for(const [k,v] of Object.entries({start:r.t_start,end:r.t_end,call:r.ev.at,a:r.auto&&!r.conflict?r.after_me:r.ev.a,b:r.auto&&!r.conflict?r.after_op:r.ev.b}))
      el(k).value=v??'';
  }
  el('place').onclick=()=>{
    if(!ready())return toast('請先載入對應原片。');
    el('at').value=P.time.toFixed(2);put('feedback','等聽到報分後暫停，輸入雙方分數。');
  };
  el('insert').onclick=()=>{
    if(warn())return;
    const fail=text=>put('feedback',text);
    if(!ready() || app.sample())return fail('請先載入原片並設定比賽。');
    const t=el('at').valueAsNumber,a=el('left').valueAsNumber,b=el('right').valueAsNumber;
    if(!validTime(t) || t>P.time+.01 || t>P.duration)return fail('先標記回合結束，再播放到報分位置。');
    const rows=info.rows;
    if(rows.some(r=>!validTime(r.t_end) || Math.abs(r.t_end-t)<.15))return fail('時間重複或原有回合缺時間，請先核對。');
    let i=rows.findIndex(r=>r.t_end>t);if(i<0)i=rows.length;
    if(rows[i] && P.time>=rows[i].t_end)return fail('目前報分位置已超過下一分。請先移回報分時刻。');
    const prev=app.deriveFor({...current(),points:current().points.slice(0,i)});
    if(prev.matchOver)return fail('此時比賽已結束，請檢查賽制或前面的比分。');
    if(![a,b].every(Number.isSafeInteger) || a<prev.a || b<prev.b || a+b!==prev.a+prev.b+1)
      return fail('前一刻是第 '+prev.game+' 局 '+prev.a+'–'+prev.b+'，本球只能增加一分。');
    if(i<rows.length && !confirm('在第 '+(i+1)+' 分之前插入一球並重算後續比分？'))return;
    stop();video.pause();
    current().points.splice(i,0,{winner:a>prev.a?'me':'op',t_end:t,end_type:null,reason:null,rally:null,note:'',
      review:{kind:'call',at:+P.time.toFixed(2),a,b,game:prev.game}});
    const draft=current().voice;
    if(Array.isArray(draft?.skipped))draft.skipped=draft.skipped.filter(p=>Math.abs(p.t_end-t)>=.15);
    index=i;afterStructureEdit();
    for(const k of ['at','left','right'])el(k).value='';
    put('feedback','已記錄第 '+prev.game+' 局 '+a+'–'+b+'。');
  };

  el('let').onclick=()=>{
    const m=current(),p=m.points[index];
    if(warn()||!p?.auto||!['zh','pro','action'].includes(m.voice?.engine)||!info.rows[index]?.check)return;
    if(!confirm('將這一球移至未計分片段並重新計分？後續已確認的比分可能需要核對。'))return;
    stop();video.pause();voice.learn(p,true);
    if(!Array.isArray(m.voice.skipped))m.voice.skipped=[];
    m.voice.skipped.push({t_start:p.t_start??Math.max(0,p.t_end-2),t_end:p.t_end,at:p.review?.at,event:'manualLet'});
    m.voice.skipped.sort((a,b)=>a.t_end-b.t_end);
    m.points.splice(index,1);afterStructureEdit();
  };
  // Manual recovery is not a spoken score. Preserve the frozen draft
  // and every earlier confirmed score even when the running total shifts.
  function recoverSkipped(item,winner){
    const m=current(),t=item?.t_end,skip=m.voice?.skipped;
    if(warn()||!Array.isArray(skip)||!skip.includes(item)||!['me','op'].includes(winner))return;
    if(!ready()||app.sample())return toast('請先配對原片。');
    if(!validTime(t)||t>P.duration||m.points.some(p=>!validTime(p.t_end)||Math.abs(p.t_end-t)<.15))
      return toast('時間重複或超出影片，請先核對。');
    let i=m.points.findIndex(p=>p.t_end>t);
    if(i<0)i=m.points.length;
    const prev=app.deriveFor({...m,points:m.points.slice(0,i)});
    if(prev.matchOver)return toast('此時比賽已結束，請先核對賽制及比分。');
    const a=prev.a+Number(winner==='me'),b=prev.b+Number(winner==='op');
    const start=Math.max(0,m.points[i-1]?.t_end||0,item.t_start);
    if(!validTime(start)||start>=t)return toast('起訖有重疊，請先核對時間。');
    if(!confirm(number(t)+' 補記'+(winner==='me'?'我方':'對手')+'得分，第 '+prev.game+' 局 '+a+'–'+b+'。要重新計算後續比分嗎？'))return;
    stop();video.pause();
    const point={t_start:start,t_end:t,winner,end_type:null,reason:null,note:'',rally:null,
      review:{kind:'confirmed',at:null,game:prev.game,a,b}};
    m.points.splice(i,0,point);
    skip.splice(skip.indexOf(item),1);
    el('filter').value='all';index=i;afterStructureEdit();
    toast(info.conflicts?'已補記，請核對後續比分衝突。':'已補記為人工確認。');
  }
  function afterStructureEdit(){
    if(!low())el('filter').value='all';
    app.changed();
    if(low())select(queue()[0]?.i??index);
  }
  function beforeFlip(p){
    if(p.ai){p.review??=TTReview.evidence(p);delete p.ai;}
    p.unsure=true;
  }
  function changeWinner(p,w){
    if(p.winner===w)return;
    p.winner=w;p.end_type=null;p.reason=null;delete p.by;
  }
  function edit(kind){
    if(warn())return;
    const r=info.rows[index],p=current().points[index];
    if(!r || !p)return;
    let a=r.after_me,b=r.after_op,w=r.winner;
    const read=k=>el(k).value===''?null:el(k).valueAsNumber;
    if(kind==='time'){
      const start=read('start'),end=read('end'),at=read('call');
      if(!validTime(end) || end<=(info.rows[index-1]?.t_end??-1) || end>=(info.rows[index+1]?.t_end??Infinity) ||
        (start!=null && (!validTime(start)||start>=end)) || (at!=null && (!validTime(at)||at<end)) ||
        (ready() && Math.max(end,at??0)>P.duration))return error('請檢查開始、結束、報分時間及相鄰回合的順序。');
      if(start!==p.t_start||end!==p.t_end){
        if(p.auto){
          voice.learn(p,true);
          p.auto.timeEdited=true;
          delete p.auto.startOnly;delete p.auto.arc;delete p.auto.assessment;delete p.auto.exchange;delete p.auto.meLeft;delete p.auto.rewind;delete p.auto.terminal;delete p.auto.players;delete p.auto.cluster;delete p.auto.gesture;delete p.auto.pose;delete p.auto.poseConflict;delete p.auto.swing;delete p.auto.revision;delete p.auto.contact;delete p.auto.ball;delete p.auto.flight;delete p.auto.speech;delete p.auto.spokenAt;delete p.auto.event;
        }
        delete p.ball;
      }
      if(p.auto?.speech&&at!==r.ev.at){
        voice.learn(p,true);delete p.auto.speech;delete p.auto.spokenAt;
      }
      p.t_start=start;p.t_end=end;p.review={...r.ev,at};
    }else{
      if(kind==='call'){
        a=read('a');b=read('b');
        if(![a,b].every(Number.isSafeInteger) || a<r.score_me || b<r.score_op || a+b!==r.no)
          return error('這一分只能由一方加 1。請檢查報分先後，或回頭找漏記的球。');
        w=a>r.score_me?'me':'op';
      }
      if(kind==='flip'){
        w=won(r)?'op':'me';a=r.score_me+(w==='me');b=r.score_op+(w==='op');kind='confirmed';
      }
      if((w!==p.winner || r.conflict) && !confirm('將第 '+nOf(r)+' 記為 '+a+'–'+b+' 並重算後續比分，確定套用？'))return;
      changeWinner(p,w);
      p.review={kind,at:r.ev.at,game:r.game,a,b};
      if(kind==='estimate')p.unsure=true;else delete p.unsure;
      voice.learn(p);
    }
    delete p.ai;stop();put('result','');app.changed();
    if(!fits(info.rows[index])){
      const next=queue()[0];
      select(next?.i??index);
      if((low()||smart())&&next&&ready())listen();
    }
    if(low()&&!queue().length)toast('低信心核對完畢，其餘回合未自動確認。');
    else if(!info.error && info.conflicts)error('有 '+info.conflicts+' 筆比分衝突，請從第一筆開始核對。');
    else toast('已更新逐分紀錄、分析和影片預覽。');
  }
  for(const [id,k] of Object.entries({time:'time',use:'call',confirm:'confirmed',flip:'flip',estimate:'estimate'}))el(id).onclick=()=>edit(k);
  el('mark').onclick=()=>{if(ready())el('call').value=P.time.toFixed(2);else toast('請先載入原片。');};
  el('csv').onclick=()=>{
    const rows=[['局','局內第幾分','回合結束秒數','得分方',...info.names,'依據','報分秒數','待核對','備註','軌跡段數','疑似落點（秒／側）','疑似失誤','球路推測得分方','信心','優先核對','判讀提示','門檻','末段球路起始側','側拍模型得分側','雙方同框','回合分類','有效回合分數','得分可靠度分數','推估落點秒','長向公尺','寬向公尺','推估誤差公尺']];
    for(const r of info.rows)rows.push([r.game,r.no,r.t_end,info.names[won(r)?0:1],r.after_me,r.after_op,r.status,r.ev.at,r.check?'是':'否',r.note,
      flight(r)?.paths?.length,flight(r)?.landings?.map(h=>h.t+'／'+(h.side==='left'?'左':'右')).join('、'),
      faults[flight(r)?.label]||'',flight(r)?.winner?info.names[flight(r).winner==='me'?0:1]:'',
      Confidence.rate(r)?.score,Confidence.selected(r,limit())?'是':'否',Confidence.rate(r)?.why.join('、'),limit(),
      r.auto?.terminal?.striker||'',r.auto?.terminal?.x?r.auto.terminal.side:'',r.auto?.players?(paired(r)?'是':'否'):'',
      ({play:'有效候選',transfer:'疑似送球',fragment:'疑似尾段',unclear:'存疑'})[r.auto?.assessment?.kind]||'',
      r.auto?.assessment?.valid,r.auto?.assessment?.trust,r.auto?.arc?.t,r.auto?.arc?.x,r.auto?.arc?.y,r.auto?.arc?.uncertainty]);
    app.saveBlob(stem()+'-核對表.csv',csvText(rows),'text/csv');
  };

  // Compute summaries and montage cuts from identical rows, including edits.
  el('scope').onchange=report;
  el('cut').onclick=()=>{el('mode').selectedIndex=el('scope').selectedIndex?2:1;choose('movie');};
  function report(){
    const ds=el('scope').selectedIndex?groupInfo():[info];
    const rs=ds.flatMap(x=>x.rows);
    const box=el('report');
    if(!rs.length){box.textContent='請先載入逐分資料。';return;}
    if(new Set(ds.map(x=>x.names[0])).size!==1){box.textContent='跨場統計請選同一名球員或同一組搭檔。';return;}
    const n=total(rs,won);
    const rate=xs=>xs.length?(100*total(xs,won)/xs.length).toFixed(1)+'%':'—';
    const metric=(label,xs)=>'<section><h3>'+label+'</h3><b>'+rate(xs)+'</b><small>'+total(xs,won)+' / '+xs.length+'</small></section>';
    const complete=ds.filter(x=>x.d.matchOver&&!x.error&&!x.conflicts);
    const wins=total(complete,x=>x.d.gm>x.d.go);
    const openings=rs.filter(r=>r.game===1 && r.no<=4);
    const other=rs.filter(r=>r.game>1 && r.no<=4);
    const serve=rs.filter(r=>r.server==='me'),receive=rs.filter(r=>r.server==='op');
    const losses=rs.filter(r=>!won(r)).sort((a,b)=>b.run-a.run);
    const opp=new Set(ds.map(x=>x.names[1]));
    const estimates=total(rs,x=>x.status==='暫估'||x.status==='試判');
    const critical=rs.filter(r=>r.critical);
    box.innerHTML='<h3>再來一顆　／　賽後復盤'+(app.sample()?'　·　範例':'')+'</h3>'+
      '<h2>'+esc(ds[0].names[0])+'　vs　'+esc(opp.size===1?ds[0].names[1]:opp.size+' 組對手')+'</h2>'+
      '<div class="st-hero"><b>'+wins+' 勝 '+(complete.length-wins)+' 敗　·　總得分 '+n+' – '+(rs.length-n)+'</b>'+
      '<div class="cap">'+ds.length+' 場　'+rs.length+' 分　'+(ds.length-complete.length)+' 場未完賽或需檢查　'+estimates+' 分暫估或試判　'+total(rs,r=>r.conflict)+' 筆衝突</div></div>'+
      '<div class="st-kpis">'+metric('發球得分',serve)+metric('接發得分',receive)+metric('關鍵分',critical)+metric('首局前四分',openings)+'</div>'+
      ds.map(x=>'<div><div class="st-between"><strong>'+esc(describe(x.m))+'</strong><b>'+x.d.gm+'–'+x.d.go+'</b></div><div class="st-games">'+
        x.d.games.map(g=>'<span class="'+(g.winner==='me'?'win':'')+'">'+g.me+'–'+g.op+'</span>').join('')+
        (x.d.a+x.d.b?'<span>進行中 '+x.d.a+'–'+x.d.b+'</span>':'')+'</div></div>').join('')+
      (rs.some(r=>flight(r)?.label)?'<h3>末拍線索</h3><p>'+
        Object.entries(faults).map(([k,name])=>'疑似'+name+' '+total(rs,r=>flight(r)?.label===k)+' 球').join('　·　')+
        '</p><p class="cap">依畫面推估，可能包含對手失誤。可在逐分清單依類型篩選回看。</p>':'')+
      '<h3>值得回看的回合</h3>'+
      (openings.length?'<p>首局前四分拿下 '+total(openings,won)+' / '+openings.length+' 分。'+(other.length?'其他局開局得分率為 '+rate(other)+'。':'')+'</p>':'')+
      (losses[0]?.run>=3?'<p>最長連失 '+losses[0].run+' 分。可從精華選單回看連失分，檢查第一拍和回球選擇。</p>':'')+
      (critical.length?'<p>關鍵分失掉 '+(critical.length-total(critical,won))+' 分，其中接發失分 '+total(critical,r=>!won(r)&&r.server==='op')+' 分。</p>':'')+
      '<div class="cap">發球依首發與輪次推算。11 分制關鍵分指球前任一方達 10 分或雙方達 9 分。統計含暫估；技術原因請搭配畫面判斷。</div>';
  }
  for(const [key,[label]] of Object.entries(filters))el('key').add(new Option(label,key));
  function jobs(){
    const mode=el('mode').selectedIndex;
    const pad=id=>Math.min(15,Math.max(0,Number(el(id).value)||0));
    return (mode===2?groupInfo():[info]).map(x=>({
      info:x,file:bound(x.m),label:mode===2?'第 '+(group().indexOf(x.m)+1)+' 場':'',spans:mode?cuts(x,el('key').value,pad('pre'),pad('post')):null
    })).filter(j=>!j.spans || j.spans.length);
  }
  function plan(){
    const mode=el('mode').selectedIndex;
    el('key').hidden=el('padding').hidden=!mode;
    const js=jobs(),key=el('key').value;
    const list=js.flatMap(j=>j.spans||[]);
    const count=js.reduce((n,j)=>n+total(j.info.rows,mode?filters[key][1]:()=>true),0);
    const checks=js.reduce((n,j)=>n+j.info.checks,0);
    const missing=js.filter(j=>!j.file);
    const problem=app.sample()?'請載入真實逐分紀錄與原片。':!count?'尚無符合條件的回合。':
      js.map(j=>j.info.error || j.info.timing || (j.info.conflicts?'有比分衝突，請核對後再輸出。':'')).find(Boolean) ||
      (missing.length?'請載入原片 '+missing.map(j=>j.info.m.video||describe(j.info.m)).join('、'):'');
    el('write').disabled=!!problem;
    el('preview').disabled=!!problem || !ready() || mode===2;
    el('preview').hidden=el('halt').hidden=mode===2;
    el('problem').hidden=!problem;
    put('problem',problem);
    const length=mode?list.reduce((n,c)=>n+c.end-c.start,0):ready()?P.duration:null;
    el('plan').innerHTML='<b>'+esc(mode?filters[key][0]:'全場計分影片')+'　'+(length?number(length):'')+'</b>'+
      '<span class="cap">'+js.length+' 場 · '+count+' 球'+(mode?' · 合併重疊後 '+list.length+' 段':'')+'　｜　相關場次共 '+checks+' 分待核對</span>';
    el('clips').hidden=!mode || !js.length;
    el('clips').innerHTML=js.map(j=>'<div><h3>'+esc(describe(j.info.m))+'</h3><div class="row">'+(j.spans||[]).map((c,i)=>
      '<button class="btn small" data-clip="'+i+'" '+(j.info.m===current() && ready()?'':'disabled')+'>'+number(c.start)+' – '+number(c.end)+'</button>').join('')+'</div></div>').join('')+
      (mode===2?'<div class="cap">選上方場次即可試播該場片段。輸出會依序串接同批精華。</div>':'');
  }
  el('clips').onclick=e=>{
    const b=e.target.closest('button');if(!b)return;
    const j=jobs().find(x=>x.info.m===current());
    if(j)play([j.spans[+b.dataset.clip]]);
  };
  for (const id of ['mode','key','pre','post'])el(id).oninput=()=>{stop();put('result','');plan();};
  el('preview').onclick=()=>play(jobs()[0].spans||[{start:0,end:P.duration}]);
  el('cancel').onclick=()=>aborter?.abort();
  el('dialog').oncancel=e=>{e.preventDefault();aborter?.abort();};
  el('write').onclick=async()=>{
    if(aborter || warn())return;
    plan();if(el('write').disabled)return;
    const js=jobs(),mode=el('mode').selectedIndex;
    const name=(mode===2?'跨場':stem())+'-'+(mode?filters[el('key').value][0]:'計分版')+'.mp4';
    if(js.some(j=>j.info.checks) && !confirm('仍有待核對的回合。保留報分、暫估等標記繼續輸出？'))return;
    if(!window.Mediabunny || !window.VideoEncoder)return error('請用桌面 Chrome 開啟完整程式。');
    stop();video.pause();aborter=new AbortController();
    const progress=x=>{el('progress').value=x;put('percent',name+' · '+Math.floor(100*x)+'%');};
    let writable;
    try{
      error('');put('result','');
      if(window.showSaveFilePicker && location.protocol!=='file:'){
        const file=await window.showSaveFilePicker({suggestedName:name,types:[{description:'MP4',accept:{'video/mp4':['.mp4']}}]});
        if(js.some(j=>j.file.name===file.name))throw Error('請另存新檔，以免覆蓋原片。');
        writable=await file.createWritable();
      }
      progress(0);el('dialog').showModal();
      // Commit the destination only after the muxer has finalized successfully.
      const target=writable ? new Mediabunny.StreamTarget(new WritableStream({write:c=>writable.write(c)}),{chunked:true})
        :new Mediabunny.BufferTarget();
      await writeMatchVideo(js,target,aborter.signal,progress);
      aborter.signal.throwIfAborted();
      if(writable)await writable.close();
      else {
        const link=document.createElement('a');
        link.href=URL.createObjectURL(new Blob([target.buffer],{type:'video/mp4'}));
        link.download=name;link.click();
        const url=link.href;setTimeout(()=>URL.revokeObjectURL(url),120000);
      }
      put('result','已輸出 '+name);
    }catch(e){
      if(writable)await writable.abort().catch(()=>{});
      if(e.name==='AbortError')put('result','已取消輸出。');
      else error('輸出失敗，'+e.message);
    }finally{
      aborter=null;el('dialog').close();
    }
  };
  const voice=voicePanel({app,ready,play,stop,select,switchTo,warn,afterStructureEdit,recoverSkipped});
  $('voice-open').onclick=()=>{
    $('tab-studio').click();choose('check');$('voice-box').open=true;
    $('voice-box').querySelector('summary').focus({preventScroll:true});
    $('voice-box').scrollIntoView({block:'start'});
  };
  return {refresh,tick,beforeFlip,stop,
    tab(name){
      if(name==='studio')choose(step);
      else {stop();canvas.hidden=true;}
    },
    start(){
      // An offline, private copy can preload the user's own reviewed matches.
      const seed=document.getElementById('local-matches');
      if(!seed)return;
      const library=app.libRead();
      batch=JSON.parse(seed.textContent).map(m=>app.migrateMatch(library[m.id]?.match||m));
      if(app.sample())switchTo(batch[0]);
      if(batch.some(m=>m.id===current().id)){
        $('tab-studio').click();el('scope').selectedIndex=1;choose('summary');
      }
    }
  };
}
