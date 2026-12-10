import {
  api, app, brand, chart, copy, downloadQr, duration, esc, labels, liveRoom, notify,
  quote, remembered, remember, renderQr, roomPath, roomUrl, setTitle, timeLabel,
} from './client.mjs';
import { powerPointManifest } from './powerpoint.mjs';
import { paintGame, useServerTime } from './timed-quiz.mjs';

const hostKey = 'eungdap-presenter';
const questionTypes = { chat: '자유 답변', poll: '객관식' };

const configuredOptions = (options) => options.map((option) => option.trim()).filter(Boolean);

function quizOptions(question) {
  const options = configuredOptions(question.options).slice(0, 6);
  return '<option value="">정답 없음 · 일반 투표</option>' + options.map((option, index) =>
    `<option value="${index}"${index === question.correctChoice ? ' selected' : ''}>${esc(option)}</option>`).join('');
}

function rankingList(ranking, quiz) {
  if (!ranking || (!ranking.first && !quiz)) return '';
  const response = (person) => person ? `<span class="rank-name"><strong>${esc(person.name)}</strong>
    <span class="rank-tag">${esc(person.tag)}</span></span><span class="rank-time">
    ${person.elapsedMs === null ? '' : (person.elapsedMs / 1000).toFixed(2) + '초'}</span>` : '';
  return `<section class="rank-panel" aria-label="서버 접수 순위">
    ${ranking.first ? `<div class="first-response"><span>가장 빠른 응답</span>${response(ranking.first)}</div>` : ''}
    ${quiz || ranking.winners.length ? `<details${ranking.winners.length <= 5 ? ' open' : ''}>
      <summary><strong>정답 선착순</strong><span>${ranking.winners.length}명</span></summary>
      ${ranking.winners.length ? '<ol>' + ranking.winners.map((person) => '<li>' + response(person) + '</li>').join('') + '</ol>'
        : '<p class="field-hint">아직 접수된 정답이 없습니다.</p>'}</details>` : ''}
    <p class="field-hint">서버 접수 순서이며, 참가 번호로 같은 닉네임을 구분합니다.</p>
  </section>`;
}

function durationFields(minutes) {
  const unit = minutes % 1440 === 0 ? 1440 : minutes % 60 === 0 ? 60 : 1;
  return `<div class="duration-input">
    <input name="memory" id="memory" type="number" min="1" max="10080" value="${minutes / unit}" required>
    <select name="unit" aria-label="기억 시간 단위">
      ${[[1, '분'], [60, '시간'], [1440, '일']].map(([value, label]) =>
        `<option value="${value}"${value === unit ? ' selected' : ''}>${label}</option>`).join('')}
    </select></div>`;
}

function settingsInputs(values) {
  return `<div><label for="deck-title">발표 제목</label>
    <input id="deck-title" name="title" maxlength="70" value="${esc(values.title)}" placeholder="예. 세미나 질의응답" required></div>
    <div><label for="memory">참가자 기억 시간</label>${durationFields(values.rememberMinutes)}
    <p class="field-hint">같은 브라우저에서 첫 입장부터 적용됩니다.</p></div>`;
}

function fieldValues(form) {
  return {
    title: form.elements.title.value,
    rememberMinutes: Number(form.elements.memory.value) * Number(form.elements.unit.value),
  };
}

function actionButton(text, action, style = 'secondary', extra = '') {
  return `<button type="button" class="button ${style}" data-action="${action}" ${extra}>${text}</button>`;
}

