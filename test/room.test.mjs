import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { RoomState, roomParticipantLimit } from '../backend/core.mjs';
import { powerPointManifest } from '../site/powerpoint.mjs';

const questions = [
  { id: crypto.randomUUID(), type: 'chat', prompt: '현장에서 가장 궁금한 점은 무엇인가요?', options: [] },
  { id: crypto.randomUUID(), type: 'poll', prompt: '어떤 결과를 먼저 보고 싶으세요?', options: ['실험 설계', '비교 결과', '다음 실험'] },
];

test('정답 순서를 서버 접수로 정하고 응답 권한과 비공개 범위를 지킨다', async () => {
  const values = new Map();
  const storage = {
    get: (key) => structuredClone(values.get(key)),
    put: (entries) => Object.entries(entries).forEach(([key, value]) => values.set(key, structuredClone(value))),
    delete: (key) => values.delete(key),
    list: ({ prefix }) => new Map([...values].filter(([key]) => key.startsWith(prefix))),
  };
  let now = 1795564800000;
  const room = new RoomState(storage, () => {}, () => now);
  const quiz = { ...questions[1], correctChoice: 1 };
  await room.perform('create', { title: '퀴즈', code: 'TEST2345', creationId: crypto.randomUUID(), questions: [quiz], rememberMinutes: 5 });
  const names = ['먼저 왔지만 오답', '같은 이름', '같은 이름'];
  const members = await Promise.all(names.map((name) => room.perform('join', { name })));
  const { round } = await room.perform('command', { operation: 'start' });
  const context = { roundId: round.id, questionId: quiz.id };
  const command = (operation, options = {}) => room.perform('command', { ...context, operation, ...options });
  await command('open');
  await assert.rejects(command('live', { enabled: true }), { status: 409 });
  now += 800;
  const vote = ({ token }, choice) => room.perform('vote', { ...context, token, choice, shareName: token !== members[0].token });
  await vote(members[0], 0);
  now += 50;
  await Promise.all([vote(members[1], 1), vote(members[2], 1)]);
  await assert.rejects(vote(members[0], 1), { status: 409 });
  assert.equal((await vote(members[1], 1)).view.responseCount, 3);
  const hidden = await room.perform('public', { token: members[1].token });
  assert.equal(hidden.view.question.quiz, true);
  assert.ok(!('correctChoice' in hidden.view.question));
  assert.equal(hidden.view.correctChoice, null);
  assert.equal(hidden.view.results, null);
  assert.equal(hidden.view.optionNames, null);
  assert.ok(!('ranking' in hidden));
  const { ranking } = await room.perform('host');
  assert.deepEqual(ranking.first, { name: names[0], tag: members[0].member.tag, elapsedMs: 800 });
  assert.deepEqual(ranking.winners.map(({ tag, elapsedMs }) => [tag, elapsedMs]), [
    [members[1].member.tag, 850], [members[2].member.tag, 850],
  ]);
  await command('close');
  assert.equal((await room.perform('view')).correctChoice, null);
  await command('reveal');
  assert.deepEqual((await room.perform('view')).optionNames, [[], [names[1], names[2]], []]);
  assert.equal((await room.perform('view')).correctChoice, 1);
  assert.deepEqual((await room.perform('view')).results, [1, 2, 0]);
  await command('end');
  const saved = await room.perform('history', { roundId: round.id });
  assert.deepEqual(saved.questions[0].ranking, ranking);
});

test('지정한 기간 내에서 동일 브라우저를 복구하고 기간 경계를 검증한다', async () => {
  const contents = new Map();
  const storage = {
    get: (key) => structuredClone(contents.get(key)),
    put: (entries) => Object.entries(entries).forEach(([key, value]) => contents.set(key, structuredClone(value))),
    delete: (key) => contents.delete(key),
    list: ({ prefix }) => new Map([...contents].filter(([key]) => key.startsWith(prefix))),
  };
  let now = 1795564800000;
  const room = new RoomState(storage, () => {}, () => now);
  await room.perform('create', { title: '만료 검증', code: 'TEST2345', creationId: crypto.randomUUID(), questions, rememberMinutes: 1 });
  const alice = await room.perform('join', { name: '둘리' });
  const bob = await room.perform('join', { name: '보라' });
  const oldSeats = contents.get('seats');
  contents.set('seats', Object.fromEntries(Object.entries(oldSeats).map(([id, seat]) => [id, seat.expiresAt])));
  assert.deepEqual((await room.perform('host')).attendance, { total: 2, online: 0, guests: [
    { name: '둘리', tag: alice.member.tag, online: false }, { name: '보라', tag: bob.member.tag, online: false },
  ] });
  assert.equal(alice.member.remainingMs, 60000);
  assert.notEqual(alice.token, bob.token);

  now += 59999;
  const restored = await room.perform('public', { token: alice.token });
  assert.equal(restored.member.name, '둘리');
  assert.equal(restored.member.expiresAt, alice.member.expiresAt);
  assert.equal(restored.member.remainingMs, 1);
  assert.equal((await room.perform('join', { name: '다른 이름', token: alice.token })).member.name, '둘리');

  now += 1;
  assert.equal((await room.perform('public', { token: alice.token })).member, null);
  await assert.rejects(room.perform('vote', { token: alice.token }), { status: 401 });
  const newEntry = await room.perform('join', { name: '새 이름', token: alice.token });
  assert.notEqual(newEntry.token, alice.token);
  assert.equal(newEntry.member.name, '새 이름');
  assert.deepEqual((await room.perform('host')).attendance.guests.map(({ name }) => name), ['새 이름']);
});

