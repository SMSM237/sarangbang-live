import {esc} from './client.mjs';
const quizStyle=document.createElement('link');quizStyle.rel='stylesheet';quizStyle.href=new URL('./timed-quiz.css',import.meta.url);document.head.append(quizStyle);

const spanMs = 30000;
let offset=0;
let pulse;
let refreshAt=0;
let refreshView=null;
const shuffled = new Set();
export function useServerTime(view, sync) {
  if (view.contest && Number.isFinite(view.serverTime)) offset=view.serverTime-Date.now();
  refreshView=sync;
}
export function remaining(contest) { return Math.max(0,contest.deadline-Date.now()-offset); }
export function tickClocks() {
  const live=document.querySelectorAll('[data-quiz-deadline]');
  if(!live.length){clearInterval(pulse);pulse=null;return;}
  for(const clock of live){
    const left=remaining({deadline:Number(clock.dataset.quizDeadline)});
    const seconds=Math.ceil(left/1000), label=clock.querySelector('output');
    if(label.textContent!==String(seconds))label.textContent=String(seconds);
    clock.style.setProperty('--time-left',String(left/spanMs));
    clock.classList.toggle('last-seconds',seconds<=5);
    if(!left){
      for(const field of document.querySelectorAll('#chat-form textarea,#chat-form button,[data-choice]'))field.disabled=true;
      if(Date.now()-refreshAt>1250){refreshAt=Date.now();refreshView?.();}
    }
  }
  if(!pulse)pulse=setInterval(tickClocks,150);
}
export function clockMarkup(contest) {
  return '<div class="quiz-clock" data-quiz-deadline="'+Number(contest.deadline)+'"><output aria-label="Seconds remaining">30</output><span>s</span><i aria-hidden="true"></i></div>';
}
export function gameMarkup(view, language='en', projection=false) {
  const c=view.contest, en=language==='en', word=(a,b)=>en?a:b;
  if(!c)return '';
  const seconds=ms=>(ms/1000).toFixed(2)+' s';
  const roundName=c.mode==='draw'?word('Random draw','무작위 추첨'):word('Fastest correct answers','정답 선착순');
  const intro=projection ? '<p class="quiz-kicker">'+roundName+'</p><h1>'+esc(view.question.prompt)+'</h1>' : '';
  if(c.phase==='open'){
    const options=projection && view.question.type==='poll'?'<ol class="quiz-options">'+view.question.options.map((v,i)=>'<li><b>'+String.fromCharCode(65+i)+'</b>'+esc(v)+'</li>').join('')+'</ol>':'';
    return '<div class="quiz-card">'+intro+clockMarkup(c)+options+'<p class="quiz-count">'+view.responseCount+word(' submitted','명 제출')+'</p></div>';
  }
  if(c.mode==='fastest'){
    const rows=(c.ranking??[]).map((r,i)=>'<li><b>'+String(i+1).padStart(2,'0')+'</b><strong>'+esc(r.name)+'</strong><span>'+esc(r.answer)+'</span><time>'+seconds(r.elapsedMs)+'</time></li>').join('');
    return '<div class="quiz-card">'+intro+'<p class="quiz-kicker">'+word('Time is up','응답 마감')+'</p>'+(rows?'<ol class="quiz-ranking">'+rows+'</ol>':'<p>'+word('No verified correct answers yet.','확인된 정답이 없습니다.')+'</p>')+'</div>';
  }
  if(!c.candidate)return '<div class="quiz-card">'+intro+'<p>'+word('No eligible responses remain.','추첨할 응답이 없습니다.')+'</p></div>';
  const r=c.candidate,key=view.roundId+'|'+view.question.id+'|'+c.generation;
  const recent=Date.now()+offset-c.drawnAt<4500 && !shuffled.has(key) && !c.confirmed;
  if(recent)shuffled.add(key);
  return '<div class="quiz-card">'+intro+'<div class="draw-result'+(recent?' draw-on':'')+(c.confirmed?' draw-confirmed':'')+'"><div class="shuffle-tickets" aria-hidden="true"><i>?</i><i>?</i><i>?</i></div><div class="draw-person"><p class="quiz-kicker">'+(c.confirmed?word('Winner','당첨 확정'):word('Drawn for review','추첨 후보 · 정답 확인'))+'</p><strong>'+esc(r.name)+'</strong><blockquote>'+esc(r.answer)+'</blockquote><time>'+seconds(r.elapsedMs)+'</time></div></div></div>';
}
export function paintGame(host,view,language='en',projection=false) {
  const c=view.contest;
  const key=JSON.stringify([view.roundId,view.question.id,c.phase,c.generation,c.confirmed,c.ranking,language,projection]);
  if(host.dataset.gameKey!==key){
    host.innerHTML=gameMarkup(view,language,projection);host.dataset.gameKey=key;
    if(projection && c.phase==='done' && !matchMedia('(prefers-reduced-motion: reduce)').matches){
      host.firstElementChild?.animate([{opacity:.88},{opacity:1}],{duration:360,easing:'ease-out'});
    }
  }
  const count=host.querySelector('.quiz-count');if(count)count.textContent=view.responseCount+(language==='en'?' submitted':'명 제출');
  tickClocks();
}

