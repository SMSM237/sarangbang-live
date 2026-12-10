import { configureTimedQuestion, finishQuiz, quizDurationMs, quizView, reviewDraw } from './timed-quiz.mjs';
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const utf8 = new TextEncoder();
const roomCodePattern = /^[A-HJ-NP-Z2-9]{8}$/;
const tokenPattern = /^[a-f0-9]{64}$/;
const idPattern = /^[a-f0-9-]{36}$/;
const adminCodePattern = /^[0-9]{6}$/;
const maximumBodySize = 48 * 1024;
const noContent = { 'Cache-Control': 'no-store' };
export const roomParticipantLimit = 100;
export const roomConnectionLimit = 128;

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function ensure(condition, status, message) {
  if (!condition) throw new HttpError(status, message);
}

export function json(data, status = 200, headers = {}) {
  return Response.json(data, { status, headers: { ...noContent, ...headers } });
}

export function errorResponse(error) {
  if (error instanceof HttpError) return json({ error: error.message }, error.status);
  console.error(error);
  return json({ error: '서버에서 요청을 처리하지 못했습니다. 다시 시도해 주세요.' }, 500);
}

export function exclusive() {
  let tail = Promise.resolve();
  return (task) => {
    const next = tail.then(task);
    tail = next.catch(() => {});
    return next;
  };
}

async function readBody(request) {
  ensure(request.headers.get('content-type')?.toLowerCase().startsWith('application/json'),
    415, '요청 형식을 확인해 주세요.');
  ensure(request.body, 400, '입력 내용을 확인해 주세요.');
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let content = '';
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      ensure(size <= maximumBodySize, 413, '입력 내용이 너무 깁니다.');
      content += decoder.decode(value, { stream: true });
    }
    const result = JSON.parse(content + decoder.decode());
    ensure(result && typeof result === 'object' && !Array.isArray(result),
      400, '입력 내용을 확인해 주세요.');
    return result;
  } catch (error) {
    await reader.cancel().catch(() => {});
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, '입력 내용을 읽을 수 없습니다.');
  }
}

function clean(value, max, label) {
  const result = typeof value === 'string' ? value.trim().normalize('NFC') : '';
  ensure(result.length > 0 && [...result].length <= max && !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(result),
    400, label + '을(를) 1~' + max + '자로 입력해 주세요.');
  return result;
}

function deckSettings(body) {
  ensure(Number.isInteger(body.rememberMinutes) && body.rememberMinutes >= 1 && body.rememberMinutes <= 10080,
    400, '기억 시간은 1분에서 7일 사이로 설정해 주세요.');
  ensure(Array.isArray(body.questions) && body.questions.length <= 24,
    400, '질문은 발표당 24개까지 저장할 수 있습니다.');
  const provided = new Set();
  const questions = body.questions.map((entry) => {
    ensure(entry && ['chat', 'poll'].includes(entry.type), 400, '질문 유형을 선택해 주세요.');
    const id = idPattern.test(entry.id) && !provided.has(entry.id) ? entry.id : crypto.randomUUID();
    provided.add(id);
    const question = { id, type: entry.type, prompt: clean(entry.prompt, 120, '질문'), options: [] };
    if (entry.type === 'poll') {
      ensure(Array.isArray(entry.options) && entry.options.length >= 2 && entry.options.length <= 6,
        400, '객관식 선택지를 2~6개 입력해 주세요.');
      question.options = entry.options.map((option) => clean(option, 56, '선택지'));
      ensure(new Set(question.options).size === question.options.length, 400, '서로 다른 선택지를 입력해 주세요.');
      const correct = entry.correctChoice ?? null;
      ensure(correct === null || (Number.isInteger(correct) && correct >= 0 && correct < question.options.length),
        400, '정답으로 지정할 선택지를 확인해 주세요.');
      question.correctChoice = correct;
    }
    configureTimedQuestion(question,entry,ensure);
    return question;
  });
  const settings = { title: clean(body.title, 70, '발표 제목'), rememberMinutes: body.rememberMinutes, questions };
  if (Object.hasOwn(body, 'anonymousAnswers')) {
    ensure(typeof body.anonymousAnswers === 'boolean', 400, '답변 공개 방식을 확인해 주세요.');
    settings.anonymousAnswers = body.anonymousAnswers;
  }
  if (Object.hasOwn(body, 'showFastestNames')) {
    ensure(typeof body.showFastestNames === 'boolean', 400, '응답 순위 표시 설정을 확인해 주세요.');
    settings.showFastestNames = body.showFastestNames;
  }
  return settings;
}

function bytesToHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function digest(value) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', utf8.encode(value)));
}

async function codeFor(creationId) {
  const bytes = await digest(creationId);
  let value = bytes.slice(0, 5).reduce((sum, byte) => sum * 256 + byte, 0);
  let code = '';
  for (let index = 0; index < 8; index += 1) {
    code = alphabet[value % 32] + code;
    value = Math.floor(value / 32);
  }
  return code;
}

async function fixedCompare(left, right) {
  const [first, second] = await Promise.all([digest(left), digest(right)]);
  return first.reduce((difference, byte, index) => difference | (byte ^ second[index]), 0) === 0;
}

async function signature(secret, payload) {
  const key = await crypto.subtle.importKey('raw', utf8.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return bytesToHex(new Uint8Array(await crypto.subtle.sign('HMAC', key, utf8.encode(payload))));
}

export function bearer(request) {
  return request.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1] ?? '';
}

async function signIn(request, runtime) {
  ensure(adminCodePattern.test(runtime.hostPassword) && runtime.signingKey, 503, '발표자 로그인이 아직 설정되지 않았습니다.');
  const body = await readBody(request);
  const input = body.code ?? body.password;
  const secret = typeof input === 'string' ? input.trim() : '';
  const key = bytesToHex(await digest(request.headers.get('CF-Connecting-IP') ?? 'local'));
  const isValid = adminCodePattern.test(secret) && await fixedCompare(secret, runtime.hostPassword);
  await runtime.call('__catalog', 'checkLogin', { key, isValid });
  ensure(isValid, 401, '관리자 코드가 맞지 않습니다.');
  const expiresAt = runtime.now() + 12 * 60 * 60 * 1000;
  const payload = expiresAt + '.' + bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
  return json({ token: payload + '.' + await signature(runtime.signingKey, payload), expiresAt });
}

async function requireHost(request, runtime) {
  const token = bearer(request);
  const match = token.match(/^(\d{13}\.[a-f0-9]{32})\.([a-f0-9]{64})$/);
  ensure(match && runtime.signingKey && Number(match[1].split('.')[0]) > runtime.now()
    && await fixedCompare(await signature(runtime.signingKey, match[1]), match[2]),
  401, '발표자 로그인이 필요합니다.');
}

export async function route(request, runtime) {
  const { pathname } = new URL(request.url);
  const method = request.method;
  if (pathname === '/api/status' && method === 'GET') {
    return json({ transport: runtime.transport, presenterReady: Boolean(adminCodePattern.test(runtime.hostPassword) && runtime.signingKey) });
  }
  if (pathname === '/api/host/login' && method === 'POST') return signIn(request, runtime);
  if (pathname === '/api/host/decks' && ['GET', 'POST'].includes(method)) {
    await requireHost(request, runtime);
    if (method === 'GET') {
      const codes = await runtime.call('__catalog', 'catalog');
      return json({ decks: await Promise.all(codes.map((code) => runtime.call(code, 'meta'))) });
    }
    const body = await readBody(request);
    ensure(idPattern.test(body.creationId), 400, '발표를 새로 만들어 주세요.');
    const code = await codeFor(body.creationId);
    const deck = await runtime.call(code, 'create', { ...deckSettings(body), code, creationId: body.creationId });
    await runtime.call('__catalog', 'register', { code });
    return json(deck, 201);
  }
  const [, code, action = 'state'] = pathname.match(/^\/api\/rooms\/([A-Z2-9]{8})(?:\/([a-z]+))?$/) ?? [];
  ensure(code && roomCodePattern.test(code), 404, '참여 코드를 확인해 주세요.');
  if (action === 'events' && method === 'GET') return runtime.connect(code, request);
  if (method === 'GET') {
    if (action === 'state') return json(await runtime.call(code, 'public', { token: bearer(request) }));
    if (action === 'host' || action === 'history') {
      await requireHost(request, runtime);
      return json(await runtime.call(code, action, { roundId: new URL(request.url).searchParams.get('round') }));
    }
  }
  if (method === 'POST') {
    if (['join', 'vote', 'chat'].includes(action)) {
      const body = await readBody(request);
      return json(await runtime.call(code, action, { ...body, token: bearer(request) }));
    }
    if (action === 'settings' || action === 'command') {
      await requireHost(request, runtime);
      const body = await readBody(request);
      return json(await runtime.call(code, action, action === 'settings' ? deckSettings(body) : body));
    }
  }
  throw new HttpError(404, '요청한 화면을 찾을 수 없습니다.');
}

