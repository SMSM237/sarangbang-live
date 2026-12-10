import { clusters } from './response-wall.mjs';

const sessions = new WeakMap();
const limit = (value, lo, hi) => Math.max(lo, Math.min(hi, value));

export function inkColor(slot, light = 86) {
  const i = Number.isSafeInteger(slot) && slot >= 0 ? slot : 0;
  const h = (162 + i * 137.507764) % 360;
  return 'hsl(' + h.toFixed(3) + ' ' + (56 + i % 4 * 4) + '% ' + (light + (i % 3)) + '%)';
}

function seed(id) {
  let n = 2166136261;
  for (const c of id) n = Math.imul(n ^ c.charCodeAt(0), 16777619);
  n=Math.imul(n^(n>>>16),0x85ebca6b);n=Math.imul(n^(n>>>13),0xc2b2ae35);
  return (n^(n>>>16))>>>0;
}
function overlaps(a, b) {
  return a.x < b.x+b.w && b.x < a.x+a.w && a.y < b.y+b.h && b.y < a.y+a.h;
}
function contains(a, b) {
  return a.x <= b.x && a.y <= b.y && a.x+a.w >= b.x+b.w && a.y+a.h >= b.y+b.h;
}
function takeSpace(free, r) {
  const next = [];
  for (const f of free) {
    if (!overlaps(f,r)) { next.push(f); continue; }
    if (r.x > f.x) next.push({...f,w:r.x-f.x});
    if (r.x+r.w < f.x+f.w) next.push({x:r.x+r.w,y:f.y,w:f.x+f.w-r.x-r.w,h:f.h});
    if (r.y > f.y) next.push({...f,h:r.y-f.y});
    if (r.y+r.h < f.y+f.h) next.push({x:f.x,y:r.y+r.h,w:f.w,h:f.y+f.h-r.y-r.h});
  }
  return next.filter((r,i) => !next.some((other,j) =>
    j !== i && contains(other,r) && (!contains(r,other) || j < i)));
}

// Each answer is born at a point independent of its meaning. For a sparse wall,
// choose a separated seed so its birth can be seen before attraction begins.
function birthPlaces(items,w,h,sizes,gap) {
  const positions=new Map(), previous=[];
  for (const [i,m] of items.entries()) {
    const box=sizes.get(m.text);
    const insetX=box.w/2+gap,insetY=box.h/2+gap;
    let best, separation=-1;
    for(let j=0;j<(i>0&&i<7?32:1);j++){
      const k=seed(m.id+'-'+j), u=(k%1009)/1008, v=(Math.floor(k/1009)%1013)/1012;
      const x=limit((i===0?.42+.16*u:.12+.76*u)*w,insetX,w-insetX);
      const y=limit((i===0?.41+.18*v:.13+.74*v)*h,insetY,h-insetY);
      // Text lengths vary considerably. Separate the visible edges, rather
      // than just the centres, before allowing a new reply to be attracted.
      const nearest=previous.length ? Math.min(...previous.slice(-7).map(q=>Math.hypot(
        Math.max(0,Math.abs(x-q.x)-(box.w+q.w)/2),Math.max(0,Math.abs(y-q.y)-(box.h+q.h)/2)))) : 0;
      if(nearest>separation){best={x,y,w:box.w,h:box.h};separation=nearest;}
      if(nearest>Math.min(w,h)*.23)break;
    }
    positions.set(m.id,best);previous.push(best);
  }
  return positions;
}
function layoutPage(items, w, h, sizes, gap, births,groupOf) {
  let free = [{x:0,y:0,w,h}];
  const placements = [], related = new Map();
  const centers=new Map();
  for (const m of items) {
    const group=groupOf.get(m.id),center=centers.get(group) ?? {x:0,y:0,n:0},birth=births.get(m.id);
    center.x+=birth.x;center.y+=birth.y;center.n++;centers.set(group,center);
  }
  for (const center of centers.values()){center.x/=center.n;center.y/=center.n;}
  for (const m of items) {
    const size = sizes.get(m.text), bw=size.w+gap, bh=size.h+gap;
    const group = groupOf.get(m.id), family=related.get(group) || [];
    const {x:anchorX,y:anchorY}=centers.get(group), birth=births.get(m.id);
    let best = null, bestScore = Infinity;
    for (const rect of free) {
      if (rect.w<bw || rect.h<bh) continue;
      const cx = x => limit(Math.round(x),rect.x,rect.x+rect.w-bw);
      const cy = y => limit(Math.round(y),rect.y,rect.y+rect.h-bh);
      if (!family.length) {
        const x=cx(anchorX-bw/2), y=cy(anchorY-bh/2);
        const score = Math.hypot(x+bw/2-anchorX,y+bh/2-anchorY);
        if (score<bestScore) { bestScore=score; best={x,y}; }
      } else for (const q of family) {
        const mx=q.x+q.w/2,my=q.y+q.h/2;
        const angle=Math.atan2(birth.y-my,birth.x-mx), ux=Math.cos(angle),uy=Math.sin(angle);
        const reach=Math.min((q.w+bw)/(2*Math.max(.0001,Math.abs(ux))),(q.h+bh)/(2*Math.max(.0001,Math.abs(uy))));
        const tangent=[mx+ux*reach-bw/2,my+uy*reach-bh/2];
        const candidates=[tangent,[q.x+q.w,my-bh/2],[q.x-bw,my-bh/2],[mx-bw/2,q.y+q.h],[mx-bw/2,q.y-bh]];
        for (const [tx,ty] of candidates) {
          const x=cx(tx), y=cy(ty);
          const score=Math.hypot(x-tx,y-ty)+.24*Math.hypot(x-tangent[0],y-tangent[1])+.08*Math.hypot(x+bw/2-birth.x,y+bh/2-birth.y);
          if(score<bestScore){bestScore=score;best={x,y};}
        }
      }
    }
    if(!best) break;
    const r={...best,w:bw,h:bh};
    placements.push({m,group,x:best.x+gap/2,y:best.y+gap/2});
    free=takeSpace(free,r); family.push(r); related.set(group,family);
  }
  return placements;
}

