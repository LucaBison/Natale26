# Scartalettere

Gioco di parole multigiocatore per il telefono, da 3 a 12 persone.

**Gioca: https://lucabison.github.io/Natale26/**

## Regole

1. Ognuno riceve cinque lettere.
2. Esce un argomento. Hai pochi secondi per scrivere una parola che c'entra e che inizia con una delle tue lettere: quella lettera è la carta che giochi.
3. Si votano le parole migliori, senza sapere di chi sono. Non puoi votare la tua.
4. Le tre parole più votate scartano la carta. Le altre se la riprendono.
5. Vince chi finisce le carte. Se finiscono in più persone nello stesso turno, vincono insieme.

Casi particolari:

- Il tempo per scrivere è di dieci secondi. Chi crea la stanza può sceglierne da 5 a 60.
- In tre giocatori passano due parole, altrimenti passerebbero tutte.
- A parità di voti passa chi ha scritto prima. Una parola senza voti non passa mai.
- Se due persone scrivono la stessa parola, la condividono: passano o tornano insieme.
- Chi non scrive in tempo tiene le sue carte.

## Come funziona

Sono file statici, senza build e senza un server da gestire. Il telefono di chi crea la stanza tiene lo stato della partita e lo manda agli altri con WebRTC, tramite [PeerJS](https://peerjs.com). Il server pubblico di PeerJS fa incontrare i telefoni e, se la rete blocca il collegamento diretto, fa da ponte.

Chi ha creato la stanza deve quindi restare sulla pagina: se la chiude, la partita si ferma. Se la ricarica, riprende da dove era.

| File | Contenuto |
| --- | --- |
| `js/engine.js` | Regole, turni, voti. Tempi e numero di carte sono in `RULES` |
| `js/topics.js` | Gli argomenti, uno per riga |
| `js/net.js` | Stanze e collegamento tra i telefoni |
| `js/app.js` | Schermate |

## Sviluppo

```sh
npm start   # apre un server locale
npm test    # prova le regole
```

## Licenze di terze parti

PeerJS (MIT), qrcode-generator (MIT), carattere Anybody (SIL OFL 1.1).