test('PowerPoint 파일은 발표에 고정된 HTTPS 콘텐츠 추가 기능으로 생성된다', async () => {
  const origin = 'https://sarangbang.example';
  const xml = await powerPointManifest('TEST2345', origin);
  assert.equal(await powerPointManifest('TEST2345', origin), xml);
  assert.notEqual((await powerPointManifest('TEST2346', origin)).match(/<Id>([^<]+)/)[1], xml.match(/<Id>([^<]+)/)[1]);
  assert.match(xml, /xsi:type="ContentApp"/);
  assert.match(xml, /<Host Name="Presentation"/);
  assert.match(xml, /DefaultValue="https:\/\/sarangbang\.example\/ppt\/TEST2345"/);
  assert.match(xml, /<Permissions>Restricted<\/Permissions>/);
  assert.match(xml, /<AllowSnapshot>false<\/AllowSnapshot>/);
  const english = await powerPointManifest('TEST2345', origin, { language: 'en' });
  assert.notEqual(english.match(/<Id>([^<]+)/)[1], xml.match(/<Id>([^<]+)/)[1]);
  assert.match(english, /<DefaultLocale>en-US<\/DefaultLocale>/);
  assert.match(english, /DefaultValue="https:\/\/sarangbang\.example\/ppt\/TEST2345\?lang=en"/);
  await assert.rejects(powerPointManifest('TEST2345', origin, { language: 'fr' }));
  await assert.rejects(powerPointManifest('TEST2345', 'http://sarangbang.example'));
});

async function start(dataDirectory) {
  const password = '0' + String(randomInt(100_000)).padStart(5, '0');
  const child = spawn(process.execPath, ['backend/local.mjs'], {
    env: { ...process.env, EUNGDAP_LOCAL_PASSWORD: password, EUNGDAP_DATA_DIR: dataDirectory, EUNGDAP_PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stderr.on('data', (chunk) => { logs += chunk; });
  const port = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('로컬 서버 시작 시간 초과\n' + logs));
    }, 12000);
    child.stdout.on('data', (chunk) => {
      output += chunk;
      const match = output.match(/localhost:(\d+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error('로컬 서버가 종료되었습니다. ' + code + '\n' + logs)); });
  });
  const origin = 'http://127.0.0.1:' + port;
  async function call(path, { body, token, expect = 200, headers = {} } = {}) {
    const response = await fetch(origin + '/api' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    const payload = await response.json();
    assert.equal(response.status, expect, path + ': ' + JSON.stringify(payload));
    return payload;
  }
  return {
    call, origin, password,
    async stop() {
      if (child.exitCode !== null) return;
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    },
  };
}

