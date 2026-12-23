// Inputs are 50 Hz acoustic features, optional 10 Hz court motion, match rules and,
// optionally, rally boundaries. No winner, score, or call time is read.
const TableVoice=(()=>{
  const trace=typeof module!=='undefined'?require('./trace.js'):ScoreTrace;
  const recovery=typeof module!=='undefined'?require('./recovery.js'):Recovery;
  const strike=typeof module!=='undefined'?require('./strike.js'):Strike;
  const ai=typeof module!=='undefined'?require('./point-ai.js'):PointAI;
  const ball=typeof module!=='undefined'?require('./ball.js'):TableBall;
  // openLeft denotes the side serving the first rally. First server and
  // player positions both change at the start of each new game.
  function leftIsMe(p,opts){
    const decider=p.gm+p.go+1===opts.best_of&&Math.max(p.a,p.b)>=5;
    return !!(p.openLeft^(opts.first_server==='op')^((p.gm+p.go)%2)^decider);
  }
  const hz=50,cols=37, sigmoid=x=>1/(1+Math.exp(-x));
  const clamp=(x,a,b)=>Math.max(a,Math.min(x,b));
  const argmax=xs=>xs.indexOf(Math.max(...xs));
  const digits=Array.from({length:11},(_,i)=>i);
  // Motion logits: rally in progress, serve onset, rally end, left serving.
  // The experimental fifth output (post-point movement) is deliberately unused.
  function visual(v,t,c){
    return v[5*clamp(Math.round(t*10),0,v.length/5-1)+c];
  }
  function motion(v,r){
    let best=-Infinity,start=r.t_start;
    for(let i=-18;i<=14;i++){
      const t=r.t_start+i/10;
      const value=visual(v,t,1)-.07*Math.abs(i);
      if(value>best){best=value;start=t;}
    }
    let side=0;
    for(let i=-4;i<=4;i++)side+=visual(v,start+i/10,3)/9;
    return {side,serve:visual(v,start,1),finish:visual(v,r.t_end,2)};
  }
  // Sides change between games and once in the deciding game. Work from
  // the pre-point score here; spoken scores use the next server instead.
  function servingLeft(p,best){
    const k=p.a+p.b;
    const flip=p.gm+p.go+1===best&&Math.max(p.a,p.b)>=5;
    return !!(p.openLeft ^ ((k>=20?k-10:Math.floor(k/2))%2) ^ flip);
  }
  function rallies(raw,v){
    const size=raw.length/cols;
    const sums=new Float64Array(size+1);
    for(let i=0;i<size;i++){
      const sound=sigmoid((raw[i*cols+23]+raw[i*cols+36])/2);
      sums[i+1]=sums[i]+(v ? .5*sound+.5*sigmoid(visual(v,i/hz,0)):sound);
    }
    const a=Array.from({length:size},(_,i)=>(sums[Math.min(i+24,size)]-sums[Math.max(0,i-24)])/48);
    const order=[];
    for(let i=1;i<size-1;i++)if(a[i]>.24 && a[i]>=a[i-1] && a[i]>a[i+1])order.push(i);
    order.sort((i,j)=>a[j]-a[i]);
    const spans=[];
    for(const i of order){
      if(spans.some(p=>Math.abs(i-p.peak)<215 || i>=p.l-30 && i<=p.r+30))continue;
      let l=i,r=i;
      const gate=Math.min(.42,a[i]*.69);
      while(l>0 && a[l]>gate)l--;
      while(r<size-1 && a[r]>gate)r++;
      if(spans.some(p=>p.r>=l && r>=p.l))continue;
      spans.push({peak:i,l,r,strength:a[i],t_start:Math.max(0,(l-9)/hz),t_end:Math.max((l+6)/hz,(r-9)/hz)});
    }
    return spans.sort((a,b)=>a.peak-b.peak);
  }
  function hear(raw,end,next,opts){
    const lo=Math.max(0,Math.round(end*hz)-8),hi=Math.min(raw.length/cols,Math.round(Math.min(end+11,next+.3)*hz));
    let at=lo,best=-Infinity;
    for(let i=lo;i<hi;i++){
      const v=raw[i*cols+22]-.22*Math.abs((i-lo)/hz-3.7);
      if(v>best){best=v;at=i;}
    }
    const p=Array(22).fill(0);
    let mass=0;
    for(let i=Math.max(lo,at-39);i<Math.min(hi,at+40);i++){
      const w=Math.exp(1.45*raw[i*cols+22]);mass+=w;
      for(let j=0;j<22;j++)p[j]+=w*raw[i*cols+j];
    }
    for(let j=0;j<22;j++)p[j]/=mass||1;
    // Supplement the pair logits with short, ordered digit emissions.
    const q=Array(22).fill(-12);
    for(let i=Math.max(lo,at-42);i<Math.min(hi,at+42);i++){
      const ix=i*cols+24;
      for(let j=0;j<22;j++){
        const score=raw[ix+j%11]-raw[ix+11]-.16*Math.abs(i-at+(j<11?5:-5));
        q[j]=Math.max(q[j],score);
      }
    }
    const call=opts.zh?.(at/hz);
    function side(start){
      // The isolated voice model sees the ordered pair. Reduce the
      // independent digit term, which can echo one syllable on both sides.
      const [pair,digit,ordered]=!call?[.72,.32,0]:opts.denoised?[.30,.20,.50]:[.30,.50,.20];
      const scores=digits.map(i=>pair*p[start+i]+digit*clamp(q[start+i],-9,2)+
        (call?ordered*call.scores[start+i]:0));
      const max=Math.max(...scores);
      const norm=Math.log(scores.reduce((a,v)=>a+Math.exp(v-max),0)/11);
      return scores.map(x=>clamp(x-max-norm,-2.4,2.4));
    }
    const left=side(0),right=side(11);
    return {call,at:at/hz,level:sigmoid(best+.8),left,right,heard:[argmax(left),argmax(right)]};
  }
  const logadd=(a,b)=>a===-Infinity?b:b===-Infinity?a:Math.max(a,b)+Math.log1p(Math.exp(-Math.abs(a-b)));
  // Recover weak short serves that never crossed the rally activity gate.
  // An independent serve peak, visible flight and plausible end are required.
  function refine(rs,v,data){
    const spans=[];
    for(let i=0;i<rs.length;i++){
      const r=rs[i],prev=rs[i-1],next=rs[i+1];
      const lo=(prev?.t_end??-1)+1.8,hi=r.t_start-2.3;
      for(let t=Math.ceil(lo*10);t<hi*10;t++){
        const serve=v[t*5+1];
        if(serve< -1||Math.abs(v[t*5+3])<3)continue;
        let top=true;
        for(let j=t-13;j<=t+13;j++)if(v[j*5+1]>serve){top=false;break;}
        if(!top)continue;
        let end=t+7;
        for(let j=end;j<=t+30&&j<r.t_start*10-12;j++)if(v[j*5+2]>v[end*5+2])end=j;
        if(v[end*5+2]< -2.8)continue;
        const weak={t_start:t/10,t_end:end/10,strength:.4,rescued:true};
        if(!ball.trace(data,weak).some(s=>s.path[0].t>=t/10-.2&&s.path.at(-1).t<=end/10+.4))continue;
        spans.push(weak);t=end+17;
      }
      // A noisy microphone can prolong activity after the terminal stroke.
      // Pull the cut back only when both court motion and ball flight stop.
      if(visual(v,r.t_end,2)<-2&&r.t_end-r.t_start>2.5){
        const last=ball.trace(data,r).at(-1)?.path.at(-1).t;
        if(last&&last>r.t_start+.6&&last<r.t_end-1.2&&visual(v,last,2)>-1.5)
          r.t_end=+last.toFixed(2);
      }
      // Follow a second motion burst across a brief dip without a new serve.
      if(r.t_end-r.t_start>2&&visual(v,r.t_end,2)<0&&(!next||next.t_start-r.t_end>5)){
        let peak=-Infinity,finish=r.t_end,active=false;
        for(let t=r.t_end+.5;t<=r.t_end+3.5&&t<v.length/50;t+=.1){
          if(visual(v,t,1)>-1.5)break;
          if(visual(v,t,0)>1)active=true;
          if(active&&visual(v,t,2)>peak){finish=t;peak=visual(v,t,2);}
        }
        if(peak>.25&&finish-r.t_end>1)r.t_end=+finish.toFixed(2);
      }
      spans.push(r);
    }
    return spans;
  }
  function flag(r,next){
    const m=r.motion,a=r.audio;
    const same=next&&Math.abs(next.motion.side)>2&&m.side*next.motion.side>0&&next.motion.serve>-2;
    const short=r.t_end-r.t_start<2.2;
    const gap=next?next.t_start-r.t_end:Infinity;
    const weakCall=a.level<.48||a.at-r.t_end<.65||next&&a.at>next.t_start-.35;
    const repeated=same&&short&&gap<6&&weakCall&&m.serve>-2;
    const credible=m.serve>-1.5&&m.finish>-2.5&&r.track.shots.length>0;
    const missing=r.rescued||credible&&!repeated&&(!weakCall||r.strength>.55);
    return {repeated:!!repeated,missing:!!missing};
  }
  function decode(raw,opts={}){
    const given=opts.times,v=opts.vision;
    if(v&&(!v.length||v.length%5||Math.abs(v.length-raw.length/cols)>100))
      throw Error('音畫長度不一致，請使用未剪輯原片或改用聲音模式。');
    let rs=given ? given.map(({t_start,t_end},i)=>({t_start:t_start??Math.max(0,t_end-5,(given[i-1]?.t_end||0)+.1),t_end,strength:1})) : rallies(raw,v);
    const search=opts.zh&&v&&opts.ball&&!given;
    if(search)rs=refine(rs,v,opts.ball);
    if(!rs.length)return {points:[],skipped:[],candidates:0};
    if(rs.some((r,i)=>!Number.isFinite(r.t_end)||r.t_end<=0||r.t_end>(raw.length/cols/hz)+.25||i && r.t_end<=rs[i-1].t_end))
      throw Error('回合時間不完整或超出影片，請改用整片偵測。');
    for(let i=0;i<rs.length;i++){
      const r=rs[i],next=rs[i+1];
      if(v)r.motion=motion(v,r);
      if(v&&opts.ball)r.track=ball.inspect(opts.ball,r);
      if(opts.ai){
        r.x=ai.features(r.track,r.t_end);
        r.left=clamp(ai.logit(r.x,opts.weights),-2.5,2.5);
      }
      if(opts.impact&&r.track&&opts.ai){
        const f=strike.inspect(r.track,r.t_end,opts.impact,opts.ball);
        if(f){
          const last=r.track.last,tail=last.path.at(-1),d=last.dir;
          const bounced=last.hits.some(h=>h.side===(d>0?'right':'left'));
          // Perspective can put the net over the far side. Suppress the
          // original flight vote for geometrically ambiguous faults.
          const uncertain=(last.label==='net'&&(tail.u*d>80||bounced))||
            (last.label==='out'&&bounced);
          const weight=Math.abs(r.left)<1 ? .60 : .12;
          if(uncertain)r.left=0;
          if(f.contact){
            r.contact=f.contact;
            r.left+=weight*clamp(ai.logit(f.x,opts.racket),-2.5,2.5);
          }
        }
      }
      const until=next?Math.max(r.t_end+.5,next.t_start):Infinity;
      r.audio=hear(raw,r.t_end,until,opts);
      if(opts.clear){
        const a=r.audio,b=hear(opts.clear.raw,r.t_end,until,{zh:opts.clear.call,denoised:true});
        // Keep the original time as anchor. Disagreeing peaks may be
        // different voices, so give the second stream very little weight.
        const f=Math.abs(a.at-b.at)<.8 ? .25 : .0375;
        for(const key of ['left','right'])a[key]=a[key].map((v,j)=>(1-f)*v+f*b[key][j]);
        a.heard=[argmax(a.left),argmax(a.right)];
        const delay=a.at-r.t_end;
        const plausible=delay>.8&&a.at<until-.45&&delay<8;
        a.level=Math.min(1,(a.level+(b.level-a.level)*f)*(plausible?1.15:.6));
        a.original=a.call?.scores;
        a.call=b.call;
        a.cleanAt=b.at;
      }
    }
    const need=opts.best_of?Math.ceil(opts.best_of/2):Infinity;
    const initial={a:0,b:0,gm:0,go:0,v:0,alpha:0};
    let layer=v?[{...initial,openLeft:0},{...initial,openLeft:1}]:[initial];
    if(v&&opts.judgeSide&&(opts.signals?.some(Boolean)||opts.ends?.length)){
      const left=Number((opts.judgeSide==='left')!==(opts.first_server==='op'));
      layer=layer.filter(p=>p.openLeft===left);
    }
    const levels=[];
    for(let i=0;i<rs.length;i++){
      const r=rs[i],audio=r.audio,states=new Map();
      const gap=(rs[i+1]?.t_start??raw.length/cols/hz)-r.t_end;
      const next=rs[i+1]?.audio;
      const last=i===rs.length-1;
      const strength=given?1:clamp(r.strength,.01,.99);
      if(search)r.flag=flag(r,rs[i+1]);
      let take=given?0:1.45*Math.log(strength/(1-strength))+.95*audio.level-.05;
      if(r.flag?.repeated)take-=3*(gap<4.5?1:gap<6&&r.track.shots.length===1?1.5:0);
      if(r.rescued)take+=2;
      function add(p,w,a,b,gm,go,cost){
        const key=(((gm*12+go)*100+a)*100+b)*2+(p.openLeft||0);
        let node=states.get(key);
        if(!node){node={a,b,gm,go,openLeft:p.openLeft,v:-Infinity,alpha:-Infinity,beta:-Infinity,edges:[]};states.set(key,node);}
        node.edges.push({p,w,cost});
        node.alpha=logadd(node.alpha,p.alpha+cost);
        if(p.v+cost>node.v){node.v=p.v+cost;node.from=p;node.w=w;}
      }
      for(const p of layer){
        if(!given)add(p,null,p.a,p.b,p.gm,p.go,0);
        if(Math.max(p.gm,p.go)>=need)continue;
        for(const w of ['me','op']){
          const a=p.a+(w==='me'),b=p.b+(w==='op'),n=a+b;
          const lock=opts.locks?.[i];
          if(lock&&(lock.game!==1+p.gm+p.go||lock.a!==a||lock.b!==b))continue;
          const end=Math.max(a,b)>=11 && Math.abs(a-b)>=2;
          const opFirst=opts.order==='fixed'?false:!!(((opts.first_server==='op'?1:0)+p.gm+p.go+(n>=20?n-10:Math.floor(n/2)))%2);
          const x=opFirst?b:a,y=opFirst?a:b;
          let value=0;
          if(end){
            // Players often change ends without calling the final point.
            value=(.5-audio.level)*1.8+clamp((gap-6)*.15,-.65,.8);
            if(last)value+=1.6;
            if(next)value+=next.level*.35*Math.max(next.left[0],next.right[0]);
          }else{
            const l=audio.left[x]??-1,r=audio.right[y]??-1;
            value=audio.level*(l+r+.22);
          }
          if(v){
            const {side,serve,finish}=r.motion;
            const consistency=side*(servingLeft(p,opts.best_of)?1:-1);
            value+=clamp(consistency,-4.5,.4)*sigmoid(serve+3);
            if(!given)value+=.6*clamp(serve+.5,-3,1)+.3*clamp(finish+.5,-3,1);
            if(end)value+=last?2:clamp((gap-11)*.35,-2,3);
          }
          const shot=r.track?.last;
          if(!given&&r.track?.lone)value-=3.5*(1-audio.level);
          // The classifier includes net, out and miss indicators. Do not
          // apply the rule weights a second time to the same evidence.
          if(opts.ai)value+=((w==='me')===leftIsMe(p,opts)? .5:-.5)*r.left*(opts.zh?1.5:1);
          else if(shot?.side){
            const supports=(shot.side==='left')===leftIsMe(p,opts);
            value+=(supports===(w==='me') ? .8:-.2)*shot.weight;
          }
          const sign=opts.signals?.[i]||opts.ends?.[i];
          if(sign&&!lock){
            const mine=(sign.side==='left')===leftIsMe(p,opts);
            // Partial recordings can start between serves. Don't let inferred
            // game boundaries easily reverse a clear fault supported by motion.
            const corroborated=opts.profileSide&&sign.strong&&
              (sign.side==='left'?r.left:-r.left)>0;
            const weight=sign.x?3+(sign.margin-50)*.16:sign.board||corroborated?15:6;
            value+=mine===(w==='me')?weight:-weight;
          }
          add(p,w,end?0:a,end?0:b,p.gm+(end&&a>b),p.go+(end&&b>a),take+value);
        }
      }
      layer=Array.from(states.values()).sort((a,b)=>b.v-a.v).slice(0,320);
      if(!layer.length)throw Error('比分與回合順序不符，請先檢查是否漏記或重複。');
      levels.push(layer);
    }
    let total=-Infinity;
    for(const node of layer){node.beta=0;total=logadd(total,node.alpha);}
    let winner=layer[0];
    const points=[],skipped=[],checks=[];
    for(let i=rs.length-1;i>=0;i--){
      const r=rs[i],p=winner.from,w=winner.w,audio=r.audio;
      let mass=-Infinity;
      for(const node of levels[i]){
        if(node.beta===-Infinity)continue;
        for(const edge of node.edges){
          const c=node.beta+edge.cost;
          edge.p.beta=logadd(edge.p.beta??-Infinity,c);
          if(edge.w===w)mass=logadd(mass,c+edge.p.alpha);
        }
      }
      const probability=Math.exp(mass-total);
      const at=audio.level>=.42?Math.max(r.t_end,audio.at):null;
      if(w){
        const game=1+p.gm+p.go,a=p.a+(w==='me'),b=p.b+(w==='op'),n=a+b;
        const swap=opts.order!=='fixed'&&((Number(opts.first_server==='op')+game-1+(n>=20?n-10:Math.floor(n/2)))%2);
        const [x,y]=swap?[b,a]:[a,b];
        const direct=at!==null&&audio.heard[0]===x&&audio.heard[1]===y;
        const view=v?{left:r.motion.side>0,expectedLeft:servingLeft(p,opts.best_of),
          clear:Math.abs(r.motion.side)>=2&&r.motion.serve>=-2}:null;
        const conflict=view?.clear&&view.left!==view.expectedLeft;
        const evidence=r.track?ball.summary(r.track,leftIsMe(p,opts)):null;
        if(opts.ai&&evidence)evidence.used=!!r.x&&!!r.left;
        const terminal=opts.ends?.[i];
        if(terminal?.x&&evidence){
          // A side view cannot use the baseline geometry of an oblique view.
          evidence.landings=terminal.hits;
          evidence.label=terminal.fault;
          evidence.at=terminal.at;
          evidence.winner=terminal.fault?((terminal.side==='left')===leftIsMe(p,opts)?'me':'op'):null;
          evidence.used=!!terminal.fault;
        }
        const strong=(!evidence?.winner||evidence.winner===w)&&!conflict&&direct&&probability>=.8&&audio.level>=.75;
        points.push({t_start:r.t_start,t_end:r.t_end,winner:w,end_type:null,reason:null,note:'',rally:null,
          review:{kind:strong?'automatic':'estimate',game,a,b,at},
          auto:{callLevel:+audio.level.toFixed(3),...(opts.ends?.[i]?{terminal:opts.ends[i],meLeft:leftIsMe(p,opts)}:{}),...(opts.signals?.[i]?{gesture:opts.signals[i]}:{}),...(r.contact?{contact:r.contact}:{}),...(r.rescued?{event:'recovered'}:r.flag?.repeated?{event:'repeat'}:{}),...(audio.call&&at!==null?{speech:audio.call.codes,spokenAt:audio.cleanAt??at}:{}),...(r.x?{flight:{x:r.x,meLeft:leftIsMe(p,opts),left:+r.left.toFixed(3)}}:{}),
            ...(evidence?{ball:evidence}:{}),...(view?{view}:{}),heard:at===null?null:audio.heard,order:swap?'op':'me',support:+probability.toFixed(3),direct},
          unsure:true});
        if(opts.swing&&r.track&&evidence){
          const f=recovery.inspect(r.track,r.t_end,opts.swing,opts.ball.frames);
          const point=points.at(-1);
          if(f.action)point.auto.swing=f.action;
          if(f.links?.length)evidence.bridges=f.links;
          if(f.forecast?.length)evidence.forecast=f.forecast;
          if(f.recovered)evidence.recovered=f.recovered;
          checks.push({p:point,lock:opts.locks?.[i]||opts.signals?.[i]||opts.ends?.[i],meLeft:leftIsMe(p,opts),track:r.track,
            old:r.left,f,alternative:clamp(ai.logit(f.x,opts.sweight),-2.5,2.5),audio});
        }
      }else skipped.push({t_start:r.t_start,t_end:r.t_end,at,...(search?{event:r.flag.repeated?'repeat':r.flag.missing?'missing':'other'}:{})});
      winner=p;
    }
    checks.reverse();
    for(let i=1;i<checks.length;i++){
      if(recovery.exchange(checks[i-1],checks[i],opts.best_of))i++;
    }
    if(opts.trace)trace.reconcile(checks,opts.best_of);
    return {points:points.reverse(),skipped:skipped.reverse(),candidates:rs.length};
  }
  return {decode,rallies,servingLeft};
})();
if(typeof module!=='undefined')module.exports=TableVoice;
