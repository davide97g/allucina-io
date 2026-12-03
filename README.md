# allucina.io

Gioco della serie "Videogiochi della mia infanzia" (Giorno 15), genere Slither.io. Sei un modello linguistico: un
serpente di token luminosi che scorre su un chip gigante (piste di rame, die, condensatori, led). Mangi i token sparsi
e cresci; lo scatto ti fa correre ma consuma lunghezza e lascia token dietro la coda. Chi tocca col muso il corpo di un
altro **allucina**: esplode in pixel glitch che diventano token grandi da mangiare. Il bordo dell'arena (anello rosso)
uccide. Classifica live in alto a destra, minimappa in basso a destra. Punteggio = lunghezza massima raggiunta.

- `src/world.ts`: logica pura (testa che punta dove vuoi con sterzata limitata, corpo fatto dei punti lasciati dalla
  testa ogni 0,35 m in un anello, griglia spaziale per collisioni e cibo, IA dei bot: ventaglio di raggi per il
  pericolo, ricerca del boccone migliore, tagli di strada e accerchiamenti). Gira nel browser, sul server e in
  `bun run sim`.
- `src/gfx.ts`: Three.js. La scheda madre è uno shader procedurale (piste, via, chip, led, impulsi di dati, die al
  centro, bordo con strisce di pericolo); segmenti, token, glifi e particelle sono InstancedBufferGeometry (un draw
  call per tipo); bloom + passata glitch a tutto schermo quando allucini.
- `src/main.ts`: partita, camera, HUD, minimappa, comandi. `src/audio.ts`: synthwave e effetti con Web Audio.
- `src/scores.ts`: classifica condivisa della serie (GAME = `allucina-io`, nick veri), punteggio = lunghezza massima.

```sh
bun run dev      # build + http://localhost:5383
bun run check    # typecheck + test della logica
bun run sim      # partita di soli bot senza grafica: bun run sim [secondi] [seed] [bot]
bun run shots    # screenshot headless (menu, partita, pilota automatico, telefono, morte) in shots/
```

Comandi: il mouse guida (la testa va verso il puntatore), click tenuto o Spazio per lo scatto, ← → (A D) per
sterzare da tastiera, M audio, P pausa (solo da solo), O online dal menu. Telefono: barra sotto il campo con joystick a
sinistra e SCATTO a destra.

## Online

Dal menu: **DA SOLO** (tu + 14 bot, tutto nel browser) e **ONLINE** (`server/lobby.ts`, client in `src/net.ts`), stesso
schema di tagliaerba.io: una lobby aperta alla volta, fino a 10 posti; con almeno 3 giocatori veri parte un conto alla
rovescia di 15 s (intanto entrano altri; a 10 si parte in 3 s; sotto 3 si ferma); al via i bot prendono i posti vuoti.

Server autorevole: `World` a 60 Hz, 20 istantanee al secondo (testa, direzione, lunghezza, scatto di ogni serpente) più
gli eventi (nascite, morti, token comparsi e mangiati). I corpi non viaggiano: ogni client li ricostruisce dalla strada
della testa con la stessa funzione del server (`World.advance`). Gli altri sono interpolati 100 ms indietro, il proprio
40 ms (proiettato in avanti se l'istantanea tarda). Chi muore può **RINASCERE** nella stessa stanza; i bot rinascono
da soli. La stanza chiude quando non c'è più nessun giocatore vero o dopo 12 minuti.

```sh
bun run server        # in locale su :8797 (LOBBY_MIN=1 LOBBY_COUNTDOWN=3 per provare da soli)
bun run test:online   # server + 3 client headless: lobby, partita, coerenza tra client, morte e rinascita
bun run server:build  # → lobby/allucina.js, un file solo da far girare con bun
```

Il client va su `ws://localhost:8797/lobby/allucina` quando la pagina è su localhost (`?lobby=PORTA` per cambiarla),
altrimenti su `wss://videogiochi.davideghiotto.it/lobby/allucina`. **Non ancora deployato**: servirà un servizio accanto
a quello di tagliaerba (stessa immagine bun, `lobby/allucina.js`, porta 8797, healthcheck `/lobby/allucina/health`) e
una `location /lobby/allucina` in nginx che punta lì.

## Parametri per test e video

`?play` parte subito · `?bot` il tuo serpente lo guida l'IA (riparte da solo dopo la morte, `&stop` per fermarsi) ·
`?bots=N` numero di bot (0-40) · `?seed=N` partita ripetibile · `?len=N` lunghezza iniziale · `?t=S` salta avanti S
secondi · `?zoom=0.7` camera più vicina · `?skin=N` colore · `?touch` barra comandi del telefono su desktop · `?muto` ·
`?noscore` niente invio in classifica · `?shot` per catture del canvas. Per i test headless: `window.__al` (stato,
`me()`, `snakes()`, `food()`, `fps()`, `want(a)`, `boost(b)`, `drain()`).
