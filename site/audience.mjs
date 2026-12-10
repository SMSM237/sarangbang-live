import {
  api, app, brand, chart, choiceLetters, codePattern, duration, esc, labels,
  liveRoom, notify, quote, remember, remembered, renderQr, roomPath, roomUrl, setTitle, statusView,
} from './client.mjs';
import { showBubbles, clearBubbles } from './response-wall.mjs';
import { anonymousBubbles, closeAnonymousWall, inkColor } from './anonymous-wall.mjs';
import { clockMarkup, paintGame, remaining, tickClocks, useServerTime } from './timed-quiz.mjs';

export function showEntry() {
  app.innerHTML = `<div class="center-page entry-page">${brand()}
    <section class="entry-card">
      <h1>발표에 참여하기</h1>
      <p>발표 화면에 나온 코드를 입력하세요.</p>
      <form id="code-form">
        <label for="code">참여 코드</label>
        <div class="paired">
          <input id="code" name="code" class="code-input" maxlength="10" placeholder="영문·숫자 8자리" autocapitalize="characters" autocomplete="off" required>
          <button class="button primary" type="submit">입장하기</button>
        </div>
        <p class="field-error" role="alert" hidden></p>
      </form>
    </section>
    <a class="quiet-link" href="/host">발표자 화면</a>
  </div>`;
  const form = document.querySelector('#code-form');
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const input = form.elements.code;
    const code = input.value.replace(/[\s-]/g, '').toUpperCase();
    if (!codePattern.test(code)) {
      const error = form.querySelector('.field-error');
      error.textContent = '영문과 숫자 8자리 코드를 확인해 주세요.';
      error.hidden = false;
      input.setAttribute('aria-invalid', 'true');
      input.focus();
    } else location.assign(roomPath(code));
  });
}

