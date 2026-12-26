// Il telefono di chi crea la stanza fa da server: tiene lo stato e lo manda agli altri
// con WebRTC (PeerJS). Il server pubblico di PeerJS serve solo a farli incontrare.
// Chi non riesce a collegarsi così passa dal collegamento di riserva (relay.js).
import { Game, VERSION } from './engine.js';
import { idea } from './ideas.js';
import { GAPS, GAPS_18, TELE, TELE_18, TOPICS, TOPICS_18 } from './topics.js';
import { BROKERS, dial, listen } from './relay.js';

// Il gioco si chiamava Scartalettere: i nomi interni restano, così non si perdono stanze e nomi salvati.
const PREFIX = 'scartalettere-';
const SAVE = 'scartalettere-stanza';
const MAX_AGE = 3 * 60 * 60 * 1000;
const PING = 2_500;
const SILENCE = 9_000;
const DIRECT_WAIT = 6_000; // poi si prova la riserva
const RELAY_WAIT = 5_000;
const ANSWER_WAIT = 2_500; // arrivati al server di riserva, la stanza risponde subito

const local = ['localhost', '127.0.0.1'].includes(location.hostname);
const testPort = local && new URLSearchParams(location.search).get('peer');
const options = testPort ? { host: 'localhost', port: +testPort, path: '/', secure: false } : {};

const newCode = () => String(1000 + Math.floor(Math.random() * 9000));
const newSecret = () => crypto.getRandomValues(new Uint32Array(3)).join('-');

const store = {
  get(area, k) { try { return JSON.parse(area.getItem(k)); } catch { return null; } },
  set(area, k, v) { try { area.setItem(k, JSON.stringify(v)); } catch { /* navigazione privata */ } },
  del(area, k) { try { area.removeItem(k); } catch { /* idem */ } },
};

/** La stanza lasciata a metà da questo telefono, se è recente. */
export function savedRoom() {
  const r = store.get(localStorage, SAVE);
  return r && Date.now() - r.at < MAX_AGE ? r : null;
}
export const forgetRoom = () => store.del(localStorage, SAVE);

class Session {
  constructor({ onView, onStatus, onFail }) {
    Object.assign(this, { onView, onStatus, onFail });
    this.closed = false;
    this.wake = () => { if (!document.hidden) this.resume(); };
    document.addEventListener('visibilitychange', this.wake);
    addEventListener('online', this.wake);
  }
  close() {
    this.closed = true;
    clearInterval(this.timer);
    clearTimeout(this.retry);
    document.removeEventListener('visibilitychange', this.wake);
    removeEventListener('online', this.wake);
    this.peer?.destroy();
  }
}

// ---------------------------------------------------------------- chi ospita

export class HostSession extends Session {
  constructor({ name, rules = {}, saved = null, ...cb }) {
    super(cb);
    this.isHost = true;
    this.conns = new Map(); // connessione -> id giocatore
    this.code = saved?.code ?? newCode();
    this.resumed = !!saved;
    this.usable = false; // qualcuno può entrare, in un modo o nell'altro
    this.tries = 0;
    const adult = saved ? saved.state.adult : rules.adult;
    const decks = adult ? { topics: TOPICS_18, gaps: GAPS_18, tele: TELE_18 } : { topics: TOPICS, gaps: GAPS, tele: TELE };
    this.game = new Game({ code: this.code, ...decks, ...rules, idea, state: saved?.state ?? null });
    if (saved) {
      // Gli altri rientrano da soli entro pochi secondi.
      for (const p of this.game.s.players) p.seen = Date.now() + 6_000;
      this.id = this.game.s.players.find((p) => p.host).id;
    } else {
      this.id = this.game.join(newSecret(), name, Date.now(), true).id;
    }
    if (saved) this.listen(true);
    this.open();
    this.timer = setInterval(() => this.loop(), 100);
    setTimeout(() => { if (!this.closed && !this.usable) this.onStatus('server'); }, 10_000);
  }

  open() {
    if (this.closed) return;
    this.peer?.destroy();
    this.up = false;
    const peer = (this.peer = new Peer(PREFIX + this.code, options));
    peer.on('open', () => { this.up = true; this.tries = 0; this.listen(); this.opened(); });
    peer.on('connection', (conn) => this.accept(conn));
    peer.on('disconnected', () => {
      if (this.closed || peer !== this.peer || !this.up) return;
      // Chi è già dentro continua a giocare; serve solo a far entrare altri.
      clearTimeout(this.retry);
      this.retry = setTimeout(() => this.resume(), 1_500);
    });
    peer.on('error', (e) => {
      if (this.closed || peer !== this.peer) return;
      if (e.type === 'browser-incompatible') return this.listen(true);
      if (e.type === 'peer-unavailable' || e.type === 'webrtc') return;
      if (this.up) return;
      if (e.type === 'unavailable-id' && !this.resumed && !this.usable) {
        this.relay?.close();
        this.relay = null;
        this.relayUp = false;
        this.code = this.game.s.code = newCode();
        return this.open();
      }
      // Dopo un ricaricamento il server libera il codice solo dopo qualche secondo.
      if (++this.tries > 1) this.listen(true);
      if (this.tries > 2 && !this.usable) this.onStatus('server');
      clearTimeout(this.retry);
      this.retry = setTimeout(() => this.open(), 2_500);
    });
  }