function showLogin(code) {
  app.innerHTML = `<div class="center-page entry-page">${brand()}
    <section class="entry-card"><h1>관리자 로그인</h1><p>숫자 6자리 코드를 입력해 주세요.</p>
    <form id="login-form" class="stack-form">
      <label for="login-code">관리자 코드</label>
      <input id="login-code" name="loginCode" type="password" inputmode="numeric" pattern="[0-9]{6}" maxlength="6"
        title="숫자 6자리" autocomplete="off" enterkeyhint="go" required>
      <p class="field-error" role="alert" hidden></p>
      <button class="button primary" type="submit">로그인</button>
    </form></section>
    <a class="quiet-link" href="/">청중 입장</a>
  </div>`;
  document.querySelector('#login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const { target: form, submitter: button } = event;
    if (button.disabled) return;
    button.disabled = true;
    try {
      const { token } = await api('/host/login', { body: { code: form.elements.loginCode.value } });
      if (!remember(hostKey, token, true)) throw new Error('로그인하려면 브라우저 저장을 허용해 주세요.');
      await showPresenter(code, token);
    } catch (error) {
      const node = form.querySelector('.field-error');
      node.textContent = error.message;
      node.hidden = false;
    } finally {
      button.disabled = false;
    }
  });
}

function hostBar() {
  return `<header class="host-bar">${brand('/host')}
    <nav aria-label="발표자 메뉴"><a href="/host">내 발표</a>
    ${actionButton('로그아웃', 'logout', 'subtle')}</nav></header>`;
}

async function showListing(token) {
  const { decks } = await api('/host/decks', { token });
  let creationId = crypto.randomUUID();
  app.innerHTML = `<div class="host-shell">${hostBar()}
    <section class="host-heading"><h1>내 발표</h1></section>
    <div class="listing-grid">
      <section class="panel presentation-list"><h2>발표 목록</h2>
        ${decks.length ? `<ul>${decks.map((deck) => `<li><a href="${roomPath(deck.code, 'host')}">
          <span>${esc(deck.title)}</span><span class="listing-code">${deck.code}</span></a></li>`).join('')}</ul>` :
          '<p class="muted">새 발표를 만들어 참여 QR을 준비하세요.</p>'}</section>
      <section class="panel create-panel"><h2>새 발표</h2><form id="create-form" class="stack-form">
        ${settingsInputs({ title: '', rememberMinutes: 180 })}
        <p class="field-error" role="alert" hidden></p>
        <button class="button primary" type="submit">발표 만들기</button>
      </form></section>
    </div></div>`;
  app.querySelector('[data-action="logout"]').onclick = signOut;
  app.querySelector('#create-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const { target: form, submitter: button } = event;
    button.disabled = true;
    try {
      const payload = await api('/host/decks', {
        token, body: { ...fieldValues(form), questions: [], creationId },
      });
      location.assign(roomPath(payload.settings.code, 'host'));
    } catch (error) {
      if (error.status === 409) creationId = crypto.randomUUID();
      if (error.status === 401) return signOut();
      const field = form.querySelector('.field-error');
      field.textContent = error.message;
      field.hidden = false;
      button.disabled = false;
    }
  });
}

function signOut() {
  remember(hostKey, '', true);
  location.assign('/host');
}

function exportPanel(code) {
  return `<aside class="panel share-panel" id="share-area" aria-labelledby="share-title">
    <h2 id="share-title">참여 QR</h2>
    <div class="share-qr"><canvas role="img" aria-label="청중 참여 QR 코드"></canvas></div>
    <strong class="room-code">${code}</strong>
    <a class="join-preview" href="${roomPath(code)}" target="_blank" rel="noopener">청중 화면 미리보기<span class="outbound" aria-hidden="true"></span></a>
    <div class="share-actions">
      ${actionButton('QR 이미지 저장', 'download')}
      ${actionButton('참여 링크 복사', 'copy-join')}
    </div>
    <div class="share-screen">
      ${actionButton('영사 링크 복사', 'copy-screen')}
    </div>
  </aside>`;
}

