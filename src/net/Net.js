import { Peer } from 'peerjs';

/**
 * Online multiplayer over WebRTC (PeerJS).
 *
 * One player hosts: their browser gets a short room code. Friends type the
 * code to join. Everybody connects only to the host, and the host passes
 * each message on to everyone else ("star" network). PeerJS's free public
 * server is used just to introduce the browsers to each other; after that,
 * the game data goes directly between players.
 *
 * Messages are plain objects with a `type`:
 *   hello   {name, bike, colors}           a player introduces themselves (to the host)
 *   roster  {players, trail, season}       who's in the room (from the host)
 *   start   {trail, season, slots}         host: load this trail and get ready
 *   ready   {}                             player: world loaded
 *   go      {}                             host: everyone's ready, countdown!
 *   state   {s: [...]}                     a rider's position etc. (~15 times a second)
 *   finish  {time}                         a rider crossed the finish line
 *   bump    {to}                           you knocked player `to` off their bike
 *   lobby   {}                             host: back to the room after a race
 * Every relayed message carries `from` (the sender's id).
 */

const PREFIX = 'ridgeline-race-v1-';
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I mix-ups

export class Net {
  /** @param {(msg: object) => void} onMessage  @param {(event: string, info?: any) => void} onEvent */
  constructor(onMessage, onEvent) {
    this.onMessage = onMessage;
    this.onEvent = onEvent; // 'open', 'roster', 'error', 'closed', 'left'
    this.peer = null;
    this.conns = new Map(); // host: id -> connection; guest: just the host
    this.players = []; // [{ id, name, bike, colors }]
    this.isHost = false;
    this.id = null;
    this.code = null;
  }

  get active() {
    return !!this.peer;
  }

  /** Starts a room. Resolves with the room code. */
  host(me) {
    this.close();
    this.isHost = true;
    return new Promise((resolve, reject) => {
      const tryCode = (tries) => {
        const code = Array.from({ length: 5 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
        const peer = new Peer(PREFIX + code);
        peer.on('open', (id) => {
          this.peer = peer;
          this.id = id;
          this.code = code;
          this.players = [{ id, ...me }];
          this.onEvent('roster');
          resolve(code);
        });
        peer.on('error', (e) => {
          if (e.type === 'unavailable-id' && tries < 4) {
            peer.destroy();
            tryCode(tries + 1);
          } else if (!this.peer) {
            peer.destroy();
            reject(e);
          } else this.onEvent('error', e);
        });
        peer.on('connection', (conn) => this.accept(conn));
        peer.on('disconnected', () => peer.reconnect?.());
      };
      tryCode(0);
    });
  }

  /** Joins a friend's room by code. */
  join(code, me) {
    this.close();
    this.isHost = false;
    code = code.trim().toUpperCase();
    return new Promise((resolve, reject) => {
      const peer = new Peer();
      let done = false;
      const fail = (e) => {
        if (done) return this.onEvent('error', e);
        done = true;
        peer.destroy();
        this.peer = null;
        reject(e);
      };
      setTimeout(() => fail(new Error('No room with that code (or it is full).')), 12000);
      peer.on('error', (e) => fail(e.type === 'peer-unavailable' ? new Error('No room with that code.') : e));
      peer.on('open', (id) => {
        this.peer = peer;
        this.id = id;
        this.code = code;
        const conn = peer.connect(PREFIX + code, { reliable: true });
        conn.on('open', () => {
          done = true;
          this.conns.set('host', conn);
          conn.send({ type: 'hello', ...me });
          resolve(code);
        });
        conn.on('data', (msg) => this.receive(msg));
        conn.on('close', () => {
          if (this.peer) this.onEvent('left', 'The host closed the room.');
          this.close();
        });
      });
    });
  }

  /** Host: a new player is connecting. */
  accept(conn) {
    if (this.players.length >= 6) {
      conn.on('open', () => conn.close());
      return;
    }
    conn.on('open', () => this.conns.set(conn.peer, conn));
    conn.on('data', (msg) => {
      msg.from = conn.peer;
      if (msg.type === 'hello') {
        this.players = this.players.filter((p) => p.id !== conn.peer);
        this.players.push({ id: conn.peer, name: msg.name, bike: msg.bike, colors: msg.colors });
        this.sendRoster();
        return;
      }
      this.relay(msg, conn.peer);
      this.onMessage(msg);
    });
    conn.on('close', () => {
      this.conns.delete(conn.peer);
      const p = this.players.find((x) => x.id === conn.peer);
      this.players = this.players.filter((x) => x.id !== conn.peer);
      if (p) {
        this.sendRoster();
        this.onEvent('player-left', p);
      }
    });
  }

  /** Guest: a message from the host. */
  receive(msg) {
    if (msg.type === 'roster') {
      this.players = msg.players;
      this.room = { trail: msg.trail, season: msg.season };
      this.onEvent('roster');
      return;
    }
    this.onMessage(msg);
  }

  /** Host: tell everyone who's here and which trail is picked. */
  sendRoster(room = this.room) {
    if (!this.isHost) return;
    if (room) this.room = room;
    this.broadcast({ type: 'roster', players: this.players, ...(this.room ?? {}) });
    this.onEvent('roster');
  }

  /** Host: pass a guest's message to the other guests. */
  relay(msg, except) {
    for (const [id, c] of this.conns) if (id !== except && c.open) c.send(msg);
  }

  broadcast(msg) {
    for (const c of this.conns.values()) if (c.open) c.send(msg);
  }

  /** Sends to everyone (guests send to the host, which relays). */
  send(msg) {
    msg.from = this.id;
    if (this.isHost) this.broadcast(msg);
    else this.conns.get('host')?.open && this.conns.get('host').send(msg);
  }

  /** Updates my name/bike in the room. */
  updateMe(me) {
    if (!this.peer) return;
    if (this.isHost) {
      Object.assign(this.players[0], me);
      this.sendRoster();
    } else this.send({ type: 'hello', ...me });
  }

  close() {
    for (const c of this.conns.values()) c.close();
    this.conns.clear();
    this.peer?.destroy();
    this.peer = null;
    this.players = [];
    this.isHost = false;
    this.room = null;
    this.code = null;
  }
}