  /** La riserva parte insieme alla stanza; se PeerJS non risponde, basta da sola. */
  listen(alone = false) {
    if (alone) this.alone = true;
    this.relay ??= listen(this.code, {
      onConn: (conn) => this.accept(conn),
      onReady: () => { this.relayUp = true; if (this.alone) this.opened(); },
    });
    if (this.alone && this.relayUp) this.opened();
  }

  opened() {
    this.usable = true;
    this.onStatus('');
    this.game.dirty = true;
  }

  close() {
    this.relay?.close();
    super.close();
  }

  resume() {
    if (this.closed || !this.peer) return;
    if (this.peer.destroyed) this.open();
    else if (this.peer.disconnected && this.up) this.peer.reconnect();
  }

  accept(conn) {
    conn.on('data', (m) => {
      const now = Date.now();
      if (m?.t === 'hello') {
        const r = this.game.join(String(m.secret).slice(0, 60), m.name, now);
        if (r.error) return conn.send({ t: 'no', why: r.error });
        for (const [old, id] of this.conns) {
          if (id === r.id && old !== conn) { this.conns.delete(old); old.close(); }
        }
        this.conns.set(conn, r.id);
        return;
      }
      const id = this.conns.get(conn);
      if (!id) return;
      if (!this.game.player(id)) { // tolto dalla stanza mentre era assente: che si ripresenti
        this.conns.delete(conn);
        return conn.close();
      }
      this.game.seen(id, now);
      if (m?.t === 'ping') conn.send({ t: 'pong' });
      else if (m?.t === 'bye') { this.game.leave(id); this.conns.delete(conn); }
      else this.play(id, m, now);
    });
    conn.on('close', () => {
      const id = this.conns.get(conn);
      this.conns.delete(conn);
      if (id) this.game.leave(id);
    });
    conn.on('error', () => conn.close());
  }

  play(id, m, now) {
    if (m?.t === 'ready') this.game.ready(id);
    else if (m?.t === 'word') this.game.word(id, m.v?.text ?? m.v, now, m.v?.ms, m.v?.at);
    else if (m?.t === 'over') this.game.over(id, m.v);
    else if (m?.t === 'contest') this.game.contest(id, m.v);
    else if (m?.t === 'swap') this.game.swap(id, m.v?.out, m.v?.into);
    else if (m?.t === 'gift') this.game.gift(id, m.v?.card, m.v?.to);
    else if (m?.t === 'drop') this.game.drop(id, m.v?.card);
    else if (m?.t === 'bet') this.game.bet(id, m.v);
    else if (m?.t === 'enter') this.game.enter(id, m.v);
    else if (m?.t === 'stake') this.game.stake(id, m.v);
    else if (m?.t === 'buy') this.game.buy(id, m.v, now);
    else if (m?.t === 'guess') this.game.guess(id, m.v?.id, m.v?.who);
    else if (m?.t === 'vote') this.game.vote(id, m.v?.id, m.v?.yes);
  }

  act(t, v) {
    if (t === 'start') this.game.start();
    else if (t === 'force') this.game.force(Date.now());
    else this.play(this.id, { t, v }, Date.now());
    this.loop();
  }

  loop() {
    const now = Date.now();
    // Se questo telefono si è fermato (per esempio per mandare il link), gli altri non c'entrano.
    const pause = now - (this.beat ?? now);
    if (pause > 2_000) for (const p of this.game.s.players) p.seen += pause;
    this.beat = now;
    this.game.tick(now, SILENCE);
    if (!this.game.dirty) return;
    this.game.dirty = false;
    for (const [conn, id] of this.conns) {
      if (conn.open && this.game.player(id)?.on) conn.send({ t: 'view', v: this.game.view(id, now) });
    }
    if (this.closed) return;
    if (this.usable || this.resumed) this.onView(this.game.view(this.id, now));
    store.set(localStorage, SAVE, { code: this.code, state: this.game.s, at: now });
  }

