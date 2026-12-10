const concepts = [
  ['혈관','vascular','vessel'], ['종양','tumor','tumour','spheroid','스페로이드'],
  ['대조','무처리','control','untreated'], ['면적','넓이','area'], ['두께','굵기','폭','thickness','width'],
  ['길이','length'], ['정량','수치화','quantif'], ['생존','viability'], ['표적','target'],
  ['분할','segmentation','마스크','mask'], ['단백','protein'], ['유전체','genom'],
  ['비교','대비','compare'], ['손상','damage'], ['전처리','정리','정제','clean'],
  ['발표','슬라이드','presentation'], ['논문','문헌','paper'], ['코드','알고리즘','coding'],
  ['검증','재현','검산','validat'], ['관류','혈류','perfusion'], ['밀도','density']
];
const stop = new Set('저는 먼저 우선 합니다 좋겠습니다 싶습니다 같습니다 해요 하기 어떤 보고 무엇 대한 대해 것 같아요 이것 데이터 ai 답변'.split(' '));
const tasks = [
  ['요약','요점','핵심 정리','핵심을 정리','핵심만','summar'], ['번역','translate','translation','우리말로 옮','한국어로 옮','영어로 옮'],
  ['시각화','그래프','그래프로','plotting','visualiz','차트'], ['디버깅','debug','버그','코드 오류','코드의 오류','코드 에러'],
  ['슬라이드','피피티','ppt','발표자료','발표 자료'], ['문헌 검색','논문 검색','논문 찾','논문을 찾','문헌 탐색','literature search'],
  ['맞춤법','교정','윤문','proofread'], ['일정','스케줄','schedule'], ['전처리','결측값','결측치','누락값','데이터 정제']
];
function features(value, seminar) {
  const text = value.toLocaleLowerCase().normalize('NFKC');
  const atoms = new Set(concepts.flatMap((group,i)=>group.some(s=>text.includes(s))?['@'+i]:[]));
  for (let word of text.match(/[\p{L}\p{N}]+/gu) || []) {
    word=word.replace(/(?:합니다|합니다만|입니다|부터|에서|으로|보다|하고|하기|해요|을|를|에|의|로|와|과|이|가|은|는)$/u,'');
    if(word.length>1&&!stop.has(word)) atoms.add(word);
  }
  const compact=text.replace(/[^\p{L}\p{N}]/gu,'');
  const grams=new Set(Array.from({length:Math.max(0,compact.length-2)},(_,i)=>compact.slice(i,i+3)));
  const actions=new Set(seminar?tasks.flatMap((synonyms,i)=>synonyms.some(s=>text.includes(s))?[i]:[]):[]);
  return {atoms,grams,compact,actions,down:/감소|줄어|낮아|억제|decreas|inhibit/.test(text),up:/증가|늘어|높아|촉진|increas/.test(text),negative:/않|아니|없|not\b|without\b/.test(text)};
}
function overlap(a,b){let n=0;for(const v of a)if(b.has(v))n++;return n;}
export function alike(a,b) {
  if(a.compact===b.compact&&a.compact)return 1;
  if((a.down&&b.up)||(a.up&&b.down)||a.negative!==b.negative)return 0;
  const shared=overlap(a.atoms,b.atoms);
  let keys=0;for(const t of a.atoms)if(t[0]==='@'&&b.atoms.has(t))keys++;
  const lexical=2*overlap(a.grams,b.grams)/Math.max(1,a.grams.size+b.grams.size);
  const coefficient=shared/Math.max(1,Math.min(a.atoms.size,b.atoms.size));
  return Math.max(lexical*.97,keys>=2?.82:keys===1&&shared>=2?.69:0,coefficient*.76,a.actions && b.actions && overlap(a.actions,b.actions) ? .79 : 0);
}
const hash=s=>{let h=2166136261;for(const c of s)h=Math.imul(h^c.charCodeAt(0),16777619);return h>>>0;};
export function clusters(list, seminar = false) {
  const groups=[];
  for(const m of list) {
    const vector=features(m.text,seminar);let best=null,score=.58;
    for(const g of groups){
      const sim=alike(g.vector,vector);
      if(sim>score){best=g;score=sim;}
    }
    if(!best){best={id:m.id,vector,members:[]};groups.push(best);}
    best.members.push(m);
  }
  return groups;
}
const controllers=new WeakMap();
function controller(host) {
  const shell=document.createElement('div');shell.className='response-wall';
  const board=document.createElement('div');board.className='bubble-field';board.setAttribute('aria-label','참가자별 자유 답변');
  const nav=document.createElement('div');nav.className='wall-pages';
  const prev=document.createElement('button'),next=document.createElement('button'),pause=document.createElement('button'),count=document.createElement('span');
  for(const [e,label,face] of [[prev,'이전 답변 묶음','‹'],[next,'다음 답변 묶음','›'],[pause,'자동 넘김 멈춤','Ⅱ']]){e.type='button';e.setAttribute('aria-label',label);e.textContent=face;}
  nav.append(prev,count,next,pause);shell.append(board,nav);host.replaceChildren(shell);
  const cards=new Map();let items=[],pin='',last='',page=0,timer,paused=false,disposed=false;
  function resetTimer(pages) {
    clearTimeout(timer);if(pages>1&&!paused)timer=setTimeout(()=>{if(host.isConnected){page=(page+1)%pages;layout();}else dispose();},10000);
  }
  const observer=new ResizeObserver(()=>layout());observer.observe(board);
  function dispose(){if(disposed)return;disposed=true;clearTimeout(timer);observer.disconnect();controllers.delete(host);}
  function layout(){
    if(disposed||!host.isConnected){dispose();return;}
    const w=board.clientWidth,h=board.clientHeight;if(w<20||h<24)return;
    const sw=innerWidth;
    const cols=Math.max(1,Math.min(items.length<=6?3:4,Math.floor(w/Math.max(130,sw*.16))));
    const rows=Math.max(1,Math.min(4,Math.floor(h/Math.max(56,Math.min(108,innerHeight*.18)))));
    const cap=cols*rows, pages=Math.max(1,Math.ceil(items.length/cap));page=Math.min(page,pages-1);
    nav.hidden=pages<=1;count.textContent=(page+1)+' / '+pages;prev.onclick=()=>{page=(page+pages-1)%pages;layout();};next.onclick=()=>{page=(page+1)%pages;layout();};
    pause.onclick=()=>{paused=!paused;pause.textContent=paused?'▶':'Ⅱ';pause.setAttribute('aria-label',paused?'자동 넘김 재개':'자동 넘김 멈춤');layout();};
    const list=items.slice(Math.max(0,items.length-(page+1)*cap),Math.max(0,items.length-page*cap));
    if(pin&&page===0&&list.length&&!list.some(m=>m.id===pin)){const pinned=items.find(m=>m.id===pin);if(pinned)list[0]=pinned;}
    const active=new Set(list.map(x=>x.id));for(const [id,e] of cards)if(!active.has(id)){e.remove();cards.delete(id);}
    const dx=w/cols,dy=h/rows,cells=Array.from({length:cap},(_,i)=>({x:(i%cols+.5)*dx,y:(Math.floor(i/cols)+.5)*dy}));
    const used=[],colors=new Set();
    for(const group of clusters(list)){
      const seed=hash(group.id),anchors=[];let color=seed%6;
      if(colors.size<6)while(colors.has(color))color=(color+1)%6;
      colors.add(color);
      const rx=((seed%997)/997)*w,ry=((Math.floor(seed/997)%991)/991)*h;
      for(const m of group.members){
        const score=c=>{
          if(anchors.length)return -Math.min(...anchors.map(a=>Math.hypot(c.x-a.x,c.y-a.y)));
          const gap=used.length?Math.min(...used.map(a=>Math.hypot(c.x-a.x,c.y-a.y))):0;
          return gap*.9-Math.hypot(c.x-rx,c.y-ry)*.30;
        };
        let j=0;for(let i=1;i<cells.length;i++)if(score(cells[i])>score(cells[j]))j=i;
        const cell=cells.splice(j,1)[0];anchors.push(cell);used.push(cell);
        let card=cards.get(m.id),fresh=!card;
        if(fresh){
          card=document.createElement('button');card.type='button';card.className='answer-balloon';
          const name=document.createElement('strong'),reply=document.createElement('span');name.textContent=m.name;reply.textContent=m.text;
          card.append(name,reply);card.title=m.name+' · '+m.text;
          card.addEventListener('click',()=>{const dlg=document.createElement('dialog');dlg.className='bubble-detail';const a=document.createElement('strong'),b=document.createElement('p'),close=document.createElement('button');a.textContent=m.name;b.textContent=m.text;close.textContent='닫기';close.onclick=()=>dlg.close();dlg.append(a,b,close);document.body.append(dlg);dlg.addEventListener('close',()=>{dlg.remove();card.focus();},{once:true});dlg.showModal();});
          cards.set(m.id,card);board.append(card);
        }
        const nm=hash(m.id);card.dataset.ink=String(color);card.dataset.cluster=group.id;card.classList.toggle('is-pinned',m.id===pin);
        card.style.width=Math.max(30,dx-12)+'px';card.style.maxHeight=Math.max(26,dy-9)+'px';
        const ch=Math.min(card.offsetHeight,dy-9),cw=card.offsetWidth;
        // Group members sit on the closest free slots. Lean neighbouring edges together while keeping text rectangles disjoint.
        const centerY=group.members.length>1&&rows>1?(cell.y>h/2?cell.y-(dy-ch)*.35:cell.y+(dy-ch)*.35):cell.y;
        const x=Math.max(1,Math.min(w-cw-1,cell.x-cw/2)),y=Math.max(1,Math.min(h-ch-5,centerY-ch/2));
        const pos=(a,b)=>'translate3d('+Math.round(a)+'px,'+Math.round(b)+'px,0)';
        if(fresh){
          const startX=(nm%101)/100*Math.max(0,w-cw),startY=(Math.floor(nm/101)%101)/100*Math.max(0,h-ch);
          card.style.transform=pos(startX,startY);card.style.opacity='0';void card.offsetWidth;
        }
        card.style.opacity='1';card.style.transform=pos(x,y);
      }
    }
    resetTimer(pages);
  }
  return {update(messages,pinned){
    const joined=messages.map(x=>x.id).join(',')+'|'+(pinned?.id||'');
    if(joined===last)return;last=joined;pin=pinned?.id||'';items=messages.slice();
    if(pinned&&!items.some(x=>x.id===pinned.id))items.unshift(pinned);page=0;layout();
  },dispose};
}
export function showBubbles(host,messages,pinned) {
  let c=controllers.get(host);if(!c){c=controller(host);controllers.set(host,c);}c.update(messages,pinned);
}
export function clearBubbles(host){controllers.get(host)?.dispose();}