function detail(card, text) {
  const dialog=document.createElement('dialog'), body=document.createElement('p'), close=document.createElement('button');
  dialog.className='read-answer';dialog.setAttribute('aria-label','답변 전문');
  body.textContent=text;close.type='button';close.textContent='닫기';
  close.onclick=()=>dialog.close();
  dialog.append(body,close);document.body.append(dialog);
  dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close();});
  dialog.addEventListener('close',()=>{dialog.remove();if(card.isConnected)card.focus();},{once:true});
  dialog.showModal();
}

function anonymousController(host) {
  host.innerHTML='<div class="quiet-surface"><div class="quiet-board" role="group" aria-label="자유 답변"></div><nav class="quiet-pages" aria-label="답변 묶음" hidden><button type="button" aria-label="이전 답변 묶음">‹</button><output></output><button type="button" aria-label="다음 답변 묶음">›</button><button type="button" class="latest-answers" hidden>최신</button></nav></div>';
  const board=host.querySelector('.quiet-board'), nav=host.querySelector('nav'), status=nav.querySelector('output');
  const [prev,next,latest]=nav.querySelectorAll('button');
  const probe=document.createElement('button');
  probe.type='button';probe.tabIndex=-1;probe.className='reply-pill size-probe';probe.setAttribute('aria-hidden','true');board.append(probe);
  const sizes=new Map(), cards=new Map();
  let items=[],pages=[],births=new Map(),page=0,follow=true,startId='',stamp=null,sizeKey='',raf=0,disposed=false;
  let waiting=new Set(),targets=[],magnetTimer=0,holdUntil=0,firstBirthAt=0,queued=false,layoutTimer=0;
  const lastPosition=new Map();
  const newestPage=()=>Math.max(0,pages.findIndex(group=>group.some(r=>r.m.id===items.at(-1)?.id)));
  function switchTo(direction) {
    if(queued){queued=false;recalc();}
    clearTimeout(magnetTimer);holdUntil=0;waiting.clear();
    follow=direction==='latest';
    const n=follow?newestPage():direction==='first'?0:direction==='last'?pages.length-1:page+direction;
    page=limit(n,0,pages.length-1);
    startId=pages[page]?.[0]?.m.id ?? '';paint();
  }
  prev.onclick=()=>switchTo(-1);next.onclick=()=>switchTo(1);latest.onclick=()=>switchTo('latest');
  nav.onkeydown=e=>{if(e.key==='Home'||e.key==='End'){e.preventDefault();switchTo(e.key==='Home'?'first':'last');}};
  function settle(){
    clearTimeout(magnetTimer);
    if(performance.now()<holdUntil){magnetTimer=setTimeout(settle,holdUntil-performance.now()+5);return;}
    holdUntil=0;firstBirthAt=0;
    for(const {m,x,y} of targets){
      const c=cards.get(m.id);if(!c)continue;
      c.style.left=x+'px';c.style.top=y+'px';
    }
  }
  function paint() {
    const group=pages[page] || [], active=new Set(group.map(r=>r.m.id));
    nav.hidden=pages.length<=1;
    status.textContent=(page+1)+' / '+Math.max(1,pages.length)+' · '+items.length+'개';
    prev.disabled=page===0;next.disabled=page>=pages.length-1;latest.hidden=follow;
    for(const [id,c] of cards) if(!active.has(id)){c.remove();cards.delete(id);}
    targets=group;
    const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
    const animate=group.some(p=>waiting.has(p.m.id)) && !reduced;
    const attracting=new Set(animate?group.filter(p=>waiting.has(p.m.id)).map(p=>p.group):[]);
    if(animate){
      const now=performance.now();if(!firstBirthAt)firstBirthAt=now;
      holdUntil=Math.min(firstBirthAt+1050,now+610);
    }
    for(const {m,group:family,x,y} of group) {
      let c=cards.get(m.id);
      if(!c) {
        c=document.createElement('button');c.type='button';c.className='reply-pill';
        c.textContent=m.text;c.dataset.reply=m.id;c.onclick=()=>detail(c,m.text);
        c.style.setProperty('--bubble-fill',inkColor(m.ink));c.style.setProperty('--bubble-line',inkColor(m.ink,67));
        board.append(c);cards.set(m.id,c);
        if(animate && waiting.has(m.id)){
          const birth=births.get(m.id), box=sizes.get(m.text);
          c.style.left=Math.round(birth.x-box.w/2)+'px';c.style.top=Math.round(birth.y-box.h/2)+'px';
          c.classList.add('born');c.addEventListener('animationend',()=>c.classList.remove('born'),{once:true});
        }else if(attracting.has(family)){
          const previous=lastPosition.get(m.id), birth=births.get(m.id),box=sizes.get(m.text);
          const reuse=previous?.key===sizeKey;
          c.style.left=(reuse?previous.x:Math.round(birth.x-box.w/2))+'px';
          c.style.top=(reuse?previous.y:Math.round(birth.y-box.h/2))+'px';
        }else{c.style.left=x+'px';c.style.top=y+'px';}
      }
      c.dataset.cluster=family;
      lastPosition.set(m.id,{x,y,key:sizeKey});
    }
    waiting.clear();settle();
  }
  function recalc() {
    cancelAnimationFrame(raf);clearTimeout(layoutTimer);raf=0;if(disposed||!host.isConnected)return;
    const w=board.clientWidth,h=board.clientHeight;
    if(w<35||h<35)return;
    const font=parseFloat(getComputedStyle(probe).fontSize);
    const gap=Math.max(6,Math.round(font*.42));
    const measureKey=[w,h,font].join('|');
    if(measureKey!==sizeKey){sizes.clear();sizeKey=measureKey;}
    // Content widths are native browser measurements in the same typeface and box model as the replies.
    for(const m of items)if(!sizes.has(m.text)){
      probe.textContent=m.text;sizes.set(m.text,{w:probe.offsetWidth,h:probe.offsetHeight});
    }
    probe.textContent='';
    const maxItems=limit(Math.floor(w*h/(font*font*65)),6,36);
    births=birthPlaces(items,w,h,sizes,gap);
    const families=clusters(items,true), groupOf=new Map(),ordered=[];
    for(const g of families)for(const m of g.members){ordered.push(m);groupOf.set(m.id,g.id);}
    const place=batch=>layoutPage(batch,w,h,sizes,gap,births,groupOf);
    pages=[];let at=0;
    while(at<ordered.length){
      let group=place(ordered.slice(at,at+maxItems));
      if(!group.length) break;
      const next=ordered[at+group.length],last=group.at(-1).group;
      if(next && groupOf.get(next.id)===last && group[0].group!==last){
        // Move the boundary before the family so a late matching reply can meet
        // its earlier partner, including when they originally arrived pages apart.
        const first=group.findIndex(r=>r.group===last);
        group=place(ordered.slice(at,at+first));
      }
      pages.push(group);at+=group.length;
    }
    if(!pages.length)pages.push([]);
    const preserved=startId?pages.findIndex(group=>group.some(o=>o.m.id===startId)):-1;
    page=follow?newestPage():preserved<0?Math.min(page,pages.length-1):preserved;
    startId=pages[page]?.[0]?.m.id ?? '';paint();
  }
  function schedule(){
    if(raf||disposed)return;
    raf=requestAnimationFrame(recalc);
    // A PowerPoint WebView may temporarily suspend animation frames during a view switch.
    layoutTimer=setTimeout(recalc,75);
  }
  const observer=new ResizeObserver(schedule);observer.observe(board);
  document.fonts?.ready.then(()=>{if(!disposed){sizes.clear();schedule();}});
  return {update(messages){
    const key=messages.map(m=>m.id+'@'+m.ink).join('|');if(key===stamp)return;
    if(!follow && items.length<messages.length && items.every((m,i)=>m.id===messages[i].id)){
      items=messages;stamp=key;queued=true;
      status.textContent=(page+1)+' / '+pages.length+' · '+items.length+'개';latest.hidden=false;return;
    }
    const before=new Set(items.map(m=>m.id)),added=messages.filter(m=>!before.has(m.id));
    if(follow && (stamp!==null || messages.length===1) && added.length<=5) for(const m of added)waiting.add(m.id);
    items=messages;stamp=key;schedule();
  },dispose(){disposed=true;observer.disconnect();cancelAnimationFrame(raf);clearTimeout(layoutTimer);clearTimeout(magnetTimer);host.replaceChildren();sessions.delete(host);}};
}
export function anonymousBubbles(host,messages) {
  let c=sessions.get(host);if(!c){c=anonymousController(host);sessions.set(host,c);}
  c.update(messages);
}
export function closeAnonymousWall(host){sessions.get(host)?.dispose();}
