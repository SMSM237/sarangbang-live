import { API_ORIGIN } from './config.mjs';
import { paintQr } from './qr.mjs';

export const app = document.querySelector('#app');
export const productName = '사랑방';
export const codePattern = /^[A-HJ-NP-Z2-9]{8}$/;
export const labels = {
  waiting: '질문 대기', open: '응답 받는 중', closed: '응답 마감', results: '결과 공개', ended: '회차 종료',
};
export const choiceLetters = 'ABCDEF';
export const esc = (value = '') => String(value).replace(/[&<>"']/g,
  (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

export function remembered(key, session = false) {
  try {
    return (session ? sessionStorage : localStorage).getItem(key) ?? '';
  } catch {
    return '';
  }
}

export function remember(key, value, session = false) {
  try {
    const storage = session ? sessionStorage : localStorage;
    if (value) storage.setItem(key, value);
    else storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export async function api(path, { token = '', body, signal } = {}) {
  let response;
  try {
    response = await fetch(API_ORIGIN + '/api' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: signal ?? AbortSignal.timeout?.(12000),
      cache: 'no-store',
      credentials: 'omit',
    });
  } catch (error) {
    throw Object.assign(new Error('서버에 연결할 수 없습니다. 인터넷 연결을 확인해 주세요.'), { status: 0, cause: error });
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !Object.keys(payload).length) {
    throw Object.assign(new Error(payload.error ?? '서버에 연결할 수 없습니다. 잠시 뒤 다시 시도해 주세요.'), { status: response.status });
  }
  return payload;
}

let noticeTimer;
export function notify(text, error = false) {
  const notice = document.querySelector('#notice');
  notice.textContent = text;
  notice.classList.toggle('is-error', error);
  notice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.hidden = true; }, error ? 6500 : 3400);
}

export function brand(href = '/') {
  return '<a class="brand" href="' + esc(href) + '"><span class="brand-mark" aria-hidden="true"></span>' + productName + '</a>';
}

export function setTitle(title) {
  document.title = title ? title + ' · ' + productName : productName;
}

export function roomPath(code, page = 'join') {
  return '/' + page + '/' + code;
}

export function roomUrl(code, page = 'join') {
  return new URL(roomPath(code, page), location.origin).href;
}

export function duration(minutes) {
  if (minutes % 1440 === 0) return minutes / 1440 + '일';
  if (minutes % 60 === 0) return minutes / 60 + '시간';
  return minutes + '분';
}

export function timeLabel(stamp, includeDate = false) {
  return new Intl.DateTimeFormat('ko-KR', {
    ...(includeDate ? { month: 'numeric', day: 'numeric' } : {}),
    hour: 'numeric', minute: '2-digit',
  }).format(stamp);
}

export function chart(question, values, byOption = null, inks = null, inkColor = null) {
  const total = values.reduce((sum, value) => sum + value, 0);
  const formatter = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 1 });
  return '<ul class="chart" aria-label="선택지별 투표 결과">' + question.options.map((option, index) => {
    const count = values[index];
    const share = total ? 100 * count / total : 0;
    const people = byOption?.[index] ?? [];
    const roster = people.length ? '<div class="poll-roster" aria-label="이 선택지를 고른 닉네임">' +
      people.slice(0, 3).map(name => '<span class="poll-person">'+esc(name)+'</span>').join('') +
      (people.length > 3 ? '<button type="button" class="more-voters" data-roster="'+index+'">+'+(people.length-3)+'명</button>' : '') + '</div>' : '';
    const dots = inks?.[index]?.length && inkColor ? '<div class="vote-inks" aria-hidden="true">' +
      inks[index].map(i => '<i style="background:'+inkColor(i,67)+'"></i>').join('') + '</div>' : '';
    return `<li class="chart-row">
      <div class="chart-label"><span class="letter">${choiceLetters[index]}</span><span>${esc(option)}</span>
        ${roster}<span class="chart-value"><span>${count}표</span> <strong>${formatter.format(share)}%</strong></span>
      </div><div class="bar-track" aria-hidden="true"><div class="bar-fill" style="--share:${share}%"></div></div>${dots}
    </li>`;
  }).join('') + '</ul>';
}

export function quote(message, pinned = false) {
  return `<article class="quote${pinned ? ' pinned' : ''}"><header>
    ${message.name ? '<strong>'+esc(message.name)+'</strong>' : ''}${pinned ? '<span>고정 답변</span>' : ''}</header>
    <p>${esc(message.text)}</p></article>`;
}

export function renderQr(container, url) {
  const canvas = container.querySelector('canvas');
  if (!canvas || canvas.dataset.url === url) return;
  try {
    paintQr(canvas, url);
    canvas.hidden = false;
    canvas.dataset.url = url;
  } catch (error) {
    canvas.hidden = true;
    notify(error.message, true);
  }
}

