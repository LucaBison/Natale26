import { RULES, checkWord, clean, writeTime } from './engine.js';
import { GuestSession, HostSession, forgetRoom, savedRoom } from './net.js';
import { qrcode } from '../vendor/qrcode.mjs';

const $ = (id) => document.getElementById(id);
const screens = ['home', 'lobby', 'table', 'play', 'judge'];

let session = null;
let view = null;
let step = ''; // turno + fase: cambia solo quando cambia la scena
let endsAt = 0;
let topicAt = 0; // quando ho visto l'argomento
let tapped = -1; // turno per cui ho già toccato "Ci sono"
let sent = false;
let last = null; // ultima risposta inviata, da rimandare se la rete cade in quel momento
let refusals = 0;
let confirmedAt = 0;
let lock = null;

// ---------------------------------------------------------------- utilità

function h(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children.filter((c) => c != null));
  return el;
}
const list = (names) =>
  names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' e ' + names.at(-1);
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function show(id) {
  if (!$(id).hidden) return;
  for (const s of screens) $(s).hidden = s !== id;
  scrollTo(0, 0);
}

function cards(letters, mark = () => '') {
  const all = [...letters];
  const out = all.map((l) => h('div', { className: `card ${mark(l)}`, textContent: l }));
  while (out.length < RULES.cards) out.push(h('div', { className: 'card gone', ariaHidden: 'true' }));
  return out;
}

const remember = {
  get name() { try { return localStorage.getItem('scartalettere-nome') ?? ''; } catch { return ''; } },
  set name(v) { try { localStorage.setItem('scartalettere-nome', v); } catch { /* privata */ } },
  // Serve a rientrare da soli se la pagina si ricarica.
  get seat() { try { return JSON.parse(sessionStorage.getItem('posto')); } catch { return null; } },
  set seat(v) { try { v ? sessionStorage.setItem('posto', JSON.stringify(v)) : sessionStorage.removeItem('posto'); } catch { /* privata */ } },
};

async function keepAwake() {
  try { lock = await navigator.wakeLock?.request('screen'); } catch { /* non supportato */ }
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && session && lock?.released !== false) keepAwake();
});

// La tastiera copre metà schermo: la scena di scrittura usa solo la parte visibile.
const vv = window.visualViewport;
function fit() {
  document.documentElement.style.setProperty('--vh', `${vv.height}px`);
  document.documentElement.style.setProperty('--top', `${vv.offsetTop}px`);
}
if (vv) { vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit); fit(); }

// ----------------------------------------------------------------- inizio

const FAIL = {
  room: 'Non trovo questa stanza. Controlla il codice, o chiedi a chi l’ha creata se è ancora aperta.',
  taken: 'In questa stanza c’è già qualcuno con questo nome. Scegline un altro.',
  full: `La stanza è piena: ci stanno ${RULES.maxPlayers} giocatori.`,
  name: 'Scrivi il tuo nome.',
  code: 'Il codice della stanza ha quattro cifre.',
  time: `Scegli un tempo da ${RULES.minWrite} a ${RULES.maxWrite} secondi.`,
  closed: 'Chi ha creato la stanza l’ha chiusa.',
  network: 'Non riesco a collegarmi alla stanza. Controlla la connessione e riprova.',
};
const STATUS = {
  server: 'Non riesco ad aprire la stanza, riprovo. Controlla la connessione.',
  lost: 'Connessione persa, riprovo.',
};

function fail(why) {
  $('home-error').textContent = FAIL[why] ?? FAIL.network;
  $('home-error').hidden = false;
}

function status(text) {
  $('status').textContent = text;
  $('status').hidden = !text;
}

function home(why) {
  session = view = null;
  step = '';
  remember.seat = null;
  lock?.release?.().catch(() => {});
  status('');
  busy(false);
  const code = location.hash.slice(1);
  const invited = /^\d{4}$/.test(code);
  $('invite').hidden = $('join-only').hidden = !invited;
  $('both').hidden = invited;
  $('invite').textContent = `Ti hanno invitato nella stanza ${code}.`;
  if (invited) $('code').value = code;
  const saved = savedRoom();
  $('resume').hidden = !saved || invited;
  if (saved) $('resume').textContent = `Riprendi la stanza ${saved.code}`;
  $('name').value ||= remember.name;
  $('home-error').hidden = true;
  if (why) fail(why);
  show('home');
}

function busy(on, label) {
  for (const b of $('enter').querySelectorAll('button')) {
    b.disabled = on;
    b.dataset.label ??= b.textContent;
    if (!on && b.id !== 'resume') b.textContent = b.dataset.label;
  }
  if (on && label) label[0].textContent = label[1];
}

