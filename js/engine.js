// Regole del gioco. Nessun DOM e nessuna rete: gira uguale nel browser e nei test.

export const RULES = {
  cards: 5, // lettere a testa
  writeMs: 10_000, // tempo per scrivere la parola, se chi crea la stanza non lo cambia
  minWrite: 5, // secondi
  maxWrite: 60,
  graceMs: 1_200, // margine per le parole ancora in viaggio sulla rete
  countMs: 3_000, // 3, 2, 1
  voteMs: 30_000,
  podium: 3, // parole che passano a ogni turno
  minPlayers: 3,
  maxPlayers: 12,
  maxWord: 24,
  maxName: 14,
};

// Peso di ogni iniziale: circa quante parole italiane comuni cominciano così.
const LETTERS = {
  A: 9, B: 7, C: 11, D: 7, E: 5, F: 8, G: 7, I: 6, L: 7, M: 9, N: 5,
  O: 5, P: 11, R: 8, S: 11, T: 8, U: 2, V: 7, Q: 1, Z: 2,
};
const HARD = new Set(['Q', 'U', 'Z']);

export const clean = (text, max) =>
  String(text ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, max);

const key = (text) =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();

export function initial(text) {
  const m = key(clean(text, RULES.maxWord)).match(/[A-Z]/);
  return m ? m[0] : '';
}

/** La prima lettera della parola decide quale carta si gioca. */
export function checkWord(text, cards) {
  const word = clean(text, RULES.maxWord);
  const letter = initial(word);
  if (!letter) return { ok: false, letter: '', why: 'empty' };
  if (!cards.includes(letter)) return { ok: false, letter, why: 'letter' };
  if (key(word).replace(/[^A-Z]/g, '').length < 2) return { ok: false, letter, why: 'short' };
  return { ok: true, letter, word };
}

export function shuffle(list, rng = Math.random) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Cinque lettere tutte diverse, al massimo una difficile. */
export function deal(n = RULES.cards, rng = Math.random) {
  const hand = [];
  const pool = { ...LETTERS };
  while (hand.length < n) {
    const entries = Object.entries(pool);
    let r = rng() * entries.reduce((s, [, w]) => s + w, 0);
    const [letter] = entries.find(([, w]) => (r -= w) < 0) ?? entries[entries.length - 1];
    hand.push(letter);
    delete pool[letter];
    if (HARD.has(letter)) for (const h of HARD) delete pool[h];
  }
  return hand.sort();
}

/** I secondi scelti da chi crea la stanza, o null se fuori dai limiti. */
export function writeTime(value) {
  const s = Number(value);
  return Number.isInteger(s) && s >= RULES.minWrite && s <= RULES.maxWrite ? s * 1000 : null;
}

/** Quante parole passano: 3, ma almeno un giocatore deve poter restare fuori. */
export const podiumFor = (players) => Math.min(RULES.podium, Math.max(1, players - 1));

/** Quanti voti ha chi può scegliere fra `options` parole altrui. */
export const votesFor = (podium, options) =>
  options === 0 ? 0 : Math.min(podium, Math.max(1, options - 1));

export class Game {
  constructor({ code, topics, writeMs = RULES.writeMs, rng = Math.random, state = null }) {
    this.rng = rng;
    this.topics = topics;
    this.s = state ?? {
      code, writeMs, phase: 'lobby', round: 0, topic: '', deadline: 0,
      players: [], entries: [], podium: 0, deck: [], seat: 0,
    };
    this.s.writeMs ??= RULES.writeMs;
    this.dirty = true;
  }

  get on() { return this.s.players.filter((p) => p.on); }
  player(id) { return this.s.players.find((p) => p.id === id); }

  // ---- entrare e uscire -------------------------------------------------

  /** `secret` riconosce chi ricarica la pagina; il nome chi rientra da un'altra scheda. */
  join(secret, rawName, now, host = false) {
    const name = clean(rawName, RULES.maxName);
    if (!name) return { error: 'name' };
    const same = this.s.players.find((p) => key(p.name) === key(name));
    let p = this.s.players.find((q) => q.secret === secret);
    if (!p && same) {
      if (same.on) return { error: 'taken' };
      p = same;
      p.secret = secret;
    }
    if (!p) {
      if (this.s.players.length >= RULES.maxPlayers) return { error: 'full' };
      p = { id: 'p' + ++this.s.seat, secret, name, host, cards: [], ...blank() };
      if (!['lobby', 'end'].includes(this.s.phase)) p.cards = deal(RULES.cards, this.rng);
      this.s.players.push(p);
    }
    p.on = true;
    p.seen = now;
    this.dirty = true;
    return { id: p.id };
  }

  seen(id, now) {
    const p = this.player(id);
    if (!p) return;
    p.seen = now;
    if (!p.on) { p.on = true; this.dirty = true; }
  }

  leave(id) {
    const p = this.player(id);
    if (!p || p.host) return;
    if (this.s.phase === 'lobby') this.s.players = this.s.players.filter((q) => q !== p);
    else p.on = false;
    this.dirty = true;
  }

  // ---- mosse ------------------------------------------------------------

  start() {
    if (!['lobby', 'end'].includes(this.s.phase) || this.on.length < RULES.minPlayers) return false;
    this.s.players = this.on;
    for (const p of this.s.players) Object.assign(p, blank(), { cards: deal(RULES.cards, this.rng) });
    Object.assign(this.s, { phase: 'deal', round: 0, topic: '', entries: [] });
    return (this.dirty = true);
  }

