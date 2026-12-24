// Regole del gioco. Nessun DOM e nessuna rete: gira uguale nel browser e nei test.

export const RULES = {
  cards: 5, // lettere a testa
  writeMs: 10_000, // tempo per scrivere la parola, se chi crea la stanza non lo cambia
  minWrite: 5, // secondi
  maxWrite: 60,
  graceMs: 1_200, // margine per le parole ancora in viaggio sulla rete
  settleMs: 700, // idem, quando i posti sono finiti
  lagMs: 1_500, // ritardo di rete massimo che si riconosce a chi scrive
  countMs: 3_000, // 3, 2, 1
  podium: 3, // risposte diverse che passano a ogni turno
  contestMs: 20_000, // tempo per giudicare una risposta contestata
  contestMin: 2, // «non valida» che servono almeno, oltre alla maggioranza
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

/** Quante risposte passano: le prime 3, ma almeno un giocatore deve poter restare fuori. */
export const podiumFor = (players) => Math.min(RULES.podium, Math.max(1, players - 1));

export class Game {
  constructor({ code, topics, writeMs = RULES.writeMs, rng = Math.random, state = null }) {
    this.rng = rng;
    this.topics = topics;
    this.s = state ?? {
      code, writeMs, phase: 'lobby', round: 0, topic: '', deadline: 0,
      players: [], entries: [], podium: 0, from: 0, closeAt: 0, contest: null, deck: [], seat: 0,
    };
    // Stanze salvate da una versione precedente del gioco.
    this.s.writeMs ??= RULES.writeMs;
    if (state && !('contest' in state)) Object.assign(this.s, { from: 0, closeAt: 0, contest: null, deck: [], entries: [], phase: state.phase === 'lobby' ? 'lobby' : 'deal' });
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

  /** L'host parte anche se manca qualcuno. */
  force(now) {
    if (['deal', 'result'].includes(this.s.phase)) this.#proceed(now);
  }

  /**
   * `ms` è il tempo misurato sul telefono di chi scrive, da quando ha visto l'argomento:
   * così una rete lenta non fa perdere il posto.
   */
  word(id, text, now, ms = NaN) {
    const p = this.player(id);
    if (!p || this.s.phase !== 'write' || p.word) return false;
    const c = checkWord(text, p.cards);
    if (!c.ok) return false;
    if (this.#written().some((q) => same(q.word, c.word))) {
      p.refused = { word: c.word, n: (p.refused?.n ?? 0) + 1 };
      return !(this.dirty = true);
    }
    const claimed = Number.isFinite(ms) ? this.s.from + ms : now;
    const at = Math.min(now, Math.max(claimed, now - RULES.lagMs, this.s.from));
    Object.assign(p, { word: c.word, letter: c.letter, at });
    if (this.#written().length >= this.s.podium && !this.s.closeAt) this.s.closeAt = now + RULES.settleMs;
    return (this.dirty = true);
  }

  // ---- contestazioni ----------------------------------------------------

  /** Chi contesta una risposta che è passata apre il giudizio di tutti gli altri. */
  contest(id, entryId, now) {
    const e = this.s.entries.find((x) => x.id === entryId);
    if (this.s.phase !== 'result' || !this.player(id)?.on) return false;
    if (!e?.win || e.contested || e.by === id) return false;
    this.s.contest = { entry: e.id, by: id, votes: { [id]: false } };
    this.#go('contest', now + RULES.contestMs);
    return true;
  }

  judge(id, valid) {
    const c = this.s.contest;
    if (this.s.phase !== 'contest' || !this.player(id) || id in c.votes) return false;
    if (this.#contested().by === id) return false;
    c.votes[id] = !!valid;
    return (this.dirty = true);
  }

  #contested() { return this.s.entries.find((e) => e.id === this.s.contest.entry); }

  /** In parità la risposta resta valida. */
  #verdict() {
    const e = this.#contested();
    const votes = Object.values(this.s.contest.votes);
    e.contested = true;
    e.yes = votes.filter((v) => v).length;
    e.no = votes.length - e.yes;
    e.void = e.no > e.yes && e.no >= RULES.contestMin;
    this.s.contest = null;
    this.#settle();
  }

  #written() {
    return this.s.players.filter((p) => p.word).sort((a, b) => a.at - b.at);
  }

  // ---- orologio ---------------------------------------------------------

  tick(now, timeout = 9_000) {
    for (const p of [...this.s.players]) {
      if (p.on && !p.host && now - p.seen > timeout) this.leave(p.id);
    }
    const { phase, deadline } = this.s;
    const on = this.on;
    if (phase === 'deal' || phase === 'result') {
      if (on.length && on.every((p) => p.ready)) this.#proceed(now);
    } else if (phase === 'count') {
      if (now >= deadline) {
        this.s.from = now;
        this.#go('write', now + this.s.writeMs);
      }
    } else if (phase === 'write') {
      const full = this.s.closeAt && now >= this.s.closeAt;
      if (full || now >= deadline + RULES.graceMs || on.every((p) => p.word)) this.#close();
    } else if (phase === 'contest') {
      const author = this.#contested().by;
      const done = on.every((p) => p.id === author || p.id in this.s.contest.votes);
      if (done || now >= deadline + RULES.graceMs) this.#verdict();
    }
  }

  /** Si vince solo adesso: fino a qui una risposta si può ancora contestare. */
  #proceed(now) {
    if (this.s.phase === 'result' && this.s.players.some((p) => !p.cards.length)) this.#go('end');
    else this.#count(now);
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
    this.s.closeAt = 0;
    this.s.podium = podiumFor(this.on.length);
    for (const p of this.s.players) Object.assign(p, blank());
    this.#go('count', now + RULES.countMs);
  }

  #close() {
    for (const p of this.s.players) p.hand = p.cards;
    this.s.entries = this.#written().map((p, i) => ({
      id: 'r' + i, text: p.word, letter: p.letter, by: p.id, ms: p.at - this.s.from,
    }));
    this.#settle();
  }

  /** Le prime risposte valide scartano la carta, le altre la riprendono. */
  #settle() {
    let places = this.s.podium;
    for (const e of this.s.entries) {
      e.win = !e.void && places-- > 0;
      const p = this.player(e.by);
      if (p) p.cards = e.win ? p.hand.filter((c) => c !== e.letter) : p.hand;
    }
    for (const p of this.s.players) p.ready = false;
    this.#go('result');
  }

  #contestView(id, name) {
    const e = this.#contested();
    const { by, votes } = this.s.contest;
    return {
      text: e.text, author: name(e.by), by: name(by),
      mine: e.by === id, opened: by === id, vote: votes[id] ?? null,
      voted: Object.keys(votes).length,
      voters: this.on.filter((p) => p.id !== e.by).length,
    };
  }

  // ---- cosa vede ciascuno -----------------------------------------------

  view(id, now) {
    const s = this.s;
    const me = this.player(id);
    const name = (pid) => this.player(pid)?.name ?? '';
    return {
      code: s.code, phase: s.phase, round: s.round, writeMs: s.writeMs,
      topic: ['deal', 'count', 'lobby'].includes(s.phase) ? '' : s.topic,
      contest: s.contest && this.#contestView(id, name),
      left: Math.max(0, s.deadline - now),
      podium: s.podium,
      places: Math.max(0, s.podium - this.#written().length),
      players: s.players.map((p) => ({
        id: p.id, name: p.name, host: p.host, on: p.on, cards: p.cards.length,
        done: s.phase === 'write' ? !!p.word : s.phase === 'contest' ? p.id in s.contest.votes : p.ready,
      })),
      me: me && {
        id, name: me.name, host: me.host, cards: me.cards, ready: me.ready,
        word: me.word, letter: me.letter, refused: me.refused,
      },
      entries: ['result', 'end'].includes(s.phase)
        ? s.entries.map(({ by, ...e }) => ({ ...e, by: name(by), mine: by === id }))
        : [],
    };
  }
}

const blank = () => ({ ready: false, word: '', letter: '', at: 0, refused: null });