function questionFor(round) {
  return round?.questions.find((question) => question.id === round.questionId) ?? null;
}

function answerKey(roundId, questionId) {
  return 'answers:' + roundId + ':' + questionId;
}

function choiceOf(vote) {
  return typeof vote === 'number' ? vote : vote?.choice ?? null;
}

function isQuiz(question) {
  return Number.isInteger(question?.correctChoice);
}

function tally(question, data) {
  if (question?.type !== 'poll') return null;
  const counts = question.options.map(() => 0);
  for (const vote of Object.values(data.votes)) counts[choiceOf(vote)] += 1;
  return counts;
}

function publishedVoters(question, data) {
  if (question?.type !== 'poll') return null;
  const byChoice = question.options.map(() => []);
  for (const vote of Object.values(data.votes).sort((a, b) => (a?.order ?? 0) - (b?.order ?? 0))) {
    if (vote?.shareName === true && typeof vote.name === 'string' && byChoice[vote.choice]) {
      byChoice[vote.choice].push(vote.name);
    }
  }
  return byChoice;
}

function publicMessage({ id, name, text, at }) {
  return { id, name, text, at };
}

function registerInk(deck, round, guestId) {
  if (!deck.anonymousAnswers) return;
  round.inkOrder ??= [];
  if (!round.inkOrder.includes(guestId)) round.inkOrder.push(guestId);
}

const emptyAnswers = () => ({ votes: {}, messages: [], pinnedId: null, openedAt: null });

function firstThree(question,data) {
  if (!question) return [];
  const entries=question.type==='chat'
    ? data.messages.filter(m=>!m.hidden)
    : Object.entries(data.votes).filter(([,v])=>v?.rankEligible)
        .map(([guestId,v])=>({guestId,...v})).sort((a,b)=>a.order-b.order);
  const seen=new Set(), names=[];
  for(const m of entries){
    if(!m.rankEligible || seen.has(m.guestId))continue;
    seen.add(m.guestId);names.push(m.name);
    if(names.length===3)break;
  }
  return names;
}

function rankings(question, data) {
  if (!question) return null;
  const byOrder = (left, right) => left.order - right.order;
  const eligible = question.type === 'poll'
    ? Object.entries(data.votes).filter(([, vote]) => typeof vote === 'object')
      .map(([guestId, vote]) => ({ ...vote, guestId })).sort(byOrder)
    : data.messages.filter((message) => !message.hidden);
  const format = ({ name, guestId, at }) => ({
    name, tag: guestId.slice(0, 8).toUpperCase(),
    elapsedMs: data.openedAt == null ? null : Math.max(0, at - data.openedAt),
  });
  const correct = eligible.filter((entry) => question.type === 'poll'
    ? isQuiz(question) && entry.choice === question.correctChoice : entry.correct);
  const seen = new Set();
  const winners = [];
  for (const entry of correct) {
    if (seen.has(entry.guestId)) continue;
    seen.add(entry.guestId);
    winners.push(format(entry));
  }
  return { first: eligible.length ? format(eligible[0]) : null, winners };
}