const callbacks = {
  onView: render,
  onStatus: (s) => status(STATUS[s] ?? ''),
  onFail: (why) => { session?.close(); home(why); },
};

function host(name, { writeMs, saved } = {}) {
  session = new HostSession({ name, writeMs, saved, ...callbacks });
  keepAwake();
}
function join(code, name) {
  session = new GuestSession({ code, name, ...callbacks });
  keepAwake();
}

$('enter').addEventListener('submit', (e) => {
  e.preventDefault();
  if (session) return;
  $('home-error').hidden = true;
  const invited = $('both').hidden;
  // Con Invio dalla tastiera il browser sceglie il primo pulsante, anche se nascosto.
  const tappedButton = e.submitter?.offsetParent ? e.submitter : null;
  const go = tappedButton?.dataset.go ?? (invited || $('code').value ? 'join' : 'create');
  const button = tappedButton ?? [...$('enter').querySelectorAll(`[data-go=${go}]`)].find((b) => b.offsetParent);
  const name = clean($('name').value, RULES.maxName);
  const code = $('code').value.trim();
  if (!name) { fail('name'); $('name').focus(); return; }
  remember.name = name;
  if (go === 'join') {
    if (!/^\d{4}$/.test(code)) { fail('code'); $('code').focus(); return; }
    busy(true, [button, 'Entro…']);
    join(code, name);
  } else {
    const writeMs = writeTime($('time').value);
    if (!writeMs) { fail('time'); $('time').focus(); return; }
    busy(true, [button, 'Apro la stanza…']);
    host(name, { writeMs });
  }
});
for (const b of document.querySelectorAll('[data-step-by]')) {
  b.addEventListener('click', () => {
    const next = (Number($('time').value) || RULES.writeMs / 1000) + Number(b.dataset.stepBy);
    $('home-error').hidden = true;
    $('time').value = Math.min(RULES.maxWrite, Math.max(RULES.minWrite, next));
  });
}
$('no-invite').addEventListener('click', () => {
  history.replaceState(null, '', location.pathname + location.search);
  $('code').value = '';
  home();
});
$('resume').addEventListener('click', () => {
  const saved = savedRoom();
  if (!saved) return home();
  busy(true, [$('resume'), 'Riapro la stanza…']);
  host(remember.name, { saved });
});
addEventListener('hashchange', () => { if (!session) home(); });

for (const b of document.querySelectorAll('.leave')) {
  b.addEventListener('click', () => {
    if (session?.isHost && !confirm('Se esci, la stanza si chiude per tutti. Vuoi uscire?')) return;
    session?.leave();
    history.replaceState(null, '', location.pathname + location.search);
    $('code').value = '';
    home();
  });
}

// ------------------------------------------------------------------ scene

function render(v, back = false) {
  const first = !view;
  view = v;
  endsAt = performance.now() + v.left;
  const now = `${v.round}/${v.phase}`;
  const fresh = first || now !== step;
  step = now;
  if (first) remember.seat = { code: v.code, name: v.me.name, host: session.isHost };

  if (back) {
    if (tapped === v.round && !v.me.ready) session.act('ready');
    if (v.phase === 'write' && sent && !v.me.word && last?.round === v.round) session.act('word', last.text, last.ms);
  }
  if (v.phase === 'lobby') lobby(fresh);
  else if (v.phase === 'deal' || v.phase === 'result') {
    if ((v.me.ready || tapped === v.round) && !lastCall()) waiting(); else table(fresh);
  } else if (v.phase === 'count' || v.phase === 'write') write(fresh);
  else if (v.phase === 'contest') judge();
  else table(fresh);
  if (!['deal', 'result'].includes(v.phase)) tapped = -1;
}