test('입장 한도, 실시간 연결 100개, 동시 투표와 SQLite 재실행 후 이력을 확인한다', { timeout: 45000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'eungdap-test-'));
  let server;
  let abort;
  let liveClients;
  try {
    server = await start(directory);
    const { call } = server;
    await call('/host/decks', { expect: 401 });
    await call('/host/login', { body: { code: 'wrong' }, expect: 401 });
    await call('/host/login', { body: { code: Number(server.password) }, expect: 401 });
    const { token: host } = await call('/host/login', { body: { code: server.password } });
    const creationId = crypto.randomUUID();
    const initial = { title: '공개 토론 Q&A', questions, rememberMinutes: 240, creationId };
    await call('/host/decks', { token: host, body: { ...initial, rememberMinutes: 0 }, expect: 400 });
    const { settings: deck } = await call('/host/decks', { token: host, body: initial, expect: 201 });
    assert.equal((await call('/host/decks', { token: host, body: initial, expect: 201 })).settings.code, deck.code);
    assert.equal((await call('/host/decks', { token: host })).decks.length, 1);
    const path = '/rooms/' + deck.code;
    const anonymous = await call(path);
    assert.equal(anonymous.view.stage, 'waiting');
    assert.equal(anonymous.member, null);
    const slide = await fetch(server.origin + '/ppt/' + deck.code);
    assert.equal(slide.status, 200);
    assert.match(await slide.text(), /사랑방 PowerPoint/);
    assert.ok(!('attendance' in anonymous.view));
    await call(path + '/command', { body: { operation: 'start' }, expect: 401 });
    await call(path + '/join', { body: { name: '   ' }, expect: 400 });
    const { token: early } = await call(path + '/join', { body: { name: '별빛' } });
    assert.equal((await call(path, { token: early })).member.name, '별빛');

    abort = new AbortController();
    const push = await fetch(server.origin + '/api' + path + '/events', { signal: abort.signal });
    assert.match(push.headers.get('content-type'), /text\/event-stream/);
    const reader = push.body.getReader();
    const decoder = new TextDecoder();
    let remainder = '';
    async function nextEvent() {
      while (!remainder.includes('\n\n')) {
        const next = await reader.read();
        assert.equal(next.done, false);
        remainder += decoder.decode(next.value, { stream: true });
      }
      const sectionEnd = remainder.indexOf('\n\n');
      const event = remainder.slice(0, sectionEnd);
      remainder = remainder.slice(sectionEnd + 2);
      return JSON.parse(event.slice('data: '.length));
    }
    async function nextView() {
      let event = await nextEvent();
      while (event.type === 'presence') event = await nextEvent();
      return event;
    }
    assert.equal((await nextView()).stage, 'waiting');
    const guestStreams = new AbortController();
    const guestSignal = AbortSignal.any([guestStreams.signal, AbortSignal.timeout(10000)]);
    async function openGuest() {
      const stream = await fetch(server.origin + '/api' + path + '/events', {
        headers: { Authorization: 'Bearer ' + early }, signal: guestSignal,
      });
      return stream.body.getReader();
    }
    const tabs = await Promise.all([openGuest(), openGuest()]);
    const attendance = async () => (await call(path + '/host', { token: host })).attendance;
    for (const tab of tabs) {
      assert.deepEqual(await nextEvent(), { type: 'presence' });
      await tab.read();
    }
    assert.deepEqual((await attendance()).guests.map(({ name, online }) => [name, online]), [['별빛', true]]);
    assert.equal((await attendance()).online, 1);
    await tabs[0].cancel();
    assert.deepEqual(await nextEvent(), { type: 'presence' });
    assert.equal((await attendance()).online, 1);
    await tabs[1].cancel();
    assert.deepEqual(await nextEvent(), { type: 'presence' });
    assert.equal((await attendance()).online, 0);
    assert.equal((await attendance()).total, 1);
    await call(path + '/host', { token: early, expect: 401 });
    guestStreams.abort();
    const command = (operation, body = {}) => call(path + '/command', { token: host, body: { operation, ...body } });
    const { round } = await command('start', { questionId: questions[0].id });
    const roundId = round.id;
    const chat = { roundId, questionId: questions[0].id };
    assert.equal((await nextView()).question.prompt, questions[0].prompt);
    const answer = { ...chat, id: crypto.randomUUID(), text: '그래프의 독립 실험 단위가 궁금합니다.' };
    await call(path + '/chat', { token: early, body: answer });
    assert.equal((await nextView()).messages[0].text, answer.text);
    await command('correct', { ...chat, messageId: answer.id });
    assert.ok(!('correct' in (await nextView()).messages[0]));
    assert.equal((await call(path + '/host', { token: host })).ranking.winners[0].name, '별빛');
    const retry = await call(path + '/chat', { token: early, body: answer });
    assert.equal(retry.view.responseCount, 1);
    await command('pin', { ...chat, messageId: answer.id });
    assert.equal((await nextView()).pinned.name, '별빛');
    await command('hide', { ...chat, messageId: answer.id });
    const hidden = await nextView();
    assert.equal(hidden.messages.length, 0);
    assert.equal(hidden.pinned, null);
    await command('hide', { ...chat, messageId: answer.id });
    assert.equal((await nextView()).messages.length, 1);
    const poll = { roundId, questionId: questions[1].id };
    await command('open', poll);
    assert.equal((await nextView()).question.id, poll.questionId);
    await call(path + '/chat', { token: early, body: answer, expect: 409 });
    abort.abort();
    await reader.cancel().catch(() => {});

    const admissions = await Promise.all(Array.from({ length: roomParticipantLimit - 1 }, () =>
      call(path + '/join', { body: { name: '같은 닉네임' } })));
    const guests = [{ token: early }, ...admissions];
    await call(path + '/join', { body: { name: '101번째 참가자' }, expect: 409 });
    assert.equal((await call(path, { token: early })).member.admitted, true);
    assert.equal((await call(path + '/join', { token: early, body: {} })).member.name, '별빛');

    liveClients = new AbortController();
    const watching = await Promise.all(guests.map(async ({ token }) => {
      const event = await fetch(server.origin + '/api' + path + '/events', {
        headers: { Authorization: 'Bearer ' + token }, signal: liveClients.signal,
      });
      assert.equal(event.status, 200);
      return event.body.getReader();
    }));
    assert.equal((await attendance()).online, roomParticipantLimit);
    const views = watching.map(async (reader) => {
      const decoder = new TextDecoder();
      let remainder = '';
      while (true) {
        const part = await reader.read();
        if (part.done) throw new Error('모든 표가 전달되기 전 연결이 끝났습니다.');
        remainder += decoder.decode(part.value, { stream: true });
        const events = remainder.split('\n\n');
        remainder = events.pop();
        for (const event of events) {
          if (!event.startsWith('data: ')) continue;
          const data = JSON.parse(event.slice(6));
          if (data.responseCount === roomParticipantLimit) return data;
        }
      }
    });
    const started = performance.now();
    await Promise.all(guests.map(({ token }, index) =>
      call(path + '/vote', { token, body: { ...poll, choice: index % 3 } })));
    assert.equal((await Promise.all(views)).length, roomParticipantLimit);
    t.diagnostic('로컬 동시 투표 100건과 전체 화면 전달 ' + Math.round(performance.now() - started) + 'ms');
    liveClients.abort();
    await Promise.all(watching.map((reader) => reader.cancel().catch(() => {})));
    await call(path + '/vote', { token: guests[0].token, body: { ...poll, choice: 2 } });
    const repeat = await call(path + '/vote', { token: guests[0].token, body: { ...poll, choice: 2 } });
    assert.equal(repeat.view.responseCount, 100);
    assert.equal(repeat.view.results, null);
    assert.deepEqual((await call(path + '/host', { token: host })).tally, [33, 33, 34]);
    assert.equal((await call(path, { token: guests[0].token })).member.choice, 2);
    assert.equal((await call(path, { token: guests[1].token })).member.choice, 1);
    assert.equal((await command('live', { ...poll, enabled: true })).view.results[2], 34);
    assert.equal((await command('live', { ...poll, enabled: false })).view.results, null);
    await command('close', poll);
    await call(path + '/vote', { token: guests[0].token, body: { ...poll, choice: 0 }, expect: 409 });
    await command('reveal', poll);
    assert.deepEqual((await call(path)).view.results, [33, 33, 34]);
    await command('end', { roundId });
    await server.stop();
    const db = new DatabaseSync(join(directory, 'rooms.sqlite'), { readOnly: true });
    assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok');
    db.close();
    server = await start(directory);
    const { token: reopenedHost } = await server.call('/host/login', { body: { code: server.password } });
    const reopened = await server.call(path + '/history?round=' + roundId, { token: reopenedHost });
    assert.deepEqual(reopened.questions[1].tally, [33, 33, 34]);
    assert.equal(reopened.questions[0].messages[0].text, answer.text);
    assert.equal((await server.call(path, { token: early })).member.name, '별빛');
    const newRound = await server.call(path + '/command', { token: reopenedHost, body: { operation: 'start' } });
    assert.notEqual(newRound.round.id, roundId);
    assert.equal(newRound.view.code, deck.code);
    const newQuestion = await server.call(path + '/command', { token: reopenedHost, body: {
      operation: 'open', roundId: newRound.round.id, questionId: questions[1].id,
    } });
    assert.equal(newQuestion.view.responseCount, 0);
    assert.equal((await server.call(path, { token: guests[0].token })).member.choice, null);
    assert.equal((await server.call(path + '/join', { body: { name: '다음 회차 참가자' } })).member.admitted, true);
    await server.call(path + '/vote', { token: guests[0].token, body: { ...poll, choice: 0 }, expect: 409 });
  } finally {
    abort?.abort();
    liveClients?.abort();
    await server?.stop();
    for (const leaf of ['rooms.sqlite', 'rooms.sqlite-wal', 'rooms.sqlite-shm', 'local-admin-code.txt', 'local-signing-key.txt']) {
      await unlink(join(directory, leaf)).catch((error) => { if (error.code !== 'ENOENT') throw error; });
    }
    await rmdir(directory);
  }
});
