// Regole del gioco. Nessun DOM e nessuna rete: gira uguale nel browser e nei test.

export const RULES = {
  cards: 5, // lettere a testa
  writeMs: 10_000, // tempo per scrivere la parola, se chi crea la stanza non lo cambia
  minWrite: 5, // secondi
  maxWrite: 60,
  graceMs: 1_500, // margine per le parole ancora in viaggio sulla rete
  countMs: 3_000, // 3, 2, 1
  places: 3, // risposte che passano a ogni turno
  maxPlaces: 6,
  settleMs: 800, // attesa dopo l'ultimo voto o l'ultimo posto, per i tocchi sbagliati e la rete
  lagMs: 1_500, // ritardo di rete massimo che si riconosce a chi risponde
  specialEvery: 3, // ogni quanti turni arriva un round speciale
  doubleTime: 1.5, // «Vale doppio!»: quanto tempo in più
  offers: 3, // «Swap!»: lettere fra cui scegliere
  contestMin: 2, // «non vale» che servono almeno per annullare, oltre alla maggioranza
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
export const deal = (n = RULES.cards, rng = Math.random) => draw(n, rng);

/** `n` lettere diverse, mai fra quelle in `without`. */
function draw(n, rng, without = []) {
  const hand = [];
  const pool = { ...LETTERS };
  for (const l of without) delete pool[l];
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

/** Quante risposte passano: almeno un giocatore deve poter restare fuori. */
export const placesFor = (players, wanted = RULES.places) => Math.min(wanted, Math.max(1, players - 1));

/**
 * chill: si arriva in fondo al tempo, poi si vota ogni risposta.
 * race: il turno si chiude alle prime risposte arrivate, che si possono contestare.
 */
export const MODES = ['chill', 'race'];

/**
 * I round speciali.
 * double: due risposte a testa. swap: chi passa può cambiare una carta. complete: frase con un buco.
 */
export const SPECIALS = ['double', 'swap', 'complete'];

/** Cambia quando stanze salvate o pagine vecchie non sono più compatibili con le regole nuove. */
export const VERSION = 7;

export class Game {
  constructor({ code, topics, gaps = [], writeMs = RULES.writeMs, mode = 'chill', wanted = RULES.places, adult = false, rng = Math.random, state = null }) {
    this.rng = rng;
    this.topics = topics;
    this.gaps = gaps;
    this.s = state ?? {
      code, writeMs, mode, wanted, adult, phase: 'lobby', round: 0, topic: '', deadline: 0,
      players: [], entries: [], votes: {}, contest: null, places: 0, from: 0, closeAt: 0,
      special: '', next: '', turnMs: writeMs, bag: [], deck: [], gapDeck: [], seat: 0, version: VERSION,
    };
    // Stanze salvate da una versione precedente del gioco.
    this.s.writeMs ??= RULES.writeMs;
    if (this.s.version !== VERSION) {
      this.s.mode ??= 'chill';
      this.s.wanted ??= RULES.places;
      this.s.adult ??= false;
      Object.assign(this.s, { version: VERSION, contest: null, votes: {}, closeAt: 0, special: '', next: '', turnMs: this.s.writeMs, bag: [], deck: [], gapDeck: [], entries: [], phase: this.s.phase === 'lobby' ? 'lobby' : 'deal' });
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
    Object.assign(this.s, { phase: 'deal', round: 0, topic: '', special: '', next: '', entries: [] });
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
    else if (['deal', 'result'].includes(this.s.phase)) this.#proceed(now);
  }

  /**
   * `ms` è il tempo misurato sul telefono di chi risponde, da quando ha visto l'argomento:
   * così una rete lenta non fa perdere il posto.
   */
  word(id, text, now, ms = NaN) {
    const p = this.player(id);
    if (!p || this.s.phase !== 'write' || this.#answered(p)) return false;
    const used = p.answers.map((a) => a.letter);
    const c = checkWord(text, p.cards.filter((l) => !used.includes(l)));
    if (!c.ok) return false;
    const before = this.#answers();
    if (before.some((a) => same(a.text, c.word))) {
      p.refused = { word: c.word, n: (p.refused?.n ?? 0) + 1 };
      return !(this.dirty = true);
    }
    const arrived = now - this.s.from;
    const took = Math.max(0, arrived - RULES.lagMs, Math.min(arrived, Number.isFinite(ms) ? ms : arrived));
    p.answers.push({ text: c.word, letter: c.letter, ms: Math.min(took, this.s.turnMs), nth: before.length });
    if (this.s.mode === 'race' && before.length + 1 >= this.s.places) this.s.closeAt ||= now + RULES.settleMs;
    return (this.dirty = true);
  }

  #answers() { return this.s.players.flatMap((p) => p.answers); }
  #limit(p) { return Math.min(this.s.special === 'double' ? 2 : 1, p.cards.length); }
  #answered(p) { return p.answers.length >= this.#limit(p); }

  /** «Swap!»: chi è passato cambia una carta rimasta con una delle lettere offerte. */
  swap(id, out, into) {
    const p = this.player(id);
    if (!p || this.s.phase !== 'result' || p.swap) return false;
    if (!p.offer?.includes(into) || !p.cards.includes(out)) return false;
    p.swap = { out, into };
    p.cards = exchange(p.cards, p.swap);
    return (this.dirty = true);
  }

  /** A tempo: chi non è convinto di una risposta passata la mette ai voti. */
  contest(id, entryId) {
    const e = this.s.entries.find((x) => x.id === entryId);
    if (this.s.mode !== 'race' || this.s.phase !== 'result' || !this.player(id)?.on) return false;
    if (!e?.win || e.contested || e.by === id) return false;
    this.s.contest = { entry: e.id, by: id };
    this.s.votes = { [id]: { [e.id]: false } };
    this.s.closeAt = 0;
    this.#go('vote');
    return true;
  }

  /** Un sì o un no per ogni risposta altrui. Si può cambiare finché non hanno votato tutti. */
  vote(id, entryId, yes) {
    const e = this.s.phase === 'vote' && this.#ballot().find((x) => x.id === entryId);
    if (!e || !this.player(id) || e.by === id) return false;
    (this.s.votes[id] ??= {})[e.id] = !!yes;
    return (this.dirty = true);
  }

  /** Cosa si sta votando: tutte le risposte, o solo quella contestata. */
  #ballot() {
    const { entries, contest } = this.s;
    return contest ? entries.filter((e) => e.id === contest.entry) : entries;
  }

  #voted(id) {
    return this.#ballot().every((e) => e.by === id || e.id in (this.s.votes[id] ?? {}));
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
        this.#go('write', now + this.s.turnMs);
      }
    } else if (phase === 'write') {
      const full = this.s.mode === 'race'
        && ((this.s.closeAt && now >= this.s.closeAt) || on.every((p) => this.#answered(p)));
      if (full || now >= deadline + RULES.graceMs) this.#closeWrite();
    } else if (phase === 'vote') {
      if (!on.every((p) => this.#voted(p.id))) this.s.closeAt = 0;
      else this.s.closeAt ||= now + RULES.settleMs;
      if (this.s.closeAt && now >= this.s.closeAt) this.#closeVote();
    }
  }

  /** A tempo si vince solo adesso: fino a qui una risposta si può ancora contestare. */
  #proceed(now) {
    if (this.s.phase === 'result' && this.#finished()) this.#go('end');
    else this.#count(now);
  }

  #finished() { return this.s.players.some((p) => !p.cards.length); }

  #go(phase, deadline = 0) {
    this.s.phase = phase;
    this.s.deadline = deadline;
    this.dirty = true;
  }

  #count(now) {
    this.s.round++;
    this.s.special = this.s.next;
    this.s.next = (this.s.round + 1) % RULES.specialEvery === 0 ? this.#drawSpecial() : '';
    this.s.topic = this.s.special === 'complete' ? this.#drawFrom('gapDeck', this.gaps) : this.#drawFrom('deck', this.topics);
    this.s.turnMs = this.s.special === 'double' ? Math.ceil((this.s.writeMs * RULES.doubleTime) / 1000) * 1000 : this.s.writeMs;
    this.s.entries = [];
    this.s.votes = {};
    this.s.closeAt = 0;
    for (const p of this.s.players) Object.assign(p, blank());
    this.s.places = placesFor(this.on.length, this.s.wanted);
    if (this.s.special === 'double') { // il doppio dei posti, ma una risposta può sempre restare fuori
      const total = this.on.reduce((n, p) => n + this.#limit(p), 0);
      this.s.places = Math.min(this.s.places * 2, Math.max(1, total - 1));
    }
    this.#go('count', now + RULES.countMs);
  }

  #drawFrom(name, list) {
    if (!this.s[name].length) this.s[name] = shuffle(list.keys(), this.rng);
    return list[this.s[name].pop()];
  }

  /** Escono tutti prima di ripetersi, e mai due volte di fila lo stesso. */
  #drawSpecial() {
    if (!this.s.bag.length) {
      this.s.bag = shuffle(SPECIALS.filter((x) => x !== 'complete' || this.gaps.length), this.rng);
      if (this.s.bag.at(-1) === this.s.last) this.s.bag.reverse();
    }
    return (this.s.last = this.s.bag.pop());
  }

  #closeWrite() {
    for (const p of this.s.players) p.hand = p.cards;
    const wrote = this.s.players.flatMap((p) => p.answers.map((a) => ({ ...a, by: p.id })));
    // Per il voto le risposte si mescolano: non si deve capire di chi sono.
    this.s.entries = (this.s.mode === 'chill' ? shuffle(wrote, this.rng) : wrote)
      .map((a, i) => ({ id: 'r' + i, ...a, valid: this.s.mode === 'race' }));
    if (this.s.mode === 'chill' && wrote.length) this.#go('vote');
    else this.#rank();
  }

  #closeVote() {
    const { contest, votes } = this.s;
    for (const e of this.#ballot()) {
      const v = Object.values(votes).map((x) => x[e.id]);
      e.yes = v.filter((x) => x === true).length;
      e.no = v.filter((x) => x === false).length;
      // Nel voto normale serve la maggioranza per passare, in una contestazione per annullare.
      e.valid = contest ? !(e.no > e.yes && e.no >= RULES.contestMin) : e.yes > e.no;
      e.contested = !!contest;
    }
    this.s.contest = null;
    this.#rank();
  }

  /**
   * Chi passa scarta la carta, gli altri la riprendono. In chill contano i voti e a parità
   * il tempo; a tempo conta solo il tempo.
   */
  #rank() {
    const { entries, players, places, mode } = this.s;
    const faster = (a, b) => a.ms - b.ms || a.nth - b.nth;
    if (mode === 'race') entries.sort(faster);
    else entries.sort((a, b) => b.valid - a.valid || b.yes - a.yes || a.no - b.no || faster(a, b));
    let free = places;
    for (const e of entries) e.win = e.valid && free-- > 0;
    for (const p of players) {
      p.ready = false;
      const mine = entries.filter((e) => e.by === p.id);
      if (!mine.length) continue;
      const gone = mine.filter((e) => e.win).map((e) => e.letter);
      p.cards = p.hand.filter((c) => !gone.includes(c));
      if (this.s.special !== 'swap') continue;
      // Una contestazione può togliere il diritto allo scambio, o darlo a chi passa dopo.
      const allowed = gone.length > 0 && p.cards.length > 0;
      p.offer = allowed ? p.offer ?? draw(RULES.offers, this.rng, p.hand) : null;
      if (!allowed) p.swap = null;
      if (p.swap) p.cards = exchange(p.cards, p.swap);
    }
    this.#go(mode === 'chill' && this.#finished() ? 'end' : 'result');
  }

  // ---- cosa vede ciascuno -----------------------------------------------

  view(id, now) {
    const s = this.s;
    const me = this.player(id);
    const name = (pid) => this.player(pid)?.name ?? '';
    return {
      code: s.code, phase: s.phase, round: s.round, version: VERSION,
      writeMs: s.writeMs, turnMs: s.turnMs, special: s.special, next: s.next,
      topic: ['deal', 'count', 'lobby'].includes(s.phase) ? '' : s.topic,
      left: Math.max(0, s.deadline - now),
      mode: s.mode, adult: s.adult, wanted: s.wanted, places: s.places,
      free: Math.max(0, s.places - this.#answers().length),
      contest: s.contest && { by: name(s.contest.by), author: name(this.#ballot()[0].by), opened: s.contest.by === id },
      players: s.players.map((p) => ({
        id: p.id, name: p.name, host: p.host, on: p.on, cards: p.cards.length,
        done: s.phase === 'write' ? this.#answered(p) : s.phase === 'vote' ? this.#voted(p.id) : p.ready,
      })),
      me: me && {
        id, name: me.name, host: me.host, cards: me.cards, ready: me.ready,
        answers: me.answers, limit: this.#limit(me), refused: me.refused, offer: me.offer, swap: me.swap,
        votes: s.votes[id] ?? {},
      },
      entries: s.phase === 'vote'
        ? this.#ballot().map((e) => ({ id: e.id, text: e.text, mine: e.by === id }))
        : s.entries.map(({ by, ...e }) => ({ ...e, by: name(by), mine: by === id })),
    };
  }
}

const blank = () => ({ ready: false, answers: [], refused: null, offer: null, swap: null });
const exchange = (cards, { out, into }) => [...cards.filter((c) => c !== out), into].sort();
