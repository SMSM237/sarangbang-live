export const quizDurationMs = 30_000;

export function configureTimedQuestion(target, input, ensure) {
  const mode = input.awardMode ?? 'off';
  ensure(['off', 'fastest', 'draw'].includes(mode), 400, '선정 방식을 확인해 주세요.');
  if (mode === 'off') return;
  target.awardMode = mode;
  if (target.type === 'poll') {
    ensure(Number.isInteger(target.correctChoice), 400, '시간제 객관식에는 정답을 선택해 주세요.');
  } else {
    const aliases = input.acceptedAnswers ?? [];
    ensure(Array.isArray(aliases) && aliases.length <= 20 && aliases.every(v => typeof v==='string' && v.trim().length && v.length <= 80),400,'단답 정답은 80자 이하로 최대 20개까지 입력해 주세요.');
    target.acceptedAnswers = [...new Set(aliases.map(v=>v.trim().normalize('NFC')))];
  }
}

function normalize(answer) {
  return String(answer).normalize('NFKC').trim().toLowerCase()
    .replace(/\s+/gu,'')
    .replace(/(\p{L})\.(?=\p{L}|$)/gu,'$1')
    .replace(/[.!?。！？]+$/u,'');
}
export function quizResponses(q, data) {
  if (!q?.awardMode) return [];
  const excluded=new Set(data.quizDraw?.excluded ?? []);
  const rows = q.type === 'poll' ? Object.entries(data.votes).map(([id,v])=>({
    id, name:v.name, answer:q.options[v.choice], at:v.at, order:v.order, correct:v.choice===q.correctChoice,
  })) : data.messages.filter(m=>!m.hidden).map((m,index)=>({
    id:m.guestId, name:m.name, answer:m.text, at:m.at, order:index,
    correct:Boolean(m.correct) || Boolean(q.acceptedAnswers?.some(a=>normalize(a)===normalize(m.text))),
  }));
  return rows.filter(r=>!excluded.has(r.id)).sort((a,b)=>a.at-b.at || a.order-b.order);
}
function publicRow(row, data) {
  return {name:row.name,answer:row.answer,elapsedMs:Math.max(0,row.at-data.openedAt)};
}
function randomIndex(n) {
  const limit = Math.floor(0x100000000/n)*n;
  const buf = new Uint32Array(1);
  do {crypto.getRandomValues(buf);} while(buf[0]>=limit);
  return buf[0]%n;
}
export function drawCandidate(q, data, now) {
  const draw = data.quizDraw ??= {excluded:[],version:0};
  const manual=q.type==='chat' && !q.acceptedAnswers?.length;
  const candidates=quizResponses(q,data).filter(r=>manual || r.correct);
  draw.id=candidates.length ? candidates[randomIndex(candidates.length)].id : null;
  draw.at=now;draw.confirmed=false;draw.version++;
}
export function finishQuiz(round, q, data, now) {
  round.stage='results';round.live=false;
  if (q.awardMode==='draw' && !data.quizDraw) drawCandidate(q,data,now);
}
export function quizView(q, round, data) {
  if(!q?.awardMode)return null;
  const done=round.stage==='results';
  const result={mode:q.awardMode,deadline:data.openedAt+quizDurationMs,phase:done?'done':'open'};
  if(!done)return result;
  const rows=quizResponses(q,data);
  if(q.awardMode==='fastest'){
    result.ranking=rows.filter(r=>r.correct).slice(0,3).map(r=>publicRow(r,data));return result;
  }
  const draw=data.quizDraw;
  const hit=rows.find(r=>r.id===draw?.id);
  return {...result,generation:draw?.version??0,drawnAt:draw?.at??0,confirmed:!!draw?.confirmed,
    candidate:hit?publicRow(hit,data):null,excludedCount:draw?.excluded.length??0};
}
export function reviewDraw(q, round, data, body, now, ensure) {
  const draw=data.quizDraw;
  ensure(q.awardMode==='draw' && round.stage==='results' && draw,409,'추첨이 끝난 뒤 선택해 주세요.');
  ensure(Number.isInteger(body.generation) && body.generation===draw.version,409,'새 추첨 결과가 있습니다. 다시 확인해 주세요.');
  ensure(draw.id && !draw.confirmed,409,'판정할 후보가 없습니다.');
  if(body.operation==='acceptdraw'){draw.confirmed=true;draw.version++;return;}
  draw.excluded.push(draw.id);drawCandidate(q,data,now);
}