function powerpointPanel(code) {
  return `<section class="panel powerpoint-panel" id="powerpoint-area" aria-labelledby="powerpoint-title">
    <h2 id="powerpoint-title">PowerPoint 슬라이드</h2>
    <p class="muted">슬라이드 안에서 참여 QR, 자유 답변과 공개된 투표 결과가 갱신됩니다.</p>
    <div class="powerpoint-actions">
      ${actionButton('추가 기능 파일(.xml) 저장', 'powerpoint-download', 'secondary')}
      <a class="button subtle" href="${roomPath(code, 'ppt')}?preview=1" target="_blank" rel="noopener">슬라이드 미리보기<span class="outbound" aria-hidden="true"></span></a>
    </div>
    <details><summary>PowerPoint에 넣는 방법</summary>
      <ol><li>이 발표에 연결된 추가 기능 파일을 저장합니다.</li>
      <li>PowerPoint에서 답변을 띄울 빈 슬라이드에 추가 기능을 삽입합니다.</li>
      <li>슬라이드 크기에 맞춰 배치한 뒤 쇼를 시작합니다.</li></ol>
      <p><a href="https://learn.microsoft.com/office/dev/add-ins/testing/create-a-network-shared-folder-catalog-for-task-pane-and-content-add-ins" target="_blank" rel="noopener">Windows에서 개인 추가 기능 등록</a></p>
      <p><a href="https://learn.microsoft.com/office/dev/add-ins/testing/sideload-office-add-ins-for-testing#manually-sideload-an-add-in-to-office-on-the-web" target="_blank" rel="noopener">PowerPoint 웹에서 추가 기능 등록</a></p>
    </details>
  </section>`;
}

