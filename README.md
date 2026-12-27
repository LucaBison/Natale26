# Send it

Gioco di risposte veloci per 2-12 persone, ognuna con il suo telefono.

**Il gioco si è spostato: https://lucabison.github.io/SendIt/** (codice in [LucaBison/SendIt](https://github.com/LucaBison/SendIt)). Da qui i vecchi link ci portano da soli.

## Regole

1. Ognuno riceve cinque lettere. Le mani sono diverse ma hanno tutte lo stesso totale di punti.
2. Esce un argomento. Hai pochi secondi per rispondere con una parola o una frase breve che inizia con una delle tue lettere: quella lettera è la carta che giochi.
3. Chi passa il turno scarta la carta. Gli altri se la riprendono.
4. Vince chi finisce le carte. Se finiscono in più persone nello stesso turno, vincono insieme.

Chi crea la stanza sceglie la modalità, il tempo per rispondere (dieci secondi, da 5 a 60) e gli argomenti: per tutti o 18+.

### Chill

- Si arriva sempre in fondo al tempo. Allo scadere parte da sola la risposta che stavi scrivendo.
- Si vota ogni risposta con ✓ o ✕, senza sapere di chi è. Non puoi votare la tua.
- Passano le tre risposte con più ✓, purché abbiano più ✓ che ✕. A pari voti passa la lettera più difficile, e a pari punti la più veloce.
- Punti delle lettere: 1 per A C I L P S, 2 per D E M R T U, 3 per B F G V, 4 per N O, 8 per Z, 10 per Q. Contano solo come spareggio e per distribuire mani equilibrate. In «Al contrario!» E e O valgono 1.

### A tempo

- Il turno si blocca all'arrivo delle prime risposte, e passano quelle. Quante sono lo sceglie chi crea la stanza, da 1 a 6 (di base 3).
- Chiunque può contestare una risposta passata, una volta sola. Chi contesta parte da ✕, l'autore non vota.
- Per annullarla servono più ✕ che ✓, e almeno due ✕. Se c'era una risposta successiva, passa quella.
- Anche la vittoria si può contestare, finché tutti non confermano il risultato.

### Scommesse

- Il gioco tiene solo i conti in euro, non muove soldi. Chi crea la stanza sceglie se il turno lo passano i più votati (come in chill) o i più veloci (come in «A tempo»).
- Ognuno sceglie con quanto entrare, da 1 a 20 €. Nel palio va un quarto della quota più bassa, uguale per tutti; il resto è per giocare.
- Prima di ogni turno si può puntare su sé stessi. Chi passa prende dal palio quanto ha puntato, chi non passa lascia la puntata nel palio. Se il palio non basta, chi passa se lo divide in proporzione.
- Chi finisce le carte vince tutto il palio. Se finiscono in più persone, se lo dividono.
- Tra un turno e l'altro si possono cambiare tutte le lettere, per il 5% del palio.
- Mentre si scrive si possono comprare tre aiuti, uno per tipo a turno, ognuno per il 15% del palio: **Idea** mostra solo l'inizio delle parole di una possibile risposta, **Tempo** allunga il turno della metà solo per chi lo compra, **Jolly** permette di scrivere qualsiasi parola, anche senza avere la lettera, e gioca la carta più difficile.
- Quello che si paga va nel palio. Una contestazione riuscita rifà i conti del turno e rimborsa le lettere cambiate nel frattempo.

### Se la rete va e viene

Una parola senza conferma resta «Invio in corso…» e si rimanda da sola finché arriva; se il collegamento è caduto, si rifà. Allo scadere si aspettano al massimo 4 secondi le parole ancora in viaggio.

### Cambiare risposta

Finché c'è tempo si può modificare la risposta già inviata e premere «Cambia». Conta il tempo nuovo. Una modifica non confermata non vale: resta la risposta inviata. In «Vale doppio!» si cambia la seconda.

### Round speciali

Ne arriva uno ogni tre turni, annunciato nel turno prima. Chi crea la stanza può cambiare la frequenza: da 0 (nessuno) a 1 (tutti i turni), fino a uno ogni 10. Escono tutti i tipi prima di ripetersi.

- **Vale doppio!** Il tempo cresce della metà e ognuno può dare due risposte, con due lettere diverse. Raddoppiano anche i posti, quindi si possono scartare due carte.
- **Swap!** Chi passa può cambiare una delle carte che gli restano con una di tre lettere nuove.
- **Completa!** Al posto dell'argomento c'è una frase con uno spazio da riempire.
- **Regalo avvelenato!** Chi passa può regalare una sua carta a un altro giocatore. L'ultima carta non si regala.
- **Telepatia!** Le lettere non contano: passa chi ha scritto la stessa risposta di qualcun altro, e sceglie una carta da scartare. Non si vota.
- **Tutto o niente!** Prima dell'argomento si decide se rischiare: chi passa scarta due carte, chi non passa ne pesca una.
- **Al contrario!** Conta la fine: una delle tue lettere deve essere tra le ultime due della parola.
- **Chi l'ha detto?** Prima dei risultati si indovina chi ha scritto le risposte passate. Chi non viene scoperto da nessuno scarta un'altra carta.

### In entrambe

- Il tempo è misurato sul telefono di chi risponde, da quando vede l'argomento. Una rete lenta non fa perdere il posto.
- Due risposte uguali non valgono: se la tua c'è già, il gioco te lo dice subito e puoi scriverne un'altra.
- Almeno una risposta resta sempre fuori: in due ne passa una, in tre ne passano due.
- In due, una contestazione riesce solo se anche l'autore vota ✕, e «Chi l'ha detto?» non esce.
- I voti non hanno limiti di tempo e si possono cambiare finché non hanno votato tutti. Chi ha creato la stanza può chiudere senza aspettare chi manca.

## Come funziona

Sono file statici, senza build e senza un server da gestire. Il telefono di chi crea la stanza tiene lo stato della partita e lo manda agli altri con WebRTC, tramite [PeerJS](https://peerjs.com). Il server pubblico di PeerJS fa incontrare i telefoni.

Se entro sei secondi il collegamento diretto non riesce, come capita in 4G e 5G, chi si unisce passa da un server MQTT pubblico e gratuito (EMQX, poi HiveMQ). Non ha garanzie di servizio e chiunque lo ascolti può leggere i messaggi: ci passano i nomi, le lettere e le risposte della partita.

In ogni caso chi ha creato la stanza deve restare sulla pagina: se la chiude, la partita si ferma. Se la ricarica, riprende da dove era.

| File | Contenuto |
| --- | --- |
| `js/engine.js` | Regole e turni. Tempi e numero di carte sono in `RULES` |
| `js/ideas.js` | Le risposte pronte per l'aiuto «Idea», divise per tipo di domanda |
| `js/topics.js` | Gli argomenti, uno per riga: `TOPICS` per tutti, `TOPICS_18` per adulti. `GAPS` e `GAPS_18` sono le frasi da completare, `TELE` e `TELE_18` gli argomenti di Telepatia |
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