  leave() {
    for (const conn of this.conns.keys()) if (conn.open) conn.send({ t: 'closed' });
    this.closed = true;
    clearInterval(this.timer);
    forgetRoom();
    setTimeout(() => this.close(), 300);
  }
}

// --------------------------------------------------------------- chi si unisce

export class GuestSession extends Session {
  constructor({ code, name, ...cb }) {
    super(cb);
    Object.assign(this, { code, name, isHost: false, inside: false });
    this.secret = store.get(sessionStorage, 'secret') ?? newSecret();
    store.set(sessionStorage, 'secret', this.secret);
    this.ways = ['direct', ...BROKERS];
    this.way = 0; // resta sull'ultima strada che ha funzionato
    this.open();
    this.timer = setInterval(() => this.watch(), PING);
  }

  open() {
    if (this.closed) return;
    this.drop();
    this.last = Date.now();
    const way = this.ways[this.way];
    const attempt = (this.attempt = {});
    const next = () => { if (attempt === this.attempt) this.next(); };
    this.limit = setTimeout(next, way === 'direct' ? DIRECT_WAIT : RELAY_WAIT);
    if (way !== 'direct') {
      const conn = dial(way, this.code);
      conn.on('open', () => {
        clearTimeout(this.limit);
        if (attempt === this.attempt) this.limit = setTimeout(next, ANSWER_WAIT);
      });
      return this.use(conn, next);
    }

    const peer = (this.peer = new Peer(options));
    peer.on('open', () => {
      if (attempt !== this.attempt) return;
      this.use(peer.connect(PREFIX + this.code, { reliable: true, serialization: 'json' }), next);
    });
    peer.on('error', (e) => {
      // Se cade solo il server d'incontro, la partita va avanti lo stesso.
      if (this.conn?.open && Date.now() - this.last < SILENCE) return;
      if (e.type === 'peer-unavailable') this.unknown = true;
      next();
    });
  }

  use(conn, next) {
    this.conn = conn;
    conn.on('open', () => conn.send({ t: 'hello', secret: this.secret, name: this.name }));
    conn.on('data', (m) => {
      if (this.closed || conn !== this.conn) return;
      this.last = Date.now();
      if (m?.t === 'view' && m.v.version !== VERSION) this.onFail('version');
      else if (m?.t === 'view') {
        clearTimeout(this.limit);
        const back = this.inside && !this.here; // rientrato: qualche tocco può essersi perso
        this.inside = this.here = true;
        this.onStatus('');
        this.onView(m.v, back);
      } else if (m?.t === 'no') this.onFail(m.why);
      else if (m?.t === 'closed') this.onFail('closed');
    });
    conn.on('close', () => {
      if (conn !== this.conn) return;
      if (this.here) this.lost(); else next();
    });
  }

  /** Questa strada non va: si prova la prossima. */
  next() {
    if (this.closed) return;
    this.drop();
    this.way = (this.way + 1) % this.ways.length;
    if (!this.inside && this.way === 0) return this.onFail(this.unknown ? 'room' : 'network');
    if (this.inside) this.onStatus('lost');
    this.retry = setTimeout(() => this.open(), this.inside ? 1_000 : 0);
  }

  /** Era collegato ed è caduto: si riparte dalla stessa strada. */
  lost() {
    if (this.closed) return;
    this.drop();
    this.onStatus('lost');
    this.retry = setTimeout(() => this.open(), 1_000);
  }

  drop() {
    clearTimeout(this.limit);
    clearTimeout(this.retry);
    const { conn, peer } = this;
    this.conn = this.peer = this.attempt = null;
    this.here = false;
    conn?.close();
    peer?.destroy();
  }

  watch() {
    if (!this.here) return;
    if (this.conn?.open) this.conn.send({ t: 'ping' });
    if (Date.now() - this.last > SILENCE + 1_000) this.lost();
  }

  resume() {
    if (this.closed || !this.inside) return;
    if (this.conn?.open && Date.now() - this.last < SILENCE) this.conn.send({ t: 'ping' });
    else this.open();
  }

  act(t, v) { if (this.conn?.open) this.conn.send({ t, v }); }

  /** Una parola non è ancora arrivata: se di là non risponde nessuno il collegamento è morto, e si rifà. */
  check() {
    if (!this.here) return; // si sta già ricollegando
    if (Date.now() - this.last > 2_500) {
      this.onStatus('lost');
      return this.open();
    }
    if (this.conn?.open) this.conn.send({ t: 'ping' });
  }

  close() {
    this.closed = true;
    this.drop();
    super.close();
  }

  leave() {
    this.act('bye');
    this.closed = true;
    setTimeout(() => this.close(), 300);
  }
}
