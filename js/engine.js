// Regole del gioco. Nessun DOM e nessuna rete: gira uguale nel browser e nei test.

export const RULES = {
  cards: 5, // lettere a testa
  writeMs: 10_000, // tempo per scrivere la parola, se chi crea la stanza non lo cambia
  minWrite: 5, // secondi
  maxWrite: 60,
  graceMs: 1_500, // margine per le parole ancora in viaggio sulla rete
  countMs: 3_000, // 3, 2, 1
  places: 3, // risposte che passano a ogni turno
  settleMs: 800, // dopo l'ultimo voto, per correggere un tocco sbagliato
  minPlayers: 3,
  maxPlayers: 12,
  maxWord: 40,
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

/** Due risposte sono uguali se cambiano solo maiuscole, accenti, spazi o punteggiatura. */
const same = (a, b) => key(a).replace(/[^A-Z0-9]/g, '') === key(b).replace(/[^A-Z0-9]/g, '');

/** La prima lettera della risposta decide quale carta si gioca. */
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

/** Passano in 3, ma almeno un giocatore deve poter restare fuori. */
export const placesFor = (players) => Math.min(RULES.places, Math.max(1, players - 1));

/** Cambia quando una stanza salvata non è più leggibile dalle regole nuove. */
const VERSION = 5;

export class Game {
  constructor({ code, topics, writeMs = RULES.writeMs, rng = Math.random, state = null }) {
    this.rng = rng;
    this.topics = topics;
    this.s = state ?? {
      code, writeMs, phase: 'lobby', round: 0, topic: '', deadline: 0,
      players: [], entries: [], votes: {}, closeAt: 0, deck: [], seat: 0, version: VERSION,
    };
    // Stanze salvate da una versione precedente del gioco.
    this.s.writeMs ??= RULES.writeMs;
    if (this.s.version !== VERSION) {
      Object.assign(this.s, { version: VERSION, votes: {}, closeAt: 0, deck: [], entries: [], phase: this.s.phase === 'lobby' ? 'lobby' : 'deal' });
      for (const p of this.s.players) Object.assign(p, blank());
    }
    this.dirty = true;
  }

  get on() { return this.s.players.filter((p) => p.on); }
  player(id) { return this.s.players.find((p) => p.id === id); }

  // ---- entrare e uscire -------------------------------------------------

  /** `secret` riconosce chi ricarica la pagina; il nome chi rientra da un'altra scheda. */
  join(secret, rawName, now, host = false) {
    const name = clean(rawName, RULES.maxName);
    if (!name) return { error: 'name' };
    const twin = this.s.players.find((p) => key(p.name) === key(name));
    let p = this.s.players.find((q) => q.secret === secret);
    if (!p && twin) {
      if (twin.on) return { error: 'taken' };
      p = twin;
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

  /** L'host va avanti anche se manca qualcuno. */
  force(now) {
    if (this.s.phase === 'vote') this.#closeVote();
    else if (['deal', 'result'].includes(this.s.phase)) this.#count(now);
  }

  word(id, text) {
    const p = this.player(id);
    if (!p || this.s.phase !== 'write' || p.word) return false;
    const c = checkWord(text, p.cards);
    if (!c.ok) return false;
    if (this.s.players.some((q) => q.word && same(q.word, c.word))) {
      p.refused = { word: c.word, n: (p.refused?.n ?? 0) + 1 };
      return !(this.dirty = true);
    }
    const nth = this.s.players.filter((q) => q.word).length; // quanti hanno risposto prima
    Object.assign(p, { word: c.word, letter: c.letter, nth });
    return (this.dirty = true);
  }

  /** Un sì o un no per ogni risposta altrui. Si può cambiare finché non hanno votato tutti. */
  vote(id, entryId, yes) {
    const e = this.s.entries.find((x) => x.id === entryId);
    if (this.s.phase !== 'vote' || !this.player(id) || !e || e.by === id) return false;
    (this.s.votes[id] ??= {})[e.id] = !!yes;
    return (this.dirty = true);
  }

  #voted(id) {
    return this.s.entries.every((e) => e.by === id || e.id in (this.s.votes[id] ?? {}));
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
      // Si arriva sempre in fondo, anche se hanno già risposto tutti.
      if (now >= deadline + RULES.graceMs) this.#openVote();
    } else if (phase === 'vote') {
      if (!on.every((p) => this.#voted(p.id))) this.s.closeAt = 0;
      else this.s.closeAt ||= now + RULES.settleMs;
      if (this.s.closeAt && now >= this.s.closeAt) this.#closeVote();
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
    this.s.votes = {};
    this.s.closeAt = 0;
    for (const p of this.s.players) Object.assign(p, blank());
    this.#go('count', now + RULES.countMs);
  }

  /** Le risposte si mescolano: mentre si vota non si sa di chi sono. */
  #openVote() {
    this.s.entries = shuffle(this.s.players.filter((p) => p.word), this.rng)
      .map((p, i) => ({ id: 'r' + i, text: p.word, letter: p.letter, by: p.id, nth: p.nth }));
    if (this.s.entries.length) this.#go('vote');
    else this.#closeVote();
  }

  /**
   * Scartano la carta le risposte con più sì, se hanno anche la maggioranza.
   * A pari voti passa prima chi ha risposto prima.
   */
  #closeVote() {
    const { entries, players, votes } = this.s;
    for (const e of entries) {
      const v = Object.values(votes).map((x) => x[e.id]);
      e.yes = v.filter((x) => x === true).length;
      e.no = v.filter((x) => x === false).length;
      e.valid = e.yes > e.no;
    }
    entries.sort((a, b) => b.valid - a.valid || b.yes - a.yes || a.no - b.no || a.nth - b.nth);
    const places = placesFor(this.on.length);
    entries.forEach((e, i) => {
      e.win = e.valid && i < places;
      const p = this.player(e.by);
      if (e.win) p.cards = p.cards.filter((c) => c !== e.letter);
    });
    for (const p of players) p.ready = false;
    this.#go(players.some((p) => !p.cards.length) ? 'end' : 'result');
  }

  // ---- cosa vede ciascuno -----------------------------------------------

  view(id, now) {
    const s = this.s;
    const me = this.player(id);
    const name = (pid) => this.player(pid)?.name ?? '';
    return {
      code: s.code, phase: s.phase, round: s.round, writeMs: s.writeMs,
      topic: ['deal', 'count', 'lobby'].includes(s.phase) ? '' : s.topic,
      left: Math.max(0, s.deadline - now),
      players: s.players.map((p) => ({
        id: p.id, name: p.name, host: p.host, on: p.on, cards: p.cards.length,
        done: s.phase === 'write' ? !!p.word : s.phase === 'vote' ? this.#voted(p.id) : p.ready,
      })),
      me: me && {
        id, name: me.name, host: me.host, cards: me.cards, ready: me.ready,
        word: me.word, letter: me.letter, refused: me.refused,
        votes: s.votes[id] ?? {},
      },
      entries: s.phase === 'vote'
        ? s.entries.map((e) => ({ id: e.id, text: e.text, mine: e.by === id }))
        : s.entries.map(({ by, ...e }) => ({ ...e, by: name(by), mine: by === id })),
    };
  }
}

const blank = () => ({ ready: false, word: '', letter: '', nth: 0, refused: null });