function makeView(deck, round, data) {
  const stage = round?.stage ?? 'waiting';
  const question = stage === 'ended' ? null : questionFor(round);
  const publishedQuestion = question ? {
    id: question.id, type: question.type, prompt: question.prompt, options: question.options,
    quiz: isQuiz(question),
  } : null;
  const messages = question?.type === 'chat' ? data.messages.filter((message) => !message.hidden) : [];
  const contest=quizView(question,round,data);
  const pin = messages.find((message) => message.id === data.pinnedId);
  const anonymous = deck.anonymousAnswers === true;
  const showFastestNames=anonymous && deck.showFastestNames===true;
  const inks = new Map((round?.inkOrder ?? []).map((id, index) => [id, index]));
  function ink(id) {
    if (!inks.has(id)) inks.set(id, inks.size);
    return inks.get(id);
  }
  function visibleReply(message) {
    if (!anonymous) return publicMessage(message);
    const { id, text, at } = message;
    return { id, text, at, ink: ink(message.guestId) };
  }
  const published = stage === 'results' || round?.live;
  let optionInks = null;
  if (anonymous && published && question?.type === 'poll') {
    optionInks = question.options.map(() => []);
    for (const [id, vote] of Object.entries(data.votes)) optionInks[choiceOf(vote)].push(ink(id));
  }
  return {
    code: deck.code,
    title: deck.title,
    revision: deck.revision,
    rememberMinutes: deck.rememberMinutes,
    participantLimit: roomParticipantLimit,
    anonymousAnswers: anonymous,
    showFastestNames,
    fastestNames: showFastestNames && !contest ? firstThree(question,data) : [],
    ...(contest ? {contest, serverTime:Date.now()} : {}),
    roundId: round?.id ?? null,
    stage,
    question: publishedQuestion,
    responseCount: question?.type === 'poll' ? Object.keys(data.votes).length : messages.length,
    results: stage === 'results' || round?.live ? tally(question, data) : null,
    optionNames: published && !anonymous ? publishedVoters(question, data) : null,
    optionInks,
    correctChoice: stage === 'results' && isQuiz(question) ? question.correctChoice : null,
    liveResults: Boolean(round?.live),
    messages: contest ? [] : (anonymous ? messages : messages.slice(-100)).map(visibleReply),
    pinned: !contest && pin ? visibleReply(pin) : null,
  };
}

function makeStaff(deck, round, data, attendance) {
  const { creationId, ...settings } = deck;
  return {
    view: makeView(deck, round, data), settings, round, attendance,
    tally: tally(questionFor(round), data),
    ranking: rankings(questionFor(round), data),
    moderation: data.messages.map(({ guestId, ...message }) => message),
    pinnedId: data.pinnedId,
  };
}

export const presenceEvent = { type: 'presence' };

function seatExpiry(seat) {
  return typeof seat === 'number' ? seat : seat?.expiresAt;
}

export class RoomState {
  constructor(storage, broadcast, now = Date.now, connectedIds = () => [], arm = async () => {}) {
    this.arm = arm;
    this.storage = storage;
    this.broadcast = broadcast;
    this.now = now;
    this.connectedIds = connectedIds;
    this.run = exclusive();
  }

  perform(action, body = {}) {
    return this.run(() => this.handle(action, body));
  }

  async member(token) {
    if (!tokenPattern.test(token)) return null;
    const key = 'guest:' + bytesToHex(await digest(token));
    const guest = await this.storage.get(key);
    if (!guest) return null;
    if (guest.expiresAt <= this.now()) {
      await this.storage.delete(key);
      return null;
    }
    return guest;
  }

  async answers(round) {
    return round?.questionId ? await this.storage.get(answerKey(round.id, round.questionId)) ?? emptyAnswers() : emptyAnswers();
  }

  publicResult(deck, round, data, member, admitted = false) {
    return {
      view: makeView(deck, round, data),
      member: member ? {
        name: member.name, expiresAt: member.expiresAt, tag: member.id.slice(0, 8).toUpperCase(),
        remainingMs: Math.max(0, member.expiresAt - this.now()),
        choice: choiceOf(data.votes[member.id]),
        ...(questionFor(round)?.awardMode ? {quizSubmitted:Object.hasOwn(data.votes,member.id)||data.messages.some(m=>m.guestId===member.id)} : {}),
        admitted,
      } : null,
    };
  }

  async seatUpdate(guest) {
    const before = await this.storage.get('seats') ?? {};
    const now = this.now();
    if (before[guest.id]?.expiresAt > now) return null;
    const active = Object.fromEntries(Object.entries(before).filter(([, seat]) => seatExpiry(seat) > now));
    ensure(guest.id in active || Object.keys(active).length < roomParticipantLimit, 409,
      '입장 한도 ' + roomParticipantLimit + '명이 찼습니다. 잠시 후 다시 시도해 주세요.');
    return { ...active, [guest.id]: { name: guest.name, expiresAt: guest.expiresAt } };
  }

  async admit(guest) {
    const seats = await this.seatUpdate(guest);
    if (!seats) return;
    await this.storage.put({ seats });
    this.broadcast(presenceEvent);
  }