async function showDeck(code, token) {
  const path = '/rooms/' + code;
  let staff = await api(path + '/host', { token });
  let editor = !staff.settings.questions.length;
  let draft = [];
  let pending = false;
  let syncing = false;
  let syncAgain = false;
  let syncTimer;
  let attendanceTimer;
  let stopStream;
  let controlsKey = '';
  let historyKey = '';
  let endTrigger;

  app.innerHTML = `<div class="host-shell">${hostBar()}
    <div class="host-heading room-page-heading">
      <div><h1 id="deck-heading"></h1><div class="deck-meta"><p id="deck-summary" class="muted"></p>
        <span id="connection" role="status">연결 중</span><span id="attendance-count" role="status"></span></div></div>
      <a class="button secondary open-screen" href="${roomPath(code, 'screen')}" target="_blank" rel="noopener">
        영사 화면 열기<span class="outbound" aria-hidden="true"></span></a>
    </div>
    <nav class="room-jumps" aria-label="발표 화면 바로가기">
      <a href="#run-area">진행</a><a href="#attendance-area">참가자</a><a href="#editor-area">질문</a>
      <a href="#share-area" aria-label="QR·영사">QR</a><a href="#powerpoint-area">PPT</a><a href="#history-area" aria-label="지난 회차">기록</a>
    </nav>
    <div class="presenter-grid">
      <div class="presenter-main">
        <section class="panel run-panel" id="run-area" aria-labelledby="run-title">
          <div id="controls"></div><div id="host-results"></div>
        </section>
        <section class="panel editor-panel" id="editor-area" aria-labelledby="editor-title"></section>
        <section class="panel history-panel" id="history-area" aria-labelledby="history-title">
          <h2 id="history-title">지난 회차</h2><div id="history-list"></div><div id="history-result"></div>
        </section>
      </div>
      <div class="presenter-side">
        <section class="panel attendance-panel" id="attendance-area" aria-labelledby="attendance-title">
          <div class="attendance-heading"><h2 id="attendance-title">참가자</h2><span class="muted" id="attendance-total"></span></div>
          <div id="attendance-list"></div>
        </section>
        ${exportPanel(code)}
        ${powerpointPanel(code)}
      </div>
    </div>
    <dialog id="end-dialog" aria-labelledby="end-title"><form method="dialog">
      <h2 id="end-title">이번 회차를 종료할까요?</h2>
      <p class="muted">응답과 순위를 지난 회차에 저장합니다.</p>
      <div class="dialog-actions"><button class="button secondary" value="cancel" autofocus>계속 진행</button>
        <button class="button primary" value="end">종료 및 저장</button></div>
    </form></dialog></div>`;
  renderQr(app.querySelector('.share-qr'), roomUrl(code));
  const endDialog = document.querySelector('#end-dialog');
  endDialog.addEventListener('close', () => {
    if (endDialog.returnValue === 'end' && endTrigger) command('end', endTrigger);
  });

  function showControls() {
    const { round, view, settings } = staff;
    const active = round && round.stage !== 'ended';
    const questions = active ? round.questions : settings.questions;
    const activeQuestion = active && view.question;
    const openIndex = questions.findIndex((question) => question.id === view.question?.id);
    const next = questions[openIndex + 1];
    const nextButton = next && openIndex >= 0 ? actionButton(
      '다음 질문 열기', 'open', 'secondary', 'data-question="' + esc(next.id) + '"',
    ) : '';
    const nextKey = JSON.stringify([round?.id, view.stage, view.question?.id, view.liveResults, view.contest?.generation,questions]);
    if (nextKey === controlsKey) return;
    controlsKey = nextKey;
    const focus = document.activeElement?.dataset;
    document.querySelector('#controls').innerHTML = `<div class="panel-heading">
      <div><h2 id="run-title">발표 진행</h2>
      <p class="muted">${view.question ? labels[view.stage] : '질문을 누르면 참가자 화면에 바로 열립니다.'}</p></div>
      ${active ? actionButton('회차 종료', 'end', 'subtle') :
        actionButton('새 회차 시작', 'start', 'primary', questions.length ? '' : 'disabled')}
    </div>
    ${questions.length ? `<div class="queue" aria-label="질문 목록">${questions.map((question, index) => {
      const current = question.id === activeQuestion?.id;
      return `<button class="queue-row" type="button" data-action="publish" data-question="${esc(question.id)}" aria-current="${current}">
        <span class="queue-number" aria-hidden="true">${index + 1}</span><span class="queue-text">${esc(question.prompt)}
          <span class="kind">${Number.isInteger(question.correctChoice) ? '정답형' : questionTypes[question.type]}</span></span>
        <span class="queue-action">${current ? view.stage === 'open' ? '진행 중' : '다시 열기' : '열기'}</span>
      </button>`;
    }).join('')}</div>` : '<p class="empty-text">아래에서 질문을 하나 이상 저장해 주세요.</p>'}
    ${activeQuestion ? `<div class="run-actions">
      ${view.contest ? (view.contest.phase==='done'?nextButton:'') : view.stage === 'open' ? actionButton('응답 마감', 'close', 'primary')
        : activeQuestion?.type === 'poll' && view.stage === 'closed'
          ? actionButton('결과 공개', 'reveal', 'primary') + nextButton
          : nextButton}
      ${view.contest?.candidate && !view.contest.confirmed ? actionButton('정답 · 당첨 확정','acceptdraw','primary')+actionButton('오답 제외 후 다시 추첨','redraw') : ''}
      ${!view.contest && activeQuestion && view.stage === 'open' && activeQuestion.type === 'poll' && !activeQuestion.quiz ?
        `<label class="toggle"><input type="checkbox" id="live-results" ${view.liveResults ? 'checked' : ''}> 실시간 결과 공개</label>` : ''}
    </div>` : ''}`;
    if (focus?.action === 'publish') app.querySelector('[data-action="publish"][data-question="' + CSS.escape(focus.question) + '"]')?.focus();
    else if (['start', 'open', 'close', 'reveal'].includes(focus?.action)) {
      const next = app.querySelector('#controls .run-actions .primary') ?? app.querySelector('#controls [data-action="end"]');
      next?.focus();
    }
  }

  function showResults() {
    const { view, tally, moderation, pinnedId, ranking } = staff;
    const target = document.querySelector('#host-results');
    const question = view.question;
    let content = '';
    if (question) {
      const summary = question.type === 'poll'
        ? chart(question, tally)
        : moderation.slice(-500).reverse().map((message) => `<div class="moderation-row${message.hidden ? ' is-hidden' : ''}">
          ${quote(message, pinnedId === message.id)}
          <div class="moderation-actions">
            ${!message.hidden ? actionButton(pinnedId === message.id ? '고정 해제' : '고정', 'pin', 'subtle', 'data-message="' + esc(message.id) + '"') : ''}
            ${!message.hidden ? actionButton(message.correct ? '정답 해제' : '정답 지정', 'correct', 'subtle', 'data-message="' + esc(message.id) + '"') : ''}
            ${actionButton(message.hidden ? '다시 표시' : '숨기기', 'hide', 'subtle', 'data-message="' + esc(message.id) + '"')}
          </div></div>`).join('');
      content = `<div class="result-heading"><h3>${esc(question.prompt)}</h3><span>${view.responseCount}${question.type === 'poll' ? '표' : '개 답변'}</span></div>
        ${question.type === 'poll' && !view.results ? '<p class="field-hint">선택지별 집계는 발표자 화면에만 표시 중입니다.</p>' : ''}
        ${question.type === 'chat'
          ? '<div class="moderation-list">' + (summary || '<p class="muted">첫 답변을 기다리는 중입니다.</p>') + '</div>'
          : summary}
        ${view.contest ? '<div id="staff-quiz"></div>' : rankingList(ranking, question.quiz)}`;
    }
    useServerTime(view,sync);
    if (target.lastContent === content) {const box=target.querySelector('#staff-quiz');if(box)paintGame(box,view,'ko');return;}
    const current = document.activeElement;
    const focused = current?.dataset;
    const wasExpanded = target.querySelector('details')?.open;
    target.innerHTML = content;
    target.lastContent = content;
    const game=target.querySelector('#staff-quiz');if(game)paintGame(game,view,'ko');
    if (wasExpanded !== undefined && target.querySelector('details')) target.querySelector('details').open = wasExpanded;
    if (focused?.message) target.querySelector(
      '[data-action="' + CSS.escape(focused.action) + '"][data-message="' + CSS.escape(focused.message) + '"]',
    )?.focus();
  }

  function showHistory() {
    const key = staff.settings.history.map(({ id }) => id).join('|');
    if (key === historyKey && document.querySelector('#history-list').childNodes.length) return;
    historyKey = key;
    document.querySelector('#history-list').innerHTML = staff.settings.history.length ?
      '<ul class="history-list">' + staff.settings.history.map((run) =>
        '<li>' + actionButton(timeLabel(run.startedAt, true) + ' 회차', 'history', 'secondary', 'data-round="' + esc(run.id) + '"') + '</li>').join('') + '</ul>'
      : '<p class="muted">종료된 회차가 여기에 표시됩니다.</p>';
  }

  function showAttendance() {
    const { online, guests, total } = staff.attendance ?? { online: 0, guests: [], total: 0 };
    const status = document.querySelector('#attendance-count');
    const count = '접속 중 ' + online + '명';
    if (status.textContent !== count) status.textContent = count;
    const target = document.querySelector('#attendance-list');
    const summary = '입장 ' + total + '명';
    const admitted = document.querySelector('#attendance-total');
    if (admitted.textContent !== summary) admitted.textContent = summary;
    const entries = guests.toSorted((a, b) => Number(b.online) - Number(a.online)).map(({ name, tag, online }) =>
      `<li><span class="attendance-name">${esc(name)}<small>${esc(tag)}</small></span>
        <span class="attendance-status${online ? ' is-online' : ''}">${online ? '접속 중' : '미접속'}</span></li>`);
    const content = entries.length ? '<ul class="attendance-names" aria-label="입장자 명단"' + (total > 6 ? ' tabindex="0"' : '') + '>' + entries.join('') + '</ul>'
      : '<p class="muted attendance-empty">아직 입장한 참가자가 없습니다.</p>';
    if (target.lastContent === content) return;
    const previous = target.querySelector('ul');
    const scroll = previous?.scrollTop;
    const focused = previous && document.activeElement === previous;
    target.innerHTML = content;
    target.lastContent = content;
    const list = target.querySelector('ul');
    if (list) {
      list.scrollTop = scroll ?? 0;
      if (focused) list.focus({ preventScroll: true });
    }
  }

  function render() {
    setTitle(staff.settings.title + ' 발표자');
    document.querySelector('#deck-heading').textContent = staff.settings.title;
    document.querySelector('#deck-summary').textContent = '참가자 기억 ' + duration(staff.settings.rememberMinutes)
      + (staff.view.participantLimit ? ' · 회차당 최대 ' + staff.view.participantLimit + '명' : '');
    showControls();
    showResults();
    showHistory();
    showAttendance();
  }

  function questionEditor(question, index) {
    return `<fieldset class="question-editor">
      <legend>질문 ${index + 1}</legend>
      <div class="editor-row"><div>
        <label for="type-${index}">응답 유형</label>
        <select id="type-${index}" data-index="${index}" data-field="type"><option value="chat"${question.type === 'chat' ? ' selected' : ''}>자유 답변</option>
        <option value="poll"${question.type === 'poll' ? ' selected' : ''}>객관식</option></select>
      </div>${actionButton('질문 삭제', 'remove-question', 'subtle', 'data-index="' + index + '"')}</div>
      <label for="award-${index}">참여 방식</label><select id="award-${index}" data-field="award" data-index="${index}">
        ${[['off','일반 참여'],['fastest','30초 · 정답 선착순'],['draw','30초 · 무작위 추첨']].map(([v,t])=>'<option value="'+v+'"'+((question.awardMode??'off')===v?' selected':'')+'>'+t+'</option>').join('')}</select>
      ${question.type==='chat' && question.awardMode && question.awardMode!=='off'?'<label for="aliases-'+index+'">인정할 단답 (한 줄에 하나, 비우면 발표자가 판정)</label><textarea data-field="aliases" id="aliases-'+index+'" data-index="'+index+'" rows="2">'+esc((question.acceptedAnswers??[]).join('\n'))+'</textarea>':''}
      <label for="prompt-${index}">질문 내용</label>
      <input id="prompt-${index}" data-index="${index}" data-field="prompt" maxlength="120" value="${esc(question.prompt)}" placeholder="청중에게 할 질문" required>
      ${question.type === 'poll' ? `<label class="option-label" for="options-${index}">선택지 (한 줄에 하나씩, 2~6개)</label>
        <textarea id="options-${index}" data-index="${index}" data-field="options" rows="3" placeholder="선택지 1&#10;선택지 2" required>${esc(question.options.join('\n'))}</textarea>
        <label class="option-label" for="correct-${index}">정답 선택</label>
        <select id="correct-${index}" data-index="${index}" data-field="correct">${quizOptions(question)}</select>` : ''}
    </fieldset>`;
  }

  function renderQuestionEditors() {
    document.querySelector('#question-editors').innerHTML = draft.map(questionEditor).join('');
  }

  function renderEditor() {
    const area = document.querySelector('#editor-area');
    area.innerHTML = `<div class="panel-heading"><div><h2 id="editor-title">발표 설정과 질문</h2>
      <p class="muted">진행 중에 저장한 질문은 다음 회차에 적용됩니다.</p></div>
      ${!editor ? actionButton('편집', 'edit', 'secondary') : ''}</div>
      ${editor ? `<form id="settings-form" class="stack-form">
        <div class="settings-grid">${settingsInputs(staff.settings)}</div><div id="question-editors"></div>
        <p class="field-error" role="alert" hidden></p>
        <div class="editor-footer">${actionButton('질문 추가', 'add-question')}<div>
        ${actionButton('편집 닫기', 'cancel-edit', 'subtle')}<button class="button primary" type="submit">설정 저장</button></div></div>
      </form>` : ''}`;
    if (editor) {
      draft = structuredClone(staff.settings.questions);
      renderQuestionEditors();
    }
  }

  function accept(payload) {
    if (payload.view.revision >= staff.view.revision) {
      staff = payload;
      render();
    }
  }

  async function sync() {
    if (syncing) {
      syncAgain = true;
      return;
    }
    syncing = true;
    try {
      accept(await api(path + '/host', { token }));
    } catch (error) {
      if (error.status === 401) return signOut();
      document.querySelector('#connection').textContent = '연결 확인 중';
    } finally {
      syncing = false;
      if (syncAgain) {
        syncAgain = false;
        scheduleSync();
      }
    }
  }

  function scheduleSync() {
    if (syncTimer) return;
    syncTimer = setTimeout(() => {
      syncTimer = undefined;
      sync();
    }, 140);
  }

  function stream() {
    return liveRoom(code, {
      view(view) { if (view.revision > staff.view.revision) scheduleSync(); },
      presence: scheduleSync,
      sync: scheduleSync,
      connection(text) {
        const target = document.querySelector('#connection');
        target.textContent = text;
        target.classList.toggle('connected', text === '실시간 연결');
      },
    });
  }

  async function command(operation, node, extra = {}) {
    if (pending) return;
    pending = true;
    const questionRow = node.dataset.action === 'publish';
    if (questionRow) node.setAttribute('aria-busy', 'true');
    else node.disabled = true;
    try {
      const updated = await api(path + '/command', { token, body: {
        operation, roundId: staff.round?.id,
        questionId: ['start', 'open'].includes(operation) ? node.dataset.question : staff.view.question?.id, ...extra,
      } });
      accept(updated);
    } catch (error) {
      if (error.status === 401) return signOut();
      notify(error.message, true);
      scheduleSync();
    } finally {
      pending = false;
      if (questionRow) node.removeAttribute('aria-busy');
      else node.disabled = false;
    }
  }

  app.addEventListener('input', (event) => {
    const { index, field } = event.target.dataset;
    if (field === 'prompt') draft[index].prompt = event.target.value;
    if (field === 'aliases') draft[index].acceptedAnswers=event.target.value.split('\n').map(v=>v.trim()).filter(Boolean);
    if (field === 'options') {
      const question = draft[index];
      const oldCorrect = configuredOptions(question.options)[question.correctChoice];
      question.options = event.target.value.split('\n');
      const changed = configuredOptions(question.options).indexOf(oldCorrect);
      question.correctChoice = changed < 0 ? null : changed;
      document.querySelector('#correct-' + index).innerHTML = quizOptions(question);
    }
  });
  app.addEventListener('change', (event) => {
    if (event.target.dataset.field === 'type') {
      const { index } = event.target.dataset;
      draft[index].type = event.target.value;
      renderQuestionEditors();
      document.querySelector('#type-' + index)?.focus();
    } else if (event.target.dataset.field === 'award') {
      const {index}=event.target.dataset;draft[index].awardMode=event.target.value;
      renderQuestionEditors();document.querySelector('#award-'+index)?.focus();
    } else if (event.target.dataset.field === 'correct') {
      draft[event.target.dataset.index].correctChoice = event.target.value === '' ? null : Number(event.target.value);
    } else if (event.target.id === 'live-results') {
      command('live', event.target, { enabled: event.target.checked });
    }
  });
  app.addEventListener('submit', async (event) => {
    if (event.target.id !== 'settings-form') return;
    event.preventDefault();
    const { target: form, submitter: button } = event;
    button.disabled = true;
    try {
      const questions = draft.map((question) => ({
        ...question, options: configuredOptions(question.options),
      }));
      accept(await api(path + '/settings', { token, body: { ...fieldValues(form), questions } }));
      editor = false;
      renderEditor();
      app.querySelector('[data-action="edit"]')?.focus();
      notify('발표 설정과 질문을 저장했습니다.');
    } catch (error) {
      if (error.status === 401) return signOut();
      const field = form.querySelector('.field-error');
      field.textContent = error.message;
      field.hidden = false;
    } finally {
      button.disabled = false;
    }
  });
  app.addEventListener('click', async (event) => {
    const node = event.target.closest('[data-action]');
    if (!node) return;
    if (node.dataset.action === 'publish') {
      if (staff.view.stage === 'open' && staff.view.question?.id === node.dataset.question) return;
      await command(staff.round && staff.round.stage !== 'ended' ? 'open' : 'start', node);
      return;
    }
    const action = node.dataset.action;
    if (action === 'logout') signOut();
    else if (action === 'download') downloadQr(app.querySelector('.share-qr'), code);
    else if (action === 'powerpoint-download') {
      try {
        const xml = await powerPointManifest(code, location.origin);
        const address = URL.createObjectURL(new Blob([xml], { type: 'application/xml;charset=utf-8' }));
        const link = document.createElement('a');
        link.href = address;
        link.download = 'sarangbang-' + code + '.xml';
        link.click();
        setTimeout(() => URL.revokeObjectURL(address), 1500);
      } catch (error) { notify(error.message, true); }
    }
    else if (action.startsWith('copy-')) {
      try {
        await copy(roomUrl(code, action === 'copy-screen' ? 'screen' : 'join'));
        notify('링크를 복사했습니다.');
      } catch (error) { notify(error.message, true); }
    } else if (action === 'edit' || action === 'cancel-edit') {
      editor = action === 'edit';
      renderEditor();
      app.querySelector(editor ? '#deck-title' : '[data-action="edit"]')?.focus();
    } else if (action === 'add-question') {
      if (draft.length >= 24) return notify('발표당 질문을 24개까지 저장할 수 있습니다.', true);
      draft.push({ id: crypto.randomUUID(), type: 'chat', prompt: '', options: [] });
      renderQuestionEditors();
      document.querySelector('#prompt-' + (draft.length - 1))?.focus();
    } else if (action === 'remove-question') {
      draft.splice(Number(node.dataset.index), 1);
      renderQuestionEditors();
      app.querySelector('[data-action="add-question"]')?.focus();
    } else if (action === 'history') {
      try {
        const run = await api(path + '/history?round=' + node.dataset.round, { token });
        document.querySelector('#history-result').innerHTML = `<section class="archive" aria-label="지난 회차 결과">
          <h3>${timeLabel(run.startedAt, true)} 회차 결과</h3>
          ${run.questions.map((question) => `<article><h4>${esc(question.prompt)}</h4>
            ${question.tally ? chart(question, question.tally) :
              question.messages.map((message) => quote(message)).join('') || '<p class="muted">기록된 답변이 없습니다.</p>'}
            ${rankingList(question.ranking, Number.isInteger(question.correctChoice))}</article>`).join('')}
        </section>`;
      } catch (error) { notify(error.message, true); }
    } else if (action==='redraw' || action==='acceptdraw') {
      await command(action,node,{generation:staff.view.contest?.generation});
    } else if (['start', 'open', 'close', 'reveal', 'end', 'hide', 'pin', 'correct'].includes(action)) {
      if (action === 'end') {
        if (typeof endDialog.showModal !== 'function') {
          if (window.confirm('이번 회차를 종료하고 저장할까요?')) await command('end', node);
          return;
        }
        endTrigger = node;
        endDialog.returnValue = '';
        endDialog.showModal();
        return;
      }
      await command(action, node, { messageId: node.dataset.message });
    }
  });
  render();
  renderEditor();
  stopStream = stream();
  const watchAttendance = () => setInterval(() => { if (!document.hidden) scheduleSync(); }, 15000);
  attendanceTimer = watchAttendance();
  window.addEventListener('pagehide', () => {
    stopStream?.();
    clearInterval(attendanceTimer);
    clearTimeout(syncTimer);
    syncTimer = undefined;
  });
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    stopStream = stream();
    attendanceTimer = watchAttendance();
  });
}

export async function showPresenter(code, token = remembered(hostKey, true)) {
  setTitle('발표자');
  if (!token) return showLogin(code);
  try {
    if (code) await showDeck(code, token);
    else await showListing(token);
  } catch (error) {
    if (error.status === 401) {
      remember(hostKey, '', true);
      return showLogin(code);
    }
    app.innerHTML = `<div class="center-page">${brand('/host')}<section class="entry-card">
      <h1>발표를 열 수 없습니다</h1><p>${esc(error.message)}</p><a class="button secondary" href="/host">내 발표로 돌아가기</a>
    </section></div>`;
  }
}