  ready(id) {
    const p = this.player(id);
    if (!p || !['deal', 'result'].includes(this.s.phase) || p.ready) return;
    p.ready = true;
    this.dirty = true;
  }

  /** L'host parte anche se manca qualcuno. */
  force(now) {
    if (['deal', 'result'].includes(this.s.phase)) this.#count(now);
  }

  word(id, text, now) {
    const p = this.player(id);
    if (!p || this.s.phase !== 'write' || p.word) return false;
    const c = checkWord(text, p.cards);
    if (!c.ok) return false;
    Object.assign(p, { word: c.word, letter: c.letter, at: now });
    return (this.dirty = true);
  }

  vote(id, ids) {
    const p = this.player(id);
    if (!p || this.s.phase !== 'vote' || p.voted || !Array.isArray(ids)) return false;
    const options = this.#options(id).map((e) => e.id);
    p.voted = [...new Set(ids)]
      .filter((e) => options.includes(e))
      .slice(0, votesFor(this.s.podium, options.length));
    return (this.dirty = true);
  }

  // ---- orologio ---------------------------------------------------------

  tick(now, timeout = 9_000) {
    for (const p of [...this.s.players]) {
      if (p.on && !p.host && now - p.seen > timeout) this.leave(p.id);
    }
    const { phase, deadline } = this.s;
    const on = this.on;
    if (phase === 'deal' || phase === 'result') {
      if (on.length && on.every((p) => p.ready)) this.#count(now);
    } else if (phase === 'count') {
      if (now >= deadline) this.#go('write', now + this.s.writeMs);
    } else if (phase === 'write') {
      if (now >= deadline + RULES.graceMs || on.every((p) => p.word)) this.#openVote(now);
    } else if (phase === 'vote') {
      const done = on.every((p) => p.voted || !this.#options(p.id).length);
      if (now >= deadline + RULES.graceMs || done) this.#closeVote();
    }
  }

  #go(phase, deadline = 0) {
    this.s.phase = phase;
    this.s.deadline = deadline;
    this.dirty = true;
  }

  #count(now) {
    if (!this.s.deck.length) this.s.deck = shuffle(this.topics.keys(), this.rng);
    this.s.topic = this.topics[this.s.deck.pop()];
    this.s.round++;
    this.s.entries = [];
    for (const p of this.s.players) Object.assign(p, blank());
    this.#go('count', now + RULES.countMs);
  }

  #options(id) {
    return this.s.entries.filter((e) => !e.authors.includes(id));
  }

  #openVote(now) {
    // Due giocatori con la stessa parola la condividono: passano o tornano insieme.
    const byWord = new Map();
    for (const p of this.s.players.filter((q) => q.word)) {
      const k = key(p.word);
      const e = byWord.get(k) ?? { text: p.word, letter: p.letter, authors: [], at: p.at, votes: 0, win: false };
      e.authors.push(p.id);
      e.at = Math.min(e.at, p.at);
      byWord.set(k, e);
    }
    this.s.entries = shuffle(byWord.values(), this.rng).map((e, i) => ({ id: 'w' + i, ...e }));
    this.s.podium = podiumFor(this.on.length);
    if (this.s.entries.length) this.#go('vote', now + RULES.voteMs);
    else this.#closeVote();
  }

  #closeVote() {
    const { entries, players, podium } = this.s;
    for (const p of players) for (const id of p.voted ?? []) entries.find((e) => e.id === id).votes++;
    // A parità di voti passa chi ha scritto prima. Senza voti non si passa mai.
    entries.sort((a, b) => b.votes - a.votes || a.at - b.at);
    entries.forEach((e, i) => { e.win = i < podium && e.votes > 0; });
    for (const e of entries.filter((x) => x.win)) {
      for (const id of e.authors) {
        const p = this.player(id);
        p.cards = p.cards.filter((c) => c !== e.letter);
      }
    }
    for (const p of players) p.ready = false;
    this.#go(players.some((p) => !p.cards.length) ? 'end' : 'result');
  }

  // ---- cosa vede ciascuno -----------------------------------------------

  view(id, now) {
    const s = this.s;
    const me = this.player(id);
    const open = ['result', 'end'].includes(s.phase);
    const options = this.#options(id).length;
    const name = (pid) => this.player(pid)?.name ?? '';
    return {
      code: s.code, phase: s.phase, round: s.round, writeMs: s.writeMs,
      topic: ['deal', 'count', 'lobby'].includes(s.phase) ? '' : s.topic,
      left: Math.max(0, s.deadline - now),
      podium: s.podium,
      votes: votesFor(s.podium, options),
      players: s.players.map((p) => ({
        id: p.id, name: p.name, host: p.host, on: p.on, cards: p.cards.length,
        done: s.phase === 'write' ? !!p.word : s.phase === 'vote' ? !!p.voted : p.ready,
      })),
      me: me && {
        id, name: me.name, host: me.host, cards: me.cards, ready: me.ready,
        word: me.word, letter: me.letter, voted: !!me.voted,
      },
      entries: ['vote', 'result', 'end'].includes(s.phase)
        ? s.entries.map((e) => ({
          id: e.id, text: e.text, mine: e.authors.includes(id),
          ...(open && { letter: e.letter, votes: e.votes, win: e.win, by: e.authors.map(name) }),
        }))
        : [],
    };
  }
}

const blank = () => ({ ready: false, word: '', letter: '', at: 0, voted: null });