  async staff(deck, round, data) {
    const now = this.now();
    const saved = Object.entries(await this.storage.get('seats') ?? {});
    const seats = new Map(saved.filter(([, seat]) => seatExpiry(seat) > now));
    const legacy = new Set([...seats].filter(([, seat]) => typeof seat === 'number').map(([id]) => id));
    if (legacy.size) {
      for (const guest of (await this.storage.list({ prefix: 'guest:' })).values()) {
        if (legacy.has(guest.id)) seats.set(guest.id, { name: guest.name, expiresAt: guest.expiresAt });
      }
      const migrated = Object.fromEntries([...seats].filter(([, seat]) => typeof seat !== 'number'));
      await this.storage.put({ seats: migrated });
    }
    const connected = new Set(this.connectedIds());
    const guests = [];
    for (const [id, seat] of seats) {
      if (seat.name) guests.push({ name: seat.name, tag: id.slice(0, 8).toUpperCase(), online: connected.has(id) });
    }
    return makeStaff(deck, round, data, { total: guests.length, online: guests.filter((guest) => guest.online).length, guests });
  }

  async commit(deck, round, data, dataChanged = false, additional = {}) {
    deck.revision += 1;
    const entries = { ...additional, deck };
    if (round) entries.round = round;
    if (dataChanged) entries[answerKey(round.id, round.questionId)] = data;
    await this.storage.put(entries);
    this.broadcast(makeView(deck, round, data));
  }