function lobby(fresh) {
  const { code, players, me } = view;
  if (fresh) {
    const url = `${location.origin}${location.pathname}#${code}`;
    $('room-code').textContent = code;
    const qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    $('qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
    $('share').onclick = () => share(url);
  }
  const missing = RULES.minPlayers - players.length;
  $('lobby-count').textContent = count(players.length, 'giocatore', 'giocatori');
  $('lobby-time').textContent = `${(view.writeMs ?? RULES.writeMs) / 1000} secondi per ogni risposta.`;
  $('lobby-players').replaceChildren(
    ...players.map((p) => h('li', { textContent: p.name, className: p.id === me.id ? 'me' : '' })),
  );
  $('start').hidden = !me.host;
  $('start').disabled = missing > 0;
  $('lobby-wait').textContent = missing > 0
    ? `Per iniziare ${missing === 1 ? 'manca 1 giocatore' : `mancano ${missing} giocatori`}.`
    : me.host ? '' : `${players.find((p) => p.host).name} sta per dare le carte.`;
  show('lobby');
}

function row(e) {
  const fate = `${e.by} ${e.win ? 'scarta' : 'riprende'} la ${e.letter}.`;
  const why = e.void ? ` Non vale, ${e.no} a ${e.yes}.`
    : e.contested ? ` Contestata ma valida, ${e.yes} a ${e.no}.`
    : e.win ? '' : ' Posti finiti.';
  const li = h('li', { className: e.win ? 'win' : 'lost' },
    h('span', { className: 'w', textContent: e.text }),
    h('span', { className: 'v', textContent: `${(e.ms / 1000).toFixed(1).replace('.', ',')} s` }),
    h('span', { className: 'by', textContent: fate + why }));
  if (view.phase === 'result' && e.win && !e.mine && !e.contested) {
    const b = h('button', { type: 'button', className: 'contest', textContent: 'Contesta' });
    b.setAttribute('aria-label', `Contesta ${e.text}, di ${e.by}`);
    b.addEventListener('click', () => session.act('contest', e.id));
    li.append(b);
  }
  return li;
}

async function share(url) {
  const text = `Giochiamo a Scartalettere. Stanza ${view.code}:`;
  try {
    if (navigator.share) return await navigator.share({ title: 'Scartalettere', text, url });
    await navigator.clipboard.writeText(url);
    $('share').textContent = 'Link copiato';
    setTimeout(() => { $('share').textContent = 'Manda il link'; }, 2_000);
  } catch (e) {
    if (e.name !== 'AbortError') prompt('Copia il link della stanza:', url);
  }
}
$('start').addEventListener('click', () => session.act('start'));

function table(fresh) {
  const { phase, me, entries, players, topic, podium } = view;
  const over = phase === 'end';
  const mine = entries.find((e) => e.mine);
  const full = entries.filter((e) => e.win).length >= podium;
  $('table').classList.toggle('ended', over);

  if (over) {
    const winners = players.filter((p) => !p.cards);
    const won = winners.some((p) => p.id === me.id);
    $('table-title').textContent = won && winners.length === 1
      ? 'Hai vinto!'
      : winners.length === 1 ? `Vince ${winners[0].name}` : `Vincono ${list(winners.map((p) => p.name))}`;
    $('table-sub').textContent = won
      ? `Carte finite in ${count(view.round, 'turno', 'turni')}.`
      : `A te ${me.cards.length === 1 ? 'è rimasta 1 carta' : `sono rimaste ${me.cards.length} carte`}.`;
  } else if (phase === 'deal') {
    $('table-title').textContent = 'Le tue cinque lettere';
    $('table-sub').textContent = 'Quando siete tutti pronti esce l’argomento. Rispondi prima degli altri, iniziando con una di queste.';
  } else if (!mine) {
    $('table-title').textContent = 'Tieni tutte le carte';
    $('table-sub').textContent = full ? `Le prime ${podium} risposte sono arrivate prima della tua.`
      : entries.length ? 'Non hai inviato una risposta in tempo.' : 'Nessuno ha inviato una risposta in tempo.';
  } else if (mine.win) {
    $('table-title').textContent = me.cards.length ? `Hai scartato la ${mine.letter}` : 'Hai finito le carte!';
    $('table-sub').textContent = !me.cards.length ? 'Se nessuno contesta, hai vinto.'
      : me.cards.length === 1 ? 'Ti resta una sola carta.' : `Ti restano ${me.cards.length} carte.`;
  } else {
    $('table-title').textContent = `La ${mine.letter} torna da te`;
    $('table-sub').textContent = mine.void ? `Per gli altri la tua risposta non vale: ${mine.no} a ${mine.yes}.`
      : `Le prime ${podium} risposte sono arrivate prima della tua.`;
  }
  const almost = players.filter((p) => !p.cards && p.id !== me.id).map((p) => p.name);
  if (lastCall() && almost.length && me.cards.length) {
    $('table-sub').textContent += ` Se nessuno contesta, ${almost.length > 1 ? 'vincono' : 'vince'} ${list(almost)}.`;
  }

  if (fresh) {
    $('table-hand').hidden = over && !me.cards.length;
    $('table-hand').replaceChildren(
      ...cards(me.cards, (l) => (mine && !mine.win && l === mine.letter ? 'back' : '')),
    );
    $('table-words').hidden = !entries.length;
    $('table-topic').textContent = topic;
    $('words').replaceChildren(...entries.map(row));
  }
  $('standings').replaceChildren(...[...players].sort((a, b) => a.cards - b.cards).map((p) =>
    h('li', { className: p.on ? '' : 'off' },
      h('span', { textContent: p.name + (p.on ? '' : ' (non collegato)') }),
      h('span', { className: 'pips', role: 'img', ariaLabel: count(p.cards, 'carta', 'carte') },
        ...Array.from({ length: RULES.cards }, (_, i) => h('i', { className: i < p.cards ? '' : 'no' }))))));

  const closing = lastCall();
  const ready = me.ready || tapped === view.round;
  const missing = players.filter((p) => p.on && !p.done && p.id !== me.id).map((p) => p.name);
  const enough = players.filter((p) => p.on).length >= RULES.minPlayers;
  $('ready').hidden = over && !me.host;
  $('ready').textContent = over ? 'Gioca ancora'
    : !closing ? 'Ci sono'
    : !ready ? 'Conferma il risultato' : me.host ? 'Chiudi senza aspettare' : 'Confermato';
  $('ready').disabled = over ? !enough : closing && ready && !me.host;
  $('table-wait').textContent = over
    ? me.host ? (enough ? '' : 'Servono almeno 3 giocatori collegati.') : `Per un’altra partita, aspetta ${players.find((p) => p.host).name}.`
    : closing && ready ? (missing.length ? `Aspettiamo ${list(missing)}.` : '')
    : missing.length === 0 ? 'Gli altri aspettano te.' : '';
  show('table');
  if (fresh) $('table-title').focus({ preventScroll: true });
}

$('ready').addEventListener('click', () => {
  if (view.phase === 'end') return session.act('start');
  if (lastCall()) {
    const again = tapped === view.round; // l'host chiude senza aspettare
    if (again && performance.now() - confirmedAt < 1_500) return; // doppio tocco
    tapped = view.round;
    confirmedAt = performance.now();
    return session.act(again && view.me.host ? 'force' : 'ready');
  }
  tapped = view.round;
  sent = false;
  waiting();
  // Il focus deve partire da questo tocco, o su iPhone la tastiera non si apre.
  $('word').value = '';
  $('word').focus({ preventScroll: true });
  session.act('ready');
});

/** Qualcuno ha finito le carte: prima di chiudere si può ancora contestare. */
function lastCall() {
  return view.phase === 'result' && view.players.some((p) => !p.cards);
}

function waiting() {
  const { players, me } = view;
  const missing = players.filter((p) => p.on && !p.done && p.id !== me.id).map((p) => p.name);
  $('play').dataset.step = 'wait';
  $('topic').textContent = !missing.length ? 'Si parte'
    : missing.length > 3 ? `Mancano ${missing.length} giocatori` : `Aspettiamo ${list(missing)}`;
  $('seconds').textContent = '';
  $('hint').textContent = 'L’argomento esce quando ci siete tutti.';
  $('play-hand').replaceChildren(...cards(me.cards));
  $('force').hidden = !me.host || !missing.length;
  $('fill').style.transform = '';
  show('play');
}
$('force').addEventListener('click', () => {
  $('word').focus({ preventScroll: true });
  session.act('force');
});

function write(fresh) {
  const { phase, topic, me } = view;
  const n = me.refused?.n ?? 0;
  if (!fresh && n > refusals) {
    sent = false;
    $('word').value = '';
    $('word').focus({ preventScroll: true });
  }
  refusals = n;
  $('force').hidden = true;
  if (fresh) {
    $('word').value = '';
    sent = !!me.word;
    $('play-hand').replaceChildren(...cards(me.cards));
    if (phase === 'write') {
      topicAt = performance.now() - Math.max(0, view.writeMs - view.left);
      $('topic').textContent = topic;
      $('topic').classList.toggle('long', topic.length > 34);
      if (!sent) navigator.vibrate?.(60);
    }
    show('play');
    if (!sent) $('word').focus({ preventScroll: true });
  }
  if (me.word) sent = true;
  $('play').dataset.step = phase === 'count' ? 'count' : sent ? 'sent' : 'write';
  if (phase === 'count') $('hint').textContent = '';
  else if (sent) {
    if (me.word) $('word').value = me.word;
    lift(me.letter);
    $('hint').textContent = `Inviata. ${places()}`;
  } else typing();
}

function places() {
  const { places: n, podium } = view;
  if (n === podium) return `Passano le prime ${podium} risposte diverse.`;
  return n === 0 ? 'Posti finiti.' : n === 1 ? 'Resta 1 posto.' : `Restano ${n} posti.`;
}

function lift(letter) {
  for (const c of $('play-hand').children) {
    const match = c.textContent && c.textContent === letter;
    c.classList.toggle('up', !!match);
    c.classList.toggle('dim', !!letter && !match && !c.classList.contains('gone'));
  }
}

function typing() {
  if (!view || view.phase !== 'write' || sent) return;
  const c = checkWord($('word').value, view.me.cards);
  lift(view.me.cards.includes(c.letter) ? c.letter : '');
  $('hint').textContent = c.why === 'letter'
    ? `Non hai la ${c.letter}. Inizia con ${view.me.cards.join(', ').replace(/, ([A-Z])$/, ' o $1')}.`
    : c.why === 'empty' && view.me.refused ? `«${view.me.refused.word}» c’è già. Cambia risposta.`
    : places();
}
$('word').addEventListener('input', () => {
  if (view?.phase !== 'write' || sent) $('word').value = sent ? view.me.word : '';
  typing();
});

function submit() {
  if (view?.phase !== 'write' || sent || performance.now() > endsAt) return;
  const c = checkWord($('word').value, view.me.cards);
  if (!c.ok) return typing();
  sent = true;
  Object.assign(view.me, { word: c.word, letter: c.letter });
  last = { round: view.round, text: c.word, ms: Math.round(performance.now() - topicAt) };
  session.act('word', last.text, last.ms);
  write(false);
}
$('write').addEventListener('submit', (e) => { e.preventDefault(); submit(); });
$('send').addEventListener('pointerdown', (e) => e.preventDefault()); // la tastiera resta aperta

// --------------------------------------------------------- contestazione

function judge() {
  const { contest: c, topic } = view;
  $('word').blur();
  $('judge-who').textContent = c.mine ? `${c.by} contesta la tua risposta`
    : c.opened ? `Contesti la risposta di ${c.author}` : `${c.by} contesta la risposta di ${c.author}`;
  $('judge-text').textContent = c.text;
  $('judge-topic').textContent = `Vale per «${topic}»?`;
  $('judge-votes').hidden = c.mine;
  for (const [id, v] of [['valid', true], ['invalid', false]]) {
    $(id).disabled = c.vote !== null;
    $(id).classList.toggle('chosen', c.vote === v);
  }
  judgeNote();
  show('judge');
}
function judgeNote() {
  const c = view.contest;
  const s = Math.ceil((endsAt - performance.now()) / 1000);
  const text = [
    c.mine ? 'Decidono gli altri.' : c.opened ? 'Il tuo voto è già contato.' : '',
    `Voti: ${c.voted} su ${c.voters}.`,
    s > 0 ? `Restano ${count(s, 'secondo', 'secondi')}.` : '',
  ].filter(Boolean).join(' ');
  if ($('judge-note').textContent !== text) $('judge-note').textContent = text;
}
for (const [id, v] of [['valid', true], ['invalid', false]]) {
  $(id).addEventListener('click', () => {
    if (view?.phase !== 'contest' || view.contest.vote !== null) return;
    view.contest.vote = v;
    judge();
    session.act('judge', v);
  });
}

// --------------------------------------------------------------- orologio

const still = matchMedia('(prefers-reduced-motion: reduce)');
function clock() {
  requestAnimationFrame(clock);
  if (!view) return;
  const left = Math.max(0, endsAt - performance.now());
  const s = String(Math.ceil(left / 1000));
  if (view.phase === 'count') {
    if ($('topic').textContent !== s) $('topic').textContent = s === '0' ? '1' : s;
    $('seconds').textContent = '';
    $('fill').style.transform = 'scaleY(0)';
  } else if (view.phase === 'write') {
    const total = view.writeMs ?? RULES.writeMs;
    const part = 1 - (still.matches ? Math.ceil(left / 1000) * 1000 : left) / total;
    $('fill').style.transform = `scaleY(${Math.min(1, Math.max(0, part))})`;
    $('seconds').textContent = Math.min(total / 1000, +s);
  } else if (view.phase === 'contest') {
    judgeNote();
  }
}
requestAnimationFrame(clock);

// ------------------------------------------------------------ si comincia

const seat = remember.seat;
const saved = savedRoom();
home();
if (seat?.host && saved?.code === seat.code) {
  busy(true, [$('resume'), 'Riapro la stanza…']);
  host(seat.name, { saved });
} else if (seat && !seat.host) {
  busy(true);
  join(seat.code, seat.name);
}
window.addEventListener('pagehide', () => { if (view?.phase === 'end' && session?.isHost) forgetRoom(); });
