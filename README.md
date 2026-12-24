# Scartalettere

Gioco di risposte veloci per 3-12 persone, ognuna con il suo telefono.

**Gioca: https://lucabison.github.io/Natale26/**

## Regole

1. Ognuno riceve cinque lettere.
2. Esce un argomento. Hai pochi secondi per rispondere con una parola o una frase breve che inizia con una delle tue lettere: quella lettera è la carta che giochi.
3. Le prime tre risposte diverse scartano la carta e il turno finisce. Le altre se la riprendono.
4. Chiunque può contestare una risposta che è passata. Gli altri votano se vale: se non vale, la carta torna a chi l'ha giocata.
5. Vince chi finisce le carte. Se finiscono in più persone nello stesso turno, vincono insieme.

Casi particolari:

- Il tempo per rispondere è di dieci secondi. Chi crea la stanza può sceglierne da 5 a 60.
- In tre giocatori passano due risposte, altrimenti passerebbero tutte.
- Se la tua risposta c'è già, il gioco te lo dice subito e puoi scriverne un'altra.
- Chi contesta vota «non vale», l'autore non vota. Per annullare una risposta servono la maggioranza e almeno due voti; in parità vale. Ogni risposta si contesta una volta sola.
- Se una risposta viene annullata e ce n'era una quarta, passa quella.
- La vittoria si può contestare finché tutti non confermano il risultato.
- Conta il momento in cui tocchi Invia, misurato sul tuo telefono da quando vedi l'argomento. Una rete lenta non fa perdere il posto.
- Chi non invia in tempo tiene le sue carte.

## Come funziona

Sono file statici, senza build e senza un server da gestire. Il telefono di chi crea la stanza tiene lo stato della partita e lo manda agli altri con WebRTC, tramite [PeerJS](https://peerjs.com). Il server pubblico di PeerJS fa incontrare i telefoni.

Se entro sei secondi il collegamento diretto non riesce, come capita in 4G e 5G, chi si unisce passa da un server MQTT pubblico e gratuito (EMQX, poi HiveMQ). Non ha garanzie di servizio e chiunque lo ascolti può leggere i messaggi: ci passano i nomi, le lettere e le risposte della partita.

In ogni caso chi ha creato la stanza deve restare sulla pagina: se la chiude, la partita si ferma. Se la ricarica, riprende da dove era.

| File | Contenuto |
| --- | --- |
| `js/engine.js` | Regole e turni. Tempi e numero di carte sono in `RULES` |
| `js/topics.js` | Gli argomenti, uno per riga |
| `js/net.js` | Stanze e collegamento tra i telefoni |
| `js/relay.js` | Collegamento di riserva |
| `js/app.js` | Schermate |

## Sviluppo

```sh
npm start   # apre un server locale
npm test    # prova le regole
```

## Licenze di terze parti

PeerJS (MIT), qrcode-generator (MIT), carattere Anybody (SIL OFL 1.1).