  async handle(action, body) {
    if (action === 'catalog') return await this.storage.get('catalog') ?? [];
    if (action === 'register') {
      const codes = await this.storage.get('catalog') ?? [];
      if (!codes.includes(body.code)) {
        await this.storage.put({ catalog: [...codes, body.code] });
      }
      return null;
    }
    if (action === 'checkLogin') {
      const key = 'login:' + body.key;
      const now = this.now();
      const saved = await this.storage.get(key);
      const attempt = saved?.until > now ? saved : { tries: 0, until: now + 5 * 60 * 1000 };
      ensure(attempt.tries < 8, 429, '로그인 시도가 많습니다. 5분 후에 다시 시도해 주세요.');
      if (body.isValid) {
        await this.storage.delete(key);
      } else {
        attempt.tries += 1;
        await this.storage.put({ [key]: attempt });
      }
      return null;
    }
    let deck = await this.storage.get('deck');
    if (action === 'create') {
      if (!deck) {
        deck = { ...body, revision: 0, history: [] };
        await this.storage.put({ deck });
      }
      ensure(deck.creationId === body.creationId, 409, '코드가 겹쳤습니다. 새 발표를 다시 만들어 주세요.');
      return this.staff(deck, null, emptyAnswers());
    }
    ensure(deck, 404, '이 참여 코드로 등록된 발표가 없습니다.');
    if (action === 'meta') return { code: deck.code, title: deck.title };
    const round = await this.storage.get('round') ?? null;
    const data = await this.answers(round);
    const active=questionFor(round);
    if(active?.awardMode && round.stage==='open' && this.now()>=data.openedAt+quizDurationMs){
      finishQuiz(round,active,data,this.now());
      await this.commit(deck,round,data,true);
    }
    if(action==='timer')return null;
    if (action === 'view') return makeView(deck, round, data);
    if (action === 'host') return this.staff(deck, round, data);
    if (action === 'public') {
      const guest = await this.member(body.token);
      if (!guest || round?.stage === 'ended') return this.publicResult(deck, round, data, guest);
      try {
        await this.admit(guest);
        return this.publicResult(deck, round, data, guest, true);
      } catch (error) {
        if (!(error instanceof HttpError) || error.status !== 409) throw error;
        return this.publicResult(deck, round, data, guest);
      }
    }
    if (action === 'history') {
      ensure(idPattern.test(body.roundId), 404, '회차를 찾을 수 없습니다.');
      const archive = await this.storage.get('archive:' + body.roundId);
      ensure(archive, 404, '회차를 찾을 수 없습니다.');
      const questions = await Promise.all(archive.questions.map(async (question) => {
        const saved = await this.storage.get(answerKey(archive.id, question.id)) ?? emptyAnswers();
        return {
          ...question, tally: tally(question, saved), ranking: rankings(question, saved),
          messages: saved.messages.filter((message) => !message.hidden).map(publicMessage),
        };
      }));
      return { ...archive, questions };
    }
    if (action === 'settings') {
      const updated = { ...deck, ...body };
      await this.commit(updated, round, data);
      return this.staff(updated, round, data);
    }
    if (action === 'command') return this.command(deck, round, data, body);
    const existing = await this.member(body.token);
    if (action === 'join') {
      if (existing) {
        await this.admit(existing);
        return this.publicResult(deck, round, data, existing, true);
      }
      const name = clean(body.name, 24, '이름');
      const token = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
      const now = this.now();
      const guest = { name, id: crypto.randomUUID(), expiresAt: now + deck.rememberMinutes * 60 * 1000 };
      const seats = await this.seatUpdate(guest);
      if (!deck.pruneAt || deck.pruneAt <= now) {
        let expired = [];
        for (const [key, guest] of await this.storage.list({ prefix: 'guest:' })) {
          if (guest.expiresAt <= now) expired.push(key);
          if (expired.length === 100) {
            await this.storage.delete(expired);
            expired = [];
          }
        }
        if (expired.length) await this.storage.delete(expired);
        deck.pruneAt = now + 30 * 60 * 1000;
      }
      await this.storage.put({ deck, seats, ['guest:' + bytesToHex(await digest(token))]: guest });
      this.broadcast(presenceEvent);
      return { ...this.publicResult(deck, round, data, guest, true), token };
    }
    ensure(existing, 401, '참가 기억 시간이 끝났습니다. 이름을 다시 입력해 주세요.');
    const question = questionFor(round);
    ensure(round?.id === body.roundId && question?.id === body.questionId,
      409, '질문이 바뀌었습니다. 현재 질문을 확인해 주세요.');
    if(question.awardMode && round.stage!=='open'){
      const repeat=action==='vote' ? data.votes[existing.id]?.choice===body.choice
        : data.messages.some(m=>m.guestId===existing.id && m.id===body.id && m.text===body.text);
      if(repeat)return this.publicResult(deck,round,data,existing,true);
    }
    ensure(round?.stage === 'open', 409, '이 질문은 마감되었습니다.');
    await this.admit(existing);
    const receivedAt=this.now();
    if(question.awardMode)ensure(receivedAt<data.openedAt+quizDurationMs,409,'30초가 지나 응답이 마감되었습니다.');
    if (action === 'vote') {
      ensure(question.type === 'poll' && Number.isInteger(body.choice)
        && body.choice >= 0 && body.choice < question.options.length, 400, '선택지를 다시 확인해 주세요.');
      const prior = data.votes[existing.id];
      const previousChoice = choiceOf(prior);
      if (previousChoice !== body.choice) {
        registerInk(deck, round, existing.id);
        ensure(!isQuiz(question) || previousChoice === null, 409, '정답형 질문은 첫 제출이 확정됩니다.');
        const votes = Object.keys(data.votes).length;
        ensure(prior !== undefined || votes < 2500, 409, '이 질문은 표 2,500개를 받았습니다.');
        if (prior === undefined) {
          data.votes[existing.id] = { choice: body.choice, name: existing.name, at: receivedAt, order: votes + 1, shareName: body.shareName === true, rankEligible: deck.anonymousAnswers===true && deck.showFastestNames===true };
        } else if (typeof prior === 'object') {
          data.votes[existing.id] = { ...prior, choice: body.choice, shareName: body.shareName === true };
        } else {
          data.votes[existing.id] = body.choice;
        }
        await this.commit(deck, round, data, true);
      }
    } else if (action === 'chat') {
      ensure(question.type === 'chat' && idPattern.test(body.id), 400, '답변을 다시 확인해 주세요.');
      const sent = data.messages.find((message) => message.id === body.id);
      ensure(!sent || sent.guestId === existing.id, 409, '같은 답변 번호가 사용되었습니다. 답변을 다시 작성해 주세요.');
      if (!sent) {
        if(question.awardMode)ensure(!data.messages.some(m=>m.guestId===existing.id),409,'시간제 퀴즈에는 한 번만 응답할 수 있습니다.');
        const text = clean(body.text, 240, '답변');
        ensure(data.messages.length < 500, 409, '이 질문은 답변 500개를 받았습니다.');
        const now = receivedAt;
        const recent = data.messages.filter((message) => message.guestId === existing.id && message.at > now - 5000);
        ensure(recent.length < 3, 429, '잠시 기다렸다가 답변을 보내 주세요.');
        registerInk(deck, round, existing.id);
        data.messages.push({ id: body.id, guestId: existing.id, name: existing.name, text, at: now, hidden: false, correct: false, rankEligible: deck.anonymousAnswers===true && deck.showFastestNames===true });
        await this.commit(deck, round, data, true);
      }
    }
    return this.publicResult(deck, round, data, existing, true);
  }

