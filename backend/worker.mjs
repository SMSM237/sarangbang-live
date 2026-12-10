import { DurableObject } from 'cloudflare:workers';
import { errorResponse, HttpError, json, presenceEvent, RoomState, roomConnectionLimit, route } from './core.mjs';

export class PresentationRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    this.room = new RoomState(ctx.storage, (event) => this.broadcast(event), Date.now, () => this.connectedIds(), time => ctx.storage.setAlarm(time));
  }

  async alarm() { await this.room.perform('timer'); }

  broadcast(event) {
    const message = JSON.stringify(event);
    for (const socket of this.ctx.getWebSockets()) {
      if (socket.readyState !== WebSocket.OPEN) continue;
      try {
        socket.send(message);
      } catch {
        try { socket.close(1011, 'Reconnect'); } catch {}
      }
    }
  }

  connectedIds() {
    const recent = Date.now() - 100_000;
    return this.ctx.getWebSockets().flatMap((socket) => {
      if (socket.readyState !== WebSocket.OPEN) return [];
      const guest = socket.deserializeAttachment();
      const lastPing = this.ctx.getWebSocketAutoResponseTimestamp(socket)?.getTime();
      return guest && (lastPing ?? guest.since) > recent ? [guest.id] : [];
    });
  }

  async fetch(request) {
    try {
      if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
        return this.room.run(async () => {
          const view = await this.room.handle('view', {});
          if (this.ctx.getWebSockets().filter((socket) => socket.readyState === WebSocket.OPEN).length >= roomConnectionLimit) {
            throw new HttpError(503, '실시간 연결이 많습니다. 잠시 후 다시 시도해 주세요.');
          }
          const pair = new WebSocketPair();
          this.ctx.acceptWebSocket(pair[1]);
          pair[1].send(JSON.stringify(view));
          return new Response(null, { status: 101, webSocket: pair[0] });
        }).catch(errorResponse);
      }
      const { action, body } = await request.json();
      return json(await this.room.perform(action, body));
    } catch (error) {
      return errorResponse(error);
    }
  }

  async webSocketMessage(socket, message) {
    if (message === 'ping') return;
    const match = typeof message === 'string' && message.match(/^guest:([a-f0-9]{64})$/);
    if (!match) return socket.close(1008, 'Updates only');
    await this.room.run(async () => {
      if (socket.readyState !== WebSocket.OPEN || socket.deserializeAttachment()) return;
      const guest = await this.room.member(match[1]);
      if (!guest || socket.readyState !== WebSocket.OPEN) return;
      socket.serializeAttachment({ id: guest.id, since: Date.now() });
      this.broadcast(presenceEvent);
    });
  }

  detach(socket) {
    if (!socket.deserializeAttachment()) return;
    socket.serializeAttachment(null);
    this.broadcast(presenceEvent);
  }

  webSocketClose(socket, code) {
    this.detach(socket);
    if ([1005, 1006, 1015].includes(code)) socket.close(1000, 'Closed');
    else socket.close(code, 'Closed');
  }

  webSocketError(socket) {
    this.detach(socket);
  }
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    const allowed = new Set((env.ALLOWED_ORIGINS ?? '').split(',').map((entry) => entry.trim()).filter(Boolean));
    if (origin && !allowed.has(origin)) return errorResponse(new HttpError(403, '등록된 사이트에서 접속해 주세요.'));
    const headers = new Headers({
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Max-Age': '600',
      Vary: 'Origin',
    });
    if (origin) headers.set('Access-Control-Allow-Origin', origin);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });

    const room = (name) => env.ROOMS.get(env.ROOMS.idFromName(name));
    let response;
    try {
      response = await route(request, {
        transport: 'ws',
        now: Date.now,
        hostPassword: env.HOST_PASSWORD,
        signingKey: env.HOST_SIGNING_KEY,
        async call(name, action, body = {}) {
          const result = await room(name).fetch('https://room.internal/command', {
            method: 'POST',
            body: JSON.stringify({ action, body }),
            headers: { 'Content-Type': 'application/json' },
          });
          const payload = await result.json();
          if (!result.ok) throw new HttpError(result.status, payload.error);
          return payload;
        },
        async connect(name, request) {
          if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
            throw new HttpError(426, '실시간 연결을 시작할 수 없습니다.');
          }
          return room(name).fetch(request);
        },
      });
    } catch (error) {
      response = errorResponse(error);
    }
    if (response.status === 101) return response;
    for (const [key, value] of response.headers) headers.set(key, value);
    return new Response(response.body, { status: response.status, headers });
  },
};
