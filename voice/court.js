// Detect the intersection of the two lower rails of a blue table.
// Coordinates here use a 480 x 270 view; ball tracking uses twice that.
const Court=(()=>{
  function locate(pixels,stride=4,prior=null){
    const at=(x,y)=>stride*(y*480+x);
    const edges=[];
    const lines=[.04,.07,.1,-.14,-.18,-.22].map(m=>({m,h:new Float32Array(400)}));
    for(let x=25;x<461;x+=3){
      for(let y=98;y<244;y++){
        const k=at(x,y);
        if(pixels[k+1]>78||pixels[k]>89)continue;
        const j=k-stride*480*5;
        if(pixels[j+2]-pixels[j]<38||pixels[j+1]<78||pixels[j+1]-pixels[k+1]<48)continue;
        const b=k-stride*480;
        if(pixels[b+1]-pixels[k+1]<9)continue;
        const i=j-stride*480*3;
        if(pixels[i+2]-pixels[i]<26)continue;
        edges.push({x,y});
        for(const l of lines){
          const r=Math.round(y-l.m*x+50);
          l.h[r-1]+=.65;l.h[r]++;l.h[r+1]+=.65;
        }
        y+=4;
      }
    }
    if(edges.length<24)return null;
    const left=[],right=[];
    for(const {h,m} of lines){
      for(let i=1;i<h.length-1;i++)if(h[i]>=7&&h[i]>=h[i-1]&&h[i]>h[i+1])
        (m>0?left:right).push({m,b:i-50});
    }
    let best=null;
    for(const l of left)for(const r of right){
      const x=Math.round((r.b-l.b)/(l.m-r.m)),y=Math.round(l.b+x*l.m);
      if(x<155||x>365||y<115||y>235)continue;
      let a=0,b=0;
      for(const p of edges){
        const dx=p.x-x;
        if(dx< -114||dx>69)continue;
        const v=Math.max(0,1-Math.abs(p.y-(dx<0?l.m*p.x+l.b:r.m*p.x+r.b))/3);
        if(dx<0)a+=v;else b+=v;
      }
      if(a<12||b<6)continue;
      const score=Math.min(34,a)+1.2*Math.min(21,b)-
        (prior?.x?Math.min(12,Math.hypot(prior.x-x,prior.y-y)*.23):0);
      if(score>23&&(!best||score>best.score))best={x,y,score:+score.toFixed(1)};
    }
    return best;
  }
  // Anchor the seated umpire relative to the tracked front corner. Register
  // head/torso against the first view to reduce hand-held camera jitter.
  function posture(p,s,corner,reference){
    const x0=corner.x+144,y0=corner.y-96;
    const k=(x,y)=>s*((y0+y)*480+x0+x);
    if(x0+72>=480||y0<14)return null;
    let best=Infinity,dx=0,dy=0;
    if(!reference.length){
      for(let y=29;y<81;y+=3)for(let x=56;x<92;x+=3)
        reference.push(x+x0<480?p[k(x,y)+1]:-1);
    }
    for(let v=-14;v<=14;v+=2)for(let u=-22;u<=22;u+=2){
      let d=0,i=0,n=0;
      for(let y=29;y<81;y+=3)for(let x=56;x<92;x+=3){
        const a=reference[i++];
        if(x+x0+u>=480||a<0)continue;
        d+=Math.min(65,Math.abs(a-p[k(x+u,y+v)+1]));n++;
      }
      if(n>100&&d/n<best){best=d/n;dx=u;dy=v;}
    }
    if(best>42)return null;
    const mask=new Uint8Array(100*90);
    for(let y=20;y<85;y++)for(let x=26;x<94&&x0+x+dx<480;x++){
      const i=k(x+dx,y+dy),r=p[i],g=p[i+1],b=p[i+2];
      if(r-g>5&&g>47&&b-g<28&&r-b> -12&&r-g<73)
        mask[y*100+x]=r-g>8&&r>b?2:1;
    }
    // Compare a broad forearm crossing the shirt with a thinner raised
    // forearm on the far side. Require support over the length of the arm.
    function arm(near){
      let high=0;
      for(let x=34;x<=(near?64:48);x+=2)for(let y=near?22:29;y<43;y+=2){
        for(const m of [.48,.8,1.1]){
          let value=0;
          for(let d=0;d<=(near?22:18);d+=2){
            const a=(y+d)*100+x+Math.floor(m*d);
            let row=0;
            for(let j=a-3;j<=a+3;j++)if(mask[j]>(near?1:0))row++;
            value+=row?Math.min(4,row):-4;
          }
          high=Math.max(high,value);
        }
      }
      return high;
    }
    return [arm(true),arm(false)];
  }
  function peaks(rows){
    const list=[];
    for(let i=6;i+1<rows.length;i++){
      const a=rows[i-1],b=rows[i],c=rows[i+1];
      if(c[0]-a[0]>.42)continue;
      const l=(a[1]+b[1]+c[1])/132,r=(a[2]+b[2]+c[2])/88;
      // A stationary arm or a passer-by can look like the far fist.
      const rising=b[0]-rows[i-6][0]<1&&Math.min(...rows.slice(i-6,i-2).map(x=>x[2]))<22;
      if(l>=1||rising&&r>=1&&Math.max(a[2],b[2],c[2])>=35)list.push({at:b[0],side:l>=1?'left':'right',score:l>=1?l+1:r});
    }
    const found=[];
    // Collapse a held signal, prefer a distinct near fist over a weak
    // far cue. Do not allow a later face touch to move the first signal.
    for(const a of list){
      const last=found.at(-1);
      if(!last||a.at-last.at>=5.5)found.push(a);
      else if(a.score>last.score&&(a.at-last.at<1.4||a.side==='left'&&last.side==='right'))found[found.length-1]=a;
    }
    return found.map(a=>({at:+a.at.toFixed(3),side:a.side}));
  }
  function inside(x,y,p,crowded){
    const u=x-p.x,v=y-p.y;
    return crowded?u>=-365&&u<=275&&v>=-170&&v<=80:
      u>=-455&&u<=365&&v>=-245&&v<=145;
  }
  // Retain a tracked foreground table when people obscure its corner.
  // A sudden switch needs three consistent observations, even if a remote
  // table produces a stronger edge for one sample.
  function lockTable(){
    let stable=null,trial=null,count=0;
    const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
    return next=>{
      if(!next){count=0;return null;}
      if(!stable||dist(next,stable)<16){
        count=0;stable=next;return next;
      }
      if(!trial||dist(next,trial)>7)count=0;
      trial=next;
      if(++count<3)return null;
      count=0;stable=next;return next;
    };
  }
  // Mark repeated blue horizontal strips beyond the far rail. Only mask
  // outer lanes; a high lob over the centre of our table must survive.
  function neighbours(){
    const history=new Float32Array(48*27);
    function read(rgb,anchor){
      for(let gy=0;gy<27;gy++)for(let gx=0;gx<48;gx++){
        const cell=gy*48+gx;
        history[cell]*=.77;
        if(!anchor||gy*10>anchor.y-24||Math.abs(gx*10-anchor.x)<92)continue;
        let blue=0;
        for(let x=gx*10+1;x<gx*10+10;x+=2)for(let y=gy*10+1;y<gy*10+10;y+=2){
          const k=(y*480+x)*4;
          if(rgb[k+2]>82&&rgb[k+2]-rgb[k]>46&&rgb[k+2]>rgb[k+1]+18)blue++;
        }
        if(blue>=13)history[cell]+=.23;
      }
    }
    function remote(x,y,anchor){
      if(!anchor||Math.abs(x-anchor.x)<190||y>anchor.y-50)return false;
      const gx=Math.floor(x/20),gy=Math.floor(y/20);
      for(let j=Math.max(0,gy);j<=Math.min(26,gy+3);j++){
        let linked=0;
        for(let i=Math.max(0,gx-3);i<=Math.min(47,gx+3);i++)if(history[j*48+i]>.52)linked++;
        if(linked>=4)return true;
      }
      return false;
    }
    return {read,remote};
  }
  function monitor(offset,manual,judge,multi=judge){
    const lock=lockTable(),lanes=neighbours();
    const canvas=document.createElement('canvas');
    canvas.width=480;canvas.height=270;
    const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
    const info={mode:manual?'manual':'unknown',samples:0,found:0,removed:0,remote:0,multi,judge};
    const reference=[],rows=[],anchors=[];
    let last=-Infinity,seen=-Infinity,pose=null,center=null,crowded=multi||judge;
    return {
      read(sample){
        const t=sample.timestamp;
        if(t-last<(judge ? .08 : .4))return;
        last=t;info.samples++;
        sample.draw(ctx,0,0,480,270);
        const p=ctx.getImageData(0,0,480,270).data;
        const candidate=locate(p,4,pose);
        const next=multi?lock(candidate):candidate;
        if(next){
          pose=next;seen=t;info.found++;
          if(multi&&(!anchors.length||t-anchors.at(-1)[0]>=.48))
            anchors.push([+t.toFixed(3),2*pose.x-52,2*pose.y]);
          if(!info.origin){
            info.origin=pose;
            // Freeze translation for the motion model, keep tracking the mask.
            if(!manual){
              info.mode='auto';
              if(Math.abs(pose.x-275)>36||Math.abs(pose.y-180)>46){
                offset.x=550-2*pose.x;offset.y=360-2*pose.y;
              }
            }
            crowded=multi||judge||!!offset.x||!!offset.y;
          }
        }
        center=pose&&t-seen<.9?{x:pose.x*2+offset.x,y:pose.y*2+offset.y}:null;
        if(multi)lanes.read(p,pose);
        if(judge&&center){
          const q=posture(p,4,pose,reference);
          if(q)rows.push([t,...q]);
        }
      },
      keep(p){
        if(multi&&center&&lanes.remote(p.x-offset.x,p.y-offset.y,{x:pose.x*2,y:pose.y*2})){info.remote++;return false;}
        const ok=!center||inside(p.x,p.y,center,crowded);
        if(!ok)info.removed++;
        return ok;
      },
      motion(x,y){
        if(multi&&center&&lanes.remote(x-offset.x,y-offset.y,{x:pose.x*2,y:pose.y*2}))return false;
        return !center||!crowded||x>=center.x-470&&x<=center.x+295&&y>=center.y-210;
      },
      finish(){return {...info,...(multi?{anchors}:{}),signals:peaks(rows)};}
    };
  }
  function describe(c,q){
    if(!c)return '';
    if(c.mode==='side')return c.surface?(c.automatic?'自動辨識為側拍，已定位主桌。':'側拍桌面已定位。'):'桌面不清，請核對片段。';
    if(c.mode==='board')return '翻分牌變化 '+(c.signals?.length||0)+' 次。';
    const status=c.mode==='manual'?'手動校正':c.mode==='auto'?'自動校正':'未定位，沿用原鏡位';
    return status+' · 找到桌角 '+Math.round(c.found*100/Math.max(1,c.samples))+'% 取樣，排除 '+c.removed+' 個場外候選點。'+
      (c.multi?'另排除鄰桌候選 '+c.remote+' 個。':'')+(c.judge?'手勢配對 '+(q?.gestures||0)+' / '+(c.signals?.length||0)+' 次。'+(q?.gestureTiming?'依球路與手勢配對。':''):'');
  }
  return {lockTable,neighbours,locate,posture,peaks,inside,monitor,describe};

})();
if(typeof module!=='undefined')module.exports=Court;