  async command(deck, round, data, body) {
    const { operation } = body;
    if (operation === 'start') {
      ensure(!round || round.stage === 'ended', 409, '진행 중인 회차를 먼저 종료해 주세요.');
      ensure(deck.questions.length, 409, '발표 질문을 하나 이상 저장해 주세요.');
      const questionId = body.questionId ?? null;
      ensure(!questionId || deck.questions.some((question) => question.id === questionId), 400, '질문을 선택해 주세요.');
      const now = this.now();
      const next = {
        id: crypto.randomUUID(), startedAt: now, stage: questionId ? 'open' : 'waiting',
        questions: deck.questions, questionId, live: false,
      };
      const first = { ...emptyAnswers(), openedAt: questionId ? now : null };
      if(questionFor(next)?.awardMode)await this.arm(now+quizDurationMs);
      await this.commit(deck, next, first, Boolean(questionId));
      return this.staff(deck, next, first);
    }
    ensure(round && round.id === body.roundId && round.stage !== 'ended', 409, '현재 회차를 다시 확인해 주세요.');
    if (operation === 'end') {
      round.stage = 'ended';
      round.live = false;
      round.endedAt = this.now();
      deck.history.unshift({ id: round.id, startedAt: round.startedAt, endedAt: round.endedAt });
      await this.commit(deck, round, data, false, { seats: {}, ['archive:' + round.id]: round });
    } else if (operation === 'open') {
      ensure(round.questions.some((question) => question.id === body.questionId), 400, '질문을 선택해 주세요.');
      if (round.stage === 'open' && round.questionId === body.questionId) return this.staff(deck, round, data);
      round.questionId = body.questionId;
      round.stage = 'open';
      round.live = false;
      data = await this.answers(round);
      if (data.openedAt == null) data.openedAt = this.now();
      if(questionFor(round)?.awardMode){
        if(this.now()>=data.openedAt+quizDurationMs)finishQuiz(round,questionFor(round),data,this.now());
        else await this.arm(data.openedAt+quizDurationMs);
      }
      await this.commit(deck, round, data, true);
    } else {
      const question = questionFor(round);
      ensure(question && question.id === body.questionId, 409, '현재 질문을 다시 확인해 주세요.');
      let dataChanged = false;
      if (operation === 'close') {
        ensure(!question.awardMode,409,'시간제 퀴즈는 30초 뒤 자동으로 마감됩니다.');
        ensure(round.stage === 'open', 409, '응답이 이미 마감되었습니다.');
        round.stage = round.live ? 'results' : 'closed';
        round.live = false;
      } else if (operation === 'acceptdraw' || operation === 'redraw') {
        reviewDraw(question,round,data,body,this.now(),ensure);dataChanged=true;
      } else if (operation === 'reveal') {
        ensure(round.stage === 'closed' && question.type === 'poll', 409, '공개할 객관식 결과를 확인해 주세요.');
        round.stage = 'results';
      } else if (operation === 'live') {
        ensure(round.stage === 'open' && question.type === 'poll' && !isQuiz(question),
          409, '정답형 질문의 결과는 마감 후 공개할 수 있습니다.');
        round.live = Boolean(body.enabled);
      } else if (operation === 'hide' || operation === 'pin' || operation === 'correct') {
        const message = data.messages.find((entry) => entry.id === body.messageId);
        ensure(question.type === 'chat' && message, 404, '선택한 답변을 찾을 수 없습니다.');
        if (operation === 'hide') {
          message.hidden = !message.hidden;
          if (message.hidden && data.pinnedId === message.id) data.pinnedId = null;
        } else if (operation === 'pin') {
          ensure(!message.hidden, 409, '답변을 다시 표시한 뒤 고정해 주세요.');
          data.pinnedId = data.pinnedId === message.id ? null : message.id;
        } else {
          ensure(!message.hidden, 409, '답변을 다시 표시한 뒤 정답으로 지정해 주세요.');
          message.correct = !message.correct;
        }
        dataChanged = true;
      } else {
        throw new HttpError(400, '지원하지 않는 발표 명령입니다.');
      }
      await this.commit(deck, round, data, dataChanged);
    }
    return this.staff(deck, round, data);
  }
}