export function downloadQr(container, code) {
  const canvas = container.querySelector('canvas');
  if (!canvas || canvas.hidden) return notify('다운로드할 QR 이미지가 없습니다.', true);
  canvas.toBlob((blob) => {
    if (!blob) return notify('QR 이미지를 만들 수 없습니다.', true);
    const address = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = address;
    anchor.download = '사랑방-' + code + '.png';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(address), 2500);
  });
}

export async function copy(value) {
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    const field = document.createElement('textarea');
    const previous = document.activeElement;
    field.value = value;
    field.setAttribute('readonly', '');
    field.className = 'clip-copy';
    document.body.append(field);
    field.select();
    const copied = document.execCommand('copy');
    field.remove();
    previous?.focus();
    if (!copied) throw new Error('주소를 선택해 복사해 주세요.');
  }
}

export function statusView(title, text, href = '/', label = '돌아가기') {
  app.innerHTML = `<div class="center-page">${brand()}<section class="entry-card"><h1>${esc(title)}</h1>
    <p>${esc(text)}</p><a class="button secondary" href="${esc(href)}">${esc(label)}</a></section></div>`;
}

export function liveRoom(code, { view, sync, connection, presence, guestToken }) {
  const address = API_ORIGIN + '/api/rooms/' + code + '/events';
  let stream;
  let reconnect;
  let watchdog;
  let retry = 0;
  let active = false;
  let stopped = false;
  let lastSignal = Date.now();
  const close = () => {
    if (!stream) return;
    stream.onopen = stream.onmessage = stream.onerror = null;
    if ('onclose' in stream) stream.onclose = null;
    stream.close();
    stream = null;
  };
  function lost() {
    if (stopped) return;
    active = false;
    close();
    connection('재연결 중');
    clearTimeout(reconnect);
    reconnect = setTimeout(open, Math.min(9000, 700 * 2 ** Math.min(retry++, 4)));
  }
  function connected() {
    retry = 0;
    active = true;
    connection('실시간 연결');
    sync();
  }
  function receive(data) {
    lastSignal = Date.now();
    if (data === 'pong') return;
    try {
      const event = JSON.parse(data);
      if (event.type === 'presence') presence?.();
      else view(event);
    } catch (error) {
      console.error(error);
    }
  }
  async function openLocalGuest(url) {
    const controller = new AbortController();
    stream = { close: () => controller.abort() };
    try {
      const response = await fetch(url, { headers: { Authorization: 'Bearer ' + guestToken }, signal: controller.signal });
      if (!response.ok || !response.body) throw new Error('실시간 연결을 시작할 수 없습니다.');
      if (controller.signal.aborted) return;
      connected();
      let buffer = '';
      for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
        const blocks = (buffer + chunk).split('\n\n');
        buffer = blocks.pop();
        for (const block of blocks) {
          if (controller.signal.aborted) return;
          if (block.startsWith('data: ')) receive(block.slice(6));
        }
      }
    } catch {
      // Poll while the connection is being restored.
    }
    if (!controller.signal.aborted) lost();
  }
  function open() {
    if (stopped) return;
    close();
    const url = new URL(address, location.origin);
    if (!API_ORIGIN && guestToken) {
      void openLocalGuest(url);
      return;
    }
    if (API_ORIGIN) {
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
      try { stream = new WebSocket(url); } catch { lost();return; }
      stream.onclose = lost;
    } else {
      stream = new EventSource(url);
    }
    lastSignal = Date.now();
    stream.onopen = () => {
      if (API_ORIGIN && guestToken) stream.send('guest:' + guestToken);
      connected();
    };
    stream.onerror = lost;
    stream.onmessage = (event) => receive(event.data);
  }
  function wake() {
    if (document.hidden || stopped) return;
    if (!active) open();
    sync();
  }
  const fallback = setInterval(() => { if (!active && !document.hidden) sync(); }, 2500);
  const ping = setInterval(() => {
    if (API_ORIGIN && stream?.readyState === WebSocket.OPEN) stream.send('ping');
  }, 18000);
  watchdog = setInterval(() => {
    if (API_ORIGIN && active && !document.hidden && Date.now() - lastSignal > 48000) lost();
  }, 8000);
  window.addEventListener('online', wake);
  document.addEventListener('visibilitychange', wake);
  open();
  return () => {
    stopped = true;
    clearTimeout(reconnect);
    clearInterval(fallback);
    clearInterval(ping);
    clearInterval(watchdog);
    window.removeEventListener('online', wake);
    document.removeEventListener('visibilitychange', wake);
    close();
  };
}