export async function showAudience(code, mode) {
  const projection = mode === 'screen' || mode === 'ppt';
  const slide = mode === 'ppt';
  const officeSlide = slide && !new URLSearchParams(location.search).has('preview');
  const compactFrame=matchMedia('(min-aspect-ratio: 3/1) and (max-height: 320px)');
  const clockOverride=new URLSearchParams(location.search).get('clock');
  const clockTarget=()=>document.documentElement.dataset.clockQuestion||clockOverride||'';
  const path = '/rooms/' + code;
  app.innerHTML = '<div class="center-page"><p role="status">발표에 연결하고 있습니다.</p></div>';
  const key = 'eungdap-guest:' + code;
  let token = projection ? '' : remembered(key);
  let me = null;
  let state = null;
  let connection = projection ? '연결 중' : '입장 전';
  let layoutKey = '';
  let expirationTimer;
  let busy = false;
  let refreshing = false;
  let lastConfirmedAt = 0;
  let expired = false;
  let draft = '';
  let chatId = '';
  let stopStream;

  function setConnection(text) {
    connection = text;
    const indicator = document.querySelector('#connection');
    if (indicator) {
      indicator.textContent = text;
      indicator.classList.toggle('connected', text === '실시간 연결');
    }
  }

  function scheduleExpiry() {
    clearTimeout(expirationTimer);
    if (me) expirationTimer = setTimeout(sync, me.remainingMs + 250);
  }

  function closeStream() {
    stopStream?.();
    stopStream = undefined;
  }

  function monitorRoom() {
    const admitted = me && (me.admitted !== false || state.stage === 'ended');
    if (projection || admitted) {
      stopStream ??= liveRoom(code, { view: apply, sync, connection: setConnection, guestToken: token });
    } else {
      closeStream();
      setConnection(me ? '입장 대기' : '입장 전');
    }
  }

  function apply(payload, fromApi = false) {
    const updated = fromApi ? payload.view : payload;
    if (!updated || updated.code !== code) return;
    useServerTime(updated,sync);
    lastConfirmedAt=Date.now();
    if (projection && state && state.roundId===updated.roundId && state.revision===updated.revision &&
        state.contest?.generation===updated.contest?.generation && state.contest?.confirmed===updated.contest?.confirmed) return;
    const sameQuestion = state?.question?.id === updated.question?.id && state?.roundId === updated.roundId;
    const earlier = state && state.revision > updated.revision;
    const newlyConfirmed = officeSlide && !clockTarget() && !compactFrame.matches && sameQuestion && !earlier && state?.contest?.confirmed===false && updated.contest?.confirmed===true;
    const clockFinished = officeSlide && clockTarget()===updated.question?.id && sameQuestion && !earlier
      && state?.contest?.phase==='open' && updated.contest?.phase==='done';
    if (!earlier) {
      if (state && !sameQuestion) {
        draft = '';
        chatId = '';
        if (me) {
          me = { ...me, choice: null };
          if (state.stage === 'ended' && updated.stage !== 'ended') me.admitted = undefined;
        }
      }
      state = updated;
    }
    if (fromApi) {
      if (!earlier || sameQuestion) me = payload.member;
      if (token && !payload.member && !earlier && !projection) {
        expired = true;
        token = '';
        remember(key, '');
      }
      scheduleExpiry();
    }
    render();
    monitorRoom();
    if(newlyConfirmed){
      // PowerPoint can retain the last static WebView surface after the draw.
      // Re-open the projection once when its winner is confirmed. An initial
      // load of an already confirmed question does not enter this branch.
      const target=new URL(location.href);
      const stamp=updated.roundId+'.'+updated.question.id+'.'+updated.contest.generation;
      if(target.searchParams.get('award')!==stamp){
        target.searchParams.set('award',stamp);
        if(document.documentElement.lang==='en')target.searchParams.set('lang','en');
        setTimeout(()=>{if(state?.roundId===updated.roundId && state.question?.id===updated.question.id && state.contest?.confirmed)location.replace(target.href);},220);
      }
    }
    // A presentation-mode WebView may retain its last live second after
    // canvas activity stops. Refresh the compact frame once on expiration.
    if(clockFinished){
      const target=new URL(location.href), stamp=updated.roundId+'.'+updated.contest.deadline;
      if(target.searchParams.get('closed')!==stamp){
        target.searchParams.set('closed',stamp);
        target.searchParams.set('clock',updated.question.id);
        if(document.documentElement.lang==='en')target.searchParams.set('lang','en');
        setTimeout(()=>{if(state?.question?.id===updated.question.id && state.contest?.phase==='done')location.replace(target.href);},160);
      }
    }
    if (!fromApi && !earlier && !sameQuestion && token) sync();
  }

  async function sync() {
    if (refreshing) return;
    refreshing = true;
    const requestedToken = token;
    try {
      const payload = await api(path, { token: requestedToken,
        ...(slide ? {signal:AbortSignal.timeout(3500)} : {}) });
      if (requestedToken === token) apply(payload, true);
      else apply(payload.view);
    } catch (error) {
      if (!state) {
        if (error.status === 404) statusView('발표를 찾을 수 없습니다', error.message);
        else statusView('발표에 연결할 수 없습니다', error.message, location.pathname, '다시 시도');
      }
      else setConnection('연결 확인 중');
    } finally {
      refreshing = false;
    }
  }

  function waitingText() {
    if (state.stage === 'ended') return ['이번 발표가 끝났습니다', '참여해 주셔서 감사합니다.'];
    return ['질문을 기다리는 중', '곧 이 화면에서 답할 수 있습니다.'];
  }

  function projectionBody() {
    if (!state.question) {
      return `<div class="stage-wait"><h1 id="question-title">${esc(state.stage === 'ended' ? '참여해 주셔서 감사합니다' : state.title)}</h1>
        <p>${state.stage === 'ended' ? '이번 회차가 끝났습니다.' : 'QR로 접속해 함께 답해 주세요.'}</p></div>`;
    }
    const compact = state.question.options.length >= 5 || state.question.prompt.length > 64;
    return `<div class="stage-question${compact ? ' dense-question' : ''}"><div class="stage-status"><span class="status-text">${labels[state.stage]}</span>
      <span id="answer-count" class="answer-count"></span></div>
      <h1 id="question-title" class="${state.question.prompt.length > 64 ? 'long-title' : ''}">${esc(state.question.prompt)}</h1><div id="live-content" class="live-content"></div></div>`;
  }

  function renderAnonymousProjection() {
    let surface = app.querySelector('.answers-only');
    if (!surface) {
      const old = app.querySelector('#live-content'); if (old) clearBubbles(old);
      app.innerHTML = '<section class="answers-only" aria-label="실시간 답변"><aside class="rank-strip" aria-label="빠른 응답 순위" aria-hidden="true"><span>빠른 응답</span><ol aria-live="polite"></ol></aside><div id="live-content"></div><span class="wall-sr" role="status" id="connection"></span></section>';
      surface = app.querySelector('.answers-only');
    }
    const section = surface.querySelector('#live-content');
    surface.classList.toggle('ranked',Boolean(state.showFastestNames));
    const strip=surface.querySelector('.rank-strip'), ordered=strip.querySelector('ol');
    const names=state.showFastestNames ? (state.fastestNames ?? []).slice(0,3) : [];
    strip.setAttribute('aria-hidden',String(!names.length));
    while(ordered.childElementCount>names.length)ordered.lastElementChild.remove();
    names.forEach((name,i)=>{
      let item=ordered.children[i];
      if(!item){item=document.createElement('li');item.innerHTML='<small></small><strong></strong>';ordered.append(item);}
      if(item.lastElementChild.textContent!==name){
        item.firstElementChild.textContent=(i+1)+'위';item.lastElementChild.textContent=name;
      }
    });
    const key = ['anonymous',state.roundId,state.question?.id].join('|');
    if (key !== layoutKey) { closeAnonymousWall(section); section.replaceChildren(); section.lastContent = null; layoutKey = key; }
    if (state.question?.type === 'chat') {
      anonymousBubbles(section,state.messages);
    } else {
      const content = state.results ? chart(state.question,state.results,null,state.optionInks,inkColor)
        : '<span class="wall-sr">' + (state.question ? '투표 결과 공개 대기' : '답변 대기 중') + '</span>';
      if (content !== section.lastContent) { section.innerHTML = content; section.lastContent = content; }
    }
    setConnection(connection);
  }
  function renderProjection() {
    if(slide && (clockTarget() || compactFrame.matches)){
      let surface=app.querySelector('.ppt-quiz-clock');
      if(!surface){
        const old=app.querySelector('#live-content');if(old){closeAnonymousWall(old);clearBubbles(old);}
        app.innerHTML='<section class="ppt-quiz-clock" aria-label="Live quiz countdown"></section>';
        surface=app.firstElementChild;layoutKey='';
      }
      const correct=Boolean(clockTarget() && state.question?.id===clockTarget());
      const contest=correct?state.contest:null;
      const phase=contest?.phase==='open'?'open':contest?'closed':'waiting';
      const key=phase+'|'+(contest?.deadline||0);
      if(surface.dataset.state!==key){
        const clock=phase==='open'?clockMarkup(contest):('<div class="quiz-clock"><output>'+ (phase==='closed'?'0':'30')+'</output><span>s</span></div>');
        const status=phase==='open'?'Time remaining':phase==='closed'?'Time is up':'Host starts timer';
        surface.innerHTML=clock+'<strong>'+status+'</strong>';
        surface.dataset.state=key;surface.dataset.phase=phase;
      }
      if(phase==='open')tickClocks();
      return;
    }
    if(state.contest){
      let surface=app.querySelector('.timed-stage');
      if(!surface){
        const old=app.querySelector('#live-content');if(old){closeAnonymousWall(old);clearBubbles(old);}
        app.innerHTML='<section class="timed-stage" aria-label="Quiz"></section>';surface=app.firstElementChild;layoutKey='';
      }
      paintGame(surface,state,document.documentElement.lang==='en'?'en':'ko',true);return;
    }
    if (state.anonymousAnswers) return renderAnonymousProjection();
    const page = document.querySelector('.projection');
    if (!page) {
      const old = app.querySelector('#live-content'); if (old) closeAnonymousWall(old);
      app.innerHTML = `<section class="projection${slide ? ' slide-projection' : ''}" aria-label="${slide ? 'PowerPoint 실시간 답변' : '영사 화면'}">
        <header class="stage-header"><span id="screen-title"></span>
          ${slide ? '' : '<button class="button subtle projection-tool" id="fullscreen" type="button">전체 화면</button>'}</header>
        <div class="stage-layout"><div id="stage-body" class="stage-body"></div>
          <aside class="stage-join"><p>휴대폰으로 참여</p><div class="qr-surface">
            <canvas role="img" aria-label="휴대폰 참여 QR 코드"></canvas></div>
            ${slide ? '' : `<a href="${roomPath(code)}" id="short-origin">${esc(location.host)}</a>`}
            <strong class="room-code">${code}</strong>
          </aside></div>
        <footer class="stage-footer">${slide ? '<span class="brand">사랑방</span>' : brand()}<span id="connection"></span></footer>
      </section>`;
      const fullScreenButton = document.querySelector('#fullscreen');
      const supportsFullscreen = document.fullscreenEnabled && typeof document.documentElement.requestFullscreen === 'function';
      const updateScreenButton = () => {
        fullScreenButton.textContent = document.fullscreenElement ? '전체 화면 나가기'
          : app.classList.contains('stage-immersive') ? '영사 모드 나가기' : supportsFullscreen ? '전체 화면' : '영사 모드';
      };
      fullScreenButton?.addEventListener('click', async () => {
        try {
          if (document.fullscreenElement) await document.exitFullscreen();
          else if (supportsFullscreen && !app.classList.contains('stage-immersive')) {
            await document.documentElement.requestFullscreen();
          } else app.classList.toggle('stage-immersive');
        } catch {
          app.classList.toggle('stage-immersive');
        }
        updateScreenButton();
      });
      if (fullScreenButton) {
        document.addEventListener('fullscreenchange', updateScreenButton);
        updateScreenButton();
      }
      renderQr(app, roomUrl(code));
    }
    document.querySelector('#screen-title').textContent = state.title;
    const next = [state.roundId, state.question?.id, state.stage, !state.question && state.title].join('|');
    if (layoutKey !== next) {
      const prior = document.querySelector('#live-content');
      if (prior) clearBubbles(prior);
      document.querySelector('#stage-body').innerHTML = projectionBody();
      layoutKey = next;
    }
    setConnection(connection);
    updateAnswers();
  }

  function audienceBody() {
    if (!me) {
      return `<div class="audience-intro"><h1 id="question-title">발표에 참여하기</h1>
        ${expired ? '<p class="inline-alert" role="status">기억 시간이 끝났습니다. 이름을 다시 입력해 주세요.</p>' : ''}
        <form id="join-form" class="stack-form">
          <label for="name">이름 또는 닉네임</label>
          <input id="name" name="name" maxlength="24" placeholder="${state.anonymousAnswers ? '참가자용 닉네임' : '화면에 표시할 이름'}" autocomplete="nickname" aria-describedby="remember-hint" required>
          <button type="submit" class="button primary">참여하기</button>
        </form><p class="field-hint" id="remember-hint">이 브라우저에서 ${duration(state.rememberMinutes)} 동안 이름을 기억합니다.${state.showFastestNames ? ' 질문마다 먼저 답한 세 명의 닉네임이 발표 화면의 순위에 표시됩니다.' : ''}</p></div>`;
    }
    if (me.admitted === false && state.stage !== 'ended') {
      return `<div class="audience-intro"><h1 id="question-title" tabindex="-1">현재 입장 인원이 가득 찼습니다</h1>
        <p>한 회차에 최대 ${state.participantLimit}명이 참여할 수 있습니다.</p>
        <button type="button" class="button primary seat-retry" id="seat-retry">입장 다시 시도</button></div>`;
    }
    if (!state.question) {
      const [title, hint] = waitingText();
      return `<div class="audience-intro" aria-live="polite"><h1 id="question-title">${title}</h1><p>${hint}</p></div>`;
    }
    const question = state.question;
    const open = state.stage === 'open';
    return `<div class="audience-question">
      <div class="question-meta"><span class="status-text">${labels[state.stage]}</span><span id="answer-count" class="answer-count"></span></div>
      <h1 id="question-title" tabindex="-1">${esc(question.prompt)}</h1>
      ${question.quiz && open ? '<p class="quiz-hint">처음 고른 답이 제출됩니다.</p>' : ''}
      ${state.contest ? '<div id="timed-guest"></div><p class="rank-disclosure">한 번만 제출할 수 있습니다. 선정되면 닉네임과 답변이 화면에 표시됩니다.</p>' : state.showFastestNames && open ? '<p class="rank-disclosure">이 질문에 먼저 답한 세 명은 닉네임이 순위에 표시됩니다.</p>' : ''}
      ${question.type === 'poll' && open ? `<p class="vote-name-note">${state.anonymousAnswers ? '발표 화면에는 선택지별 표 수와 비율이 익명으로 표시됩니다.' : '결과가 공개되면 선택지 옆에 내 닉네임이 표시됩니다.'}</p><div class="choices" aria-label="선택지">${question.options.map((option, index) =>
        `<button class="choice" type="button" data-choice="${index}" aria-pressed="false">
          <span class="letter" aria-hidden="true">${choiceLetters[index]}</span><span>${esc(option)}</span><span class="selected-mark" aria-hidden="true"></span>
        </button>`).join('')}</div>` : ''}
      <p id="vote-confirmation" class="vote-confirmation" aria-live="polite" hidden></p>
      ${question.type === 'chat' && open ? `<form id="chat-form" class="chat-form">
        <label for="answer">내 답변</label>
        <textarea id="answer" name="answer" maxlength="240" rows="2" placeholder="짧은 답변을 적어 주세요" required>${esc(draft)}</textarea>
        <div class="chat-actions"><span id="length" class="muted">${draft.length}/240</span>
          <button class="button primary" type="submit">답변 보내기</button></div>
      </form>` : ''}
      <div id="live-content" class="live-content"></div>
    </div>`;
  }

  function updateAnswers() {
    if(state?.contest && !projection){
      const box=document.querySelector('#timed-guest');if(box)paintGame(box,state,'ko');
      const locked=!remaining(state.contest)||state.contest.phase!=='open'||me?.quizSubmitted||busy;
      app.querySelectorAll('#chat-form textarea,#chat-form button,[data-choice]').forEach(el=>{el.disabled=Boolean(locked);});
      const receipt=document.querySelector('#vote-confirmation');if(receipt){receipt.hidden=!me?.quizSubmitted;receipt.textContent=me?.quizSubmitted?'제출 완료':'';}
      const n=document.querySelector('#answer-count');if(n)n.textContent=state.responseCount+'명 제출';
      return;
    }
    const count = document.querySelector('#answer-count');
    if (count) count.textContent = state.responseCount + (state.question?.type === 'poll' ? '표' : '개 답변');
    const section = document.querySelector('#live-content');
    if (section && state.question) {
      const question = state.question;
      if (projection && question.type === 'chat' && (state.messages.length || state.pinned)) {
        showBubbles(section, state.messages, state.pinned);
        section.lastContent = null;
        return;
      }
      clearBubbles(section);
      let content = '';
      if (question.type === 'poll') {
        if (state.results) {
          const correct = question.options[state.correctChoice];
          content = (correct ? '<p class="correct-answer"><strong>정답</strong> ' + esc(correct) + '</p>' : '') + chart(question, state.results, state.optionNames);
        }
        else if (projection) {
          content = '<ul class="stage-options">' + question.options.map((option, index) =>
            '<li><span class="letter">' + choiceLetters[index] + '</span><span>' + esc(option) + '</span></li>').join('') + '</ul>';
        } else if (state.stage !== 'open') {
          content = '<p class="muted end-note">발표자가 결과를 공개하면 여기에 나타납니다.</p>';
        }
      } else {
        const others = state.messages.filter((message) => message.id !== state.pinned?.id);
        const recent = others.slice(projection ? -(state.pinned ? 2 : 3) : -10).reverse();
        const replies = (state.pinned ? quote(state.pinned, true) : '') + recent.map((message) => quote(message)).join('');
        content = replies
          ? '<div class="replies" aria-label="최근 답변">' + replies + '</div>'
          : '<p class="muted end-note">' + (state.stage === 'open' ? '첫 답변을 기다리고 있습니다.' : '등록된 답변이 없습니다.') + '</p>';
      }
      if (section.lastContent !== content) {
        section.innerHTML = content;
        section.lastContent = content;
      }
    }
    if (!projection && me && state.question?.type === 'poll') {
      const confirmation = document.querySelector('#vote-confirmation');
      if (!confirmation) return;
      const locked = state.question.quiz && me.choice !== null;
      app.querySelectorAll('[data-choice]').forEach((button) => {
        button.setAttribute('aria-pressed', String(Number(button.dataset.choice) === me.choice));
        button.disabled = busy || locked;
      });
      confirmation.hidden = me.choice === null;
      const label = me.choice === null ? '' : state.question.options[me.choice];
      const text = label ? (locked ? '제출 완료 · ' : '내 선택 · ') + label : '';
      if (confirmation.textContent !== text) confirmation.textContent = text;
    }
  }

  function render() {
    if (!state) return;
    setTitle(slide ? state.title + ' PowerPoint' : projection ? state.title + ' 영사 화면' : state.title);
    if (projection) return renderProjection();
    if (!document.querySelector('.audience-page')) {
      app.innerHTML = `<section class="audience-page">
        <header class="audience-header">${brand()}<span id="connection" role="status"></span></header>
        <div class="audience-sheet"><div class="room-heading"><span id="room-title"></span><span id="guest-name"></span></div>
          <section id="audience-body" aria-labelledby="question-title"></section>
        </div>
        <footer class="audience-footer">참여 코드 <strong>${code}</strong><span id="member-tag" hidden></span></footer>
      </section>`;
    }
    document.querySelector('#room-title').textContent = state.title;
    document.querySelector('#guest-name').textContent = me?.name ?? '';
    const memberTag = document.querySelector('#member-tag');
    memberTag.hidden = !me;
    if (me) memberTag.textContent = '내 참가 번호 ' + me.tag;
    setConnection(connection);
    const next = [state.roundId, state.question?.id, state.stage, Boolean(me), me?.admitted, !me && state.rememberMinutes, expired, state.anonymousAnswers, state.showFastestNames].join('|');
    if (layoutKey !== next) {
      const body = document.querySelector('#audience-body');
      const wasInBody = body.contains(document.activeElement);
      body.innerHTML = audienceBody();
      layoutKey = next;
      if (wasInBody && state.question && me) body.querySelector('#question-title')?.focus();
    }
    const split = Boolean(me && me.admitted !== false && state.stage === 'open' && (state.question?.type === 'chat' || state.results));
    document.querySelector('.audience-page').classList.toggle('wide-content', split);
    document.querySelector('.audience-question')?.classList.toggle('split-content', split);
    updateAnswers();
  }

  async function submit(action, body, button) {
    if (busy) return false;
    busy = true;
    if (button) button.disabled = true;
    try {
      const response = await api(path + '/' + action, { token, body });
      if (response.token) {
        token = response.token;
        expired = false;
        if (!remember(key, token)) notify('브라우저 저장을 사용할 수 있어야 다시 입장할 때 이름이 복구됩니다.', true);
      }
      apply(response, true);
      return true;
    } catch (error) {
      notify(error.message, true);
      if (error.status === 401 || error.status === 409) await sync();
      return false;
    } finally {
      busy = false;
      if (button) button.disabled = false;
      updateAnswers();
    }
  }

  app.addEventListener('submit', async (event) => {
    if (projection) return;
    event.preventDefault();
    const form = event.target;
    if (form.id === 'join-form') {
      await submit('join', { name: form.elements.name.value }, event.submitter);
    } else if (form.id === 'chat-form') {
      const questionId = state.question.id;
      const submitted = draft;
      chatId ||= crypto.randomUUID();
      const sent = await submit('chat', { id: chatId, text: submitted, roundId: state.roundId, questionId }, event.submitter);
      if (sent && state.question?.id === questionId) {
        if (draft === submitted) {
          draft = '';
          chatId = '';
          form.elements.answer.value = '';
          if (form.isConnected) form.querySelector('#length').textContent = '0/240';
        }
        if (form.isConnected) form.elements.answer.focus();
        notify('답변을 보냈습니다.');
      }
    }
  });
  app.addEventListener('input', (event) => {
    if (event.target.id === 'answer') {
      if (draft !== event.target.value) chatId = '';
      draft = event.target.value;
      document.querySelector('#length').textContent = draft.length + '/240';
    }
  });
  app.addEventListener('click', (event) => {
    if (event.target.closest('#seat-retry')) {
      sync();
      return;
    }
    const choice = event.target.closest('[data-choice]');
    if (choice && me) {
      submit('vote', { choice: Number(choice.dataset.choice), shareName: !state.anonymousAnswers, roundId: state.roundId, questionId: state.question.id }, choice);
    }
  });
  app.addEventListener('click', event => {
    const button=event.target.closest('[data-roster]');if(!button || !state?.results)return;
    const i=Number(button.dataset.roster), dlg=document.createElement('dialog');dlg.className='bubble-detail';
    const h=document.createElement('strong'),names=document.createElement('p'),close=document.createElement('button');
    h.textContent=state.question.options[i];names.textContent=(state.optionNames?.[i]||[]).join(' · ');close.textContent='닫기';close.onclick=()=>dlg.close();
    dlg.append(h,names,close);document.body.append(dlg);dlg.addEventListener('close',()=>{dlg.remove();button.focus();},{once:true});dlg.showModal();
  });
  let officePoll;
  function resumeSlide() {
    if (!slide) return;
    // The socket sends the current view on connection. Start it alongside the
    // first GET, so a slow transport cannot hold up the other one at show entry.
    monitorRoom();
    void sync();
    if (!officePoll) officePoll=setInterval(()=>{
      const gap=!state || state.question ? 550 : 1500;
      if(Date.now()-lastConfirmedAt>=gap)void sync();
    },300);
  }
  if (slide) {
    window.addEventListener('sarangbang:quiz-clock',()=>{if(state)renderProjection();});
    compactFrame.addEventListener?.('change',()=>{if(state)renderProjection();});
    window.addEventListener('sarangbang:language',()=>{if(state?.contest)renderProjection();});
    window.addEventListener('sarangbang:view', resumeSlide);
    window.addEventListener('focus', resumeSlide);
    window.addEventListener('pageshow', resumeSlide);
    resumeSlide();
  }
  await sync();
  window.addEventListener('pagehide', () => {
    closeStream();
    clearTimeout(expirationTimer);
    clearInterval(officePoll);officePoll=undefined;
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted && state) {
      monitorRoom();
      sync();
    }
  });
}
