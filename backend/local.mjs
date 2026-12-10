import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomInt } from 'node:crypto';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bearer, errorResponse, HttpError, presenceEvent, RoomState, roomConnectionLimit, route } from './core.mjs';

const base = fileURLToPath(new URL('..', import.meta.url));
const publicRoot = join(base, 'site');
const dataDirectory = resolve(process.env.EUNGDAP_DATA_DIR ?? join(base, '.data'));
const port = Number(process.env.EUNGDAP_PORT ?? 4173);
const dataFile = join(dataDirectory, 'rooms.sqlite');
const passwordFile = join(dataDirectory, 'local-admin-code.txt');
const signingFile = join(dataDirectory, 'local-signing-key.txt');
mkdirSync(dataDirectory, { recursive: true });
if (!existsSync(passwordFile)) {
  const code = String(randomInt(1_000_000)).padStart(6, '0');
  writeFileSync(passwordFile, code + '\n', { mode: 0o600, flag: 'wx' });
}
if (!existsSync(signingFile)) writeFileSync(signingFile, randomBytes(32).toString('base64url'), { mode: 0o600, flag: 'wx' });
const hostPassword = process.env.EUNGDAP_LOCAL_PASSWORD || readFileSync(passwordFile, 'utf8').trim();
const signingKey = readFileSync(signingFile, 'utf8').trim() + '.' + hostPassword;

const database = new DatabaseSync(dataFile);
database.exec('PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS storage (room TEXT, key TEXT, value TEXT NOT NULL, PRIMARY KEY (room, key));');
const readKey = database.prepare('SELECT value FROM storage WHERE room = ? AND key = ?');
const writeKey = database.prepare('INSERT INTO storage (room, key, value) VALUES (?, ?, ?) ON CONFLICT (room, key) DO UPDATE SET value = excluded.value');
const deleteKey = database.prepare('DELETE FROM storage WHERE room = ? AND key = ?');
const listKeys = database.prepare('SELECT key, value FROM storage WHERE room = ? AND key LIKE ?');
const engines = new Map();
const viewers = new Map();

function broadcast(code, event) {
  const block = 'data: ' + JSON.stringify(event) + '\n\n';
  for (const client of viewers.get(code)?.keys() ?? []) {
    try { client.enqueue(block); }
    catch { viewers.get(code)?.delete(client); }
  }
}

function room(code) {
  if (!engines.has(code)) {
    const storage = {
      get(key) {
        const row = readKey.get(code, key);
        return row ? JSON.parse(row.value) : undefined;
      },
      put(entries) {
        database.exec('BEGIN');
        try {
          for (const [key, value] of Object.entries(entries)) writeKey.run(code, key, JSON.stringify(value));
          database.exec('COMMIT');
        } catch (error) {
          database.exec('ROLLBACK');
          throw error;
        }
      },
      delete(keys) {
        for (const key of Array.isArray(keys) ? keys : [keys]) deleteKey.run(code, key);
      },
      list({ prefix }) {
        return new Map(listKeys.all(code, prefix + '%').map(({ key, value }) => [key, JSON.parse(value)]));
      },
    };
    let timer;
    const arm=time=>{
      clearTimeout(timer);
      timer=setTimeout(()=>engines.get(code).perform('timer').catch(console.error),Math.max(0,time-Date.now()));
      timer.unref();
    };
    engines.set(code, new RoomState(storage, (event) => broadcast(code, event), Date.now,
      () => viewers.get(code)?.values() ?? [],arm));
  }
  return engines.get(code);
}

async function connect(code, request) {
  const engine = room(code);
  return engine.run(async () => {
    const view = await engine.handle('view', {});
    if ((viewers.get(code)?.size ?? 0) >= roomConnectionLimit) {
      throw new HttpError(503, '실시간 연결이 많습니다. 잠시 후 다시 시도해 주세요.');
    }
    const guest = await engine.member(bearer(request));
    let controller;
    let heartbeat;
    const stream = new ReadableStream({
      start(client) {
        controller = client;
        if (!viewers.has(code)) viewers.set(code, new Map());
        viewers.get(code).set(client, guest?.id);
        client.enqueue('data: ' + JSON.stringify(view) + '\n\n');
        heartbeat = setInterval(() => client.enqueue(': keep-alive\n\n'), 20000);
        if (guest) broadcast(code, presenceEvent);
      },
      cancel() {
        clearInterval(heartbeat);
        viewers.get(code)?.delete(controller);
        if (!viewers.get(code)?.size) viewers.delete(code);
        if (guest) broadcast(code, presenceEvent);
      },
    });
    return new Response(stream, {
      headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' },
    });
  });
}

const mediaTypes = {
  html: 'text/html; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8', woff: 'font/woff', woff2: 'font/woff2',
  txt: 'text/plain; charset=utf-8', png: 'image/png',
};

async function staticFile(pathname) {
  let file;
  if (pathname === '/config.mjs') return new Response("export const API_ORIGIN = '';\n", {
    headers: { 'Content-Type': mediaTypes.mjs },
  });
  if (/^\/ppt\/[A-Z2-9]{8}\/?$/.test(pathname)) file = 'powerpoint.html';
  else if (/^\/(?:host(?:\/[A-Z2-9]{8})?|(?:join|screen)\/[A-Z2-9]{8})?\/?$/.test(pathname)) file = 'index.html';
  else if (/^\/(?:assets\/)?[a-zA-Z0-9_-]+\.(?:mjs|css|woff2?|txt|png)$/.test(pathname)) file = pathname.slice(1);
  else return new Response('Not found', { status: 404 });
  try {
    const content = await readFile(join(publicRoot, file));
    return new Response(content, {
      headers: { 'Content-Type': mediaTypes[file.split('.').at(-1)], 'X-Content-Type-Options': 'nosniff' },
    });
  } catch (error) {
    if (error.code === 'ENOENT') return new Response('Not found', { status: 404 });
    throw error;
  }
}

const runtime = {
  transport: 'sse', now: Date.now, hostPassword, signingKey,
  call: (code, action, body) => room(code).perform(action, body), connect,
};

const server = createServer(async (incoming, outgoing) => {
  try {
    const host = incoming.headers.host;
    const actualPort = server.address().port;
    if (!['localhost:' + actualPort, '127.0.0.1:' + actualPort].includes(host)) {
      outgoing.writeHead(403);
      outgoing.end('Forbidden');
      return;
    }
    const url = new URL(incoming.url, 'http://' + host);
    let response;
    try {
      if (url.pathname.startsWith('/api/')) {
        const method = incoming.method;
        const headers = new Headers(incoming.headers);
        if (headers.has('Origin') && headers.get('Origin') !== 'http://' + host) {
          response = new Response('Forbidden', { status: 403 });
        } else {
          const init = { method, headers };
          if (!['GET', 'HEAD'].includes(method)) Object.assign(init, { body: Readable.toWeb(incoming), duplex: 'half' });
          response = await route(new Request(url, init), runtime);
        }
      } else {
        response = await staticFile(url.pathname);
      }
    } catch (error) {
      response = errorResponse(error);
    }
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    if (!response.body || incoming.method === 'HEAD') {
      outgoing.end();
      return;
    }
    const stream = Readable.fromWeb(response.body);
    outgoing.on('close', () => stream.destroy());
    stream.on('error', () => outgoing.end());
    stream.pipe(outgoing);
  } catch (error) {
    outgoing.destroy(error);
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log('사랑방  http://localhost:' + server.address().port);
  if (!process.env.EUNGDAP_LOCAL_PASSWORD) console.log('관리자 코드 파일  ' + passwordFile);
});
