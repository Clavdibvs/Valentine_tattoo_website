# Video di apertura

Due file, generati da `npm run build:intro` a partire dai master in
`VIDEO INIZIALI/`:

    intro-desktop.mp4   1920×1080, 60 fps, ~3,2 MB, 4,050s   ← Desktop_video.mp4
    intro-mobile.mp4    1080×1920, 60 fps, ~2,0 MB, 3,500s   ← Mobile_video_disegni.mp4

`npm run build:intro -- --only=mobile` (o `--only=desktop`) rigenera un solo
clip e lascia l'altro, file e voce del manifest, esattamente com'è.

Le durate reali sono scritte dalla build in `intro-manifest.json` e lette da lì:
è la rampa a deciderle, e solo lo script che la applica le conosce al fotogramma.

Entrambi facoltativi: se mancano, il sito apre direttamente sull'hero.
L'intro è un'aggiunta, mai un passaggio obbligato.

## La rampa è cotta dentro il file

I master durano 7 secondi e si esauriscono in 3,5–4,1 tramite una rampa di
velocità. La forma è una sola, con tre numeri: il tasso scende *linearmente nel
tempo* da r₀ a 1× in D secondi — è questo che si legge come rampa e non come
cambio di marcia — e poi il clip scorre a velocità reale. Contando il tempo di
uscita τ dal punto a del clip in cui la rampa comincia:

    v(τ) = a + r₀·τ − (r₀ − 1)·τ² / (2D)        posizione del clip all'istante τ

La rampa copre quindi D·(r₀ + 1)/2 secondi di clip. **Ogni master ha i suoi
numeri**, scritti con le loro ragioni in `scripts/build-intro.mjs`:

| | desktop | mobile |
|---|---|---|
| master | il render originale | rifatto dal disegno di Valentina |
| il clip parte da | 0s | 0,625s (prima è nero) |
| rampa | da **4×** a 1× in 2s → copre 5s di clip | da **1,8×** a 1× in 1,7s → copre 2,38s |
| poi a 1× | fino alla fine del master (2s) | per 1,8s, poi il clip finisce (master 4,8s) |
| durata | 4,050s | 3,500s |

Il desktop è `v = 4τ − ¾τ²`: r₀ = 4 non è scelto a occhio, è il valore per cui
una discesa lineare in 2 secondi copre esattamente i 5 secondi voluti.

### Il master mobile è un altro film

Il primo master mobile restava nero fino a 2,6s e arrivava alla sua immagine
intorno a 5s. Quello nuovo è più rapido e ha un orologio diverso:

| clip | |
|---|---|
| 0 → 0,6s | nero |
| 0,6 → 1,5s | le prime scintille |
| 1,5 → 3,0s | i tratti si disegnano — massima luminosità a 3,0s |
| 3,0 → 5,0s | si assestano: il bagliore cala, il lato tenue si attenua |
| 5,75s → fine | fermo |

Con la prima rampa si sarebbe consumato in meno di un secondo, per poi mostrare
due secondi di fotografia. La sua rampa è più dolce (1,8× anziché 4×) e si
ferma dove il disegno è compiuto: le scintille passano in mezzo secondo, i
tratti impiegano poco più di uno. La coda a velocità reale dura quanto la
dissolvenza della pagina (`INTRO_TIMING.fade`), così il disegno si assesta sotto
la dissolvenza e il clip finisce con lei. Gli ultimi due secondi del master,
fermi, non vengono spediti.

Tre cose in più, tutte fatte dalla build e mai a mano sul file:

- **È capovolto.** Il video anima il disegno così com'è stato consegnato; la
  piastra hero è quel disegno ruotato di 180° (`build-backdrops.mjs`). Il clip
  viene ruotato allo stesso modo, altrimenti il suo ultimo fotogramma sarebbe
  l'hero a testa in giù.
- **È una finestra sul disegno, non il disegno intero.** Il generatore non ha
  stirato il disegno sul 9:16: l'ha scalato sull'altezza (1520×2688 →
  1085,7×1920) e ha tagliato l'eccedenza, quindi il file (1080×1918) ne mostra
  la parte centrale. Viene posato sulla tela come tale finestra. Misurato sul
  risultato: i tratti del clip cadono sulla piastra hero entro **0,5px su
  1080** in tutte e tre le zone, sia all'inizio della dissolvenza sia
  all'ultimo fotogramma. Stirato da bordo a bordo, gli ornamenti sarebbero
  stati fuori di 3px ai lati — cioè dove stanno tutti.
- **Un ornamento che nel disegno non c'è viene cancellato.** Fra 2,0s e 4,0s il
  generatore fa crescere un ornamento in basso a destra (nel file così com'è
  consegnato) e poi lo dissolve. Il rettangolo da (602, 1180) all'angolo in
  basso a destra viene dipinto di nero per tutto il clip, con il bordo interno
  sfumato su 14px. Il tratto vero più vicino finisce alla riga 1177 e non viene
  toccato. Verificato su tutti i 210 fotogrammi: nell'area coperta il pixel più
  luminoso vale 0.

Un master nuovo va riesaminato allo stesso modo prima di toccare i numeri:
quando comincia a muoversi, quando ha finito, e se il suo ultimo fotogramma
cade sulla piastra.

### Perché non è più applicata dal browser

Lo era, con `video.playbackRate` a ogni fotogramma. Era corretta e faceva
comunque scattare il video sul telefono.

I master sono a **24 fps**. Al picco della rampa il browser si trovava a dover
presentare circa 70 fotogrammi al secondo su un display a 60 Hz. Non può: ne
scarta circa uno su sette — e li scarta a intervalli **irregolari**. È
l'irregolarità che l'occhio legge come scatto. Il file non è mai stato il
problema: 3,87 Mbps per 1080×1920 è perfettamente sano.

Ora la rampa vive nei file, ricampionati da `scripts/bake-intro-ramp.swift` su
una griglia a **60 fps costanti**. La pagina riproduce a 1× e non tocca mai
`playbackRate`: ogni fotogramma cade su un refresh.

Misurato sui primi due master, dopo:

| | prima | dopo |
|---|---|---|
| fotogrammi persi (mobile) | 12,4% → 1,8% | **0,0%** |
| fotogrammi persi (desktop) | 12,4% | **0,4%** |
| dev.std della cadenza (mobile) | — | 0,9 ms |
| scarti oltre 25 ms (mobile) | — | 0 |
| peso mobile | 3,4 MB | 1,3 MB |
| peso desktop | 5,6 MB | 3,2 MB |

Il calo di peso non è una compressione più aggressiva: il ricampionamento toglie
la ridondanza del 4K a 24 fps, la traccia audio sparisce (il clip è muto nella
pagina, e su iOS un cambio di tasto trascina il clock audio in una risincronia
che si vede) e il mobile non spedisce più i due secondi vuoti del suo master.

Il **mobile non parte da 0**: il master si apre su aria morta e riprodurla
significherebbe del nero proprio mentre il visitatore si sta chiedendo se il
sito stia caricando. Il taglio avviene in fase di build, quindi quei fotogrammi
non vengono nemmeno scaricati. Il primo master ne aveva 2,6 secondi; quello
attuale 0,6. Il desktop non ha questo problema e parte da 0.

Niente B-frame: farebbero risparmiare poco e costerebbero al decoder un buffer
di riordino e la latenza che ne segue — il compromesso sbagliato per un clip il
cui unico scopo è scorrere senza intoppi su un telefono.

## Il ritaglio

Lo sfondo hero non è l'immagine intera: `build-backdrops.mjs` ritaglia ogni
piastra fra le sue cornici e pubblica le frazioni usate in
`src/content/backdrop-crop.json`. Il video riceve **lo stesso ritaglio**, letto
da lì e mai ricopiato a mano — altrimenti al momento del passaggio l'immagine
scivolerebbe in verticale, proprio quando deve essere invisibile.

Per questo i master vanno consegnati **interi**, non pre-ritagliati.

La scala di uscita è esatta — 1080×1920 e 1920×1080, le misure delle piastre —
perché la pagina stira il video per riempire il riquadro (`object-fit: fill`) e
una larghezza dispari sarebbe uno schiacciamento permanente. La tela di uscita
rappresenta sempre l'artwork intero, da bordo a bordo.

Verificato sull'ultimo fotogramma: **entro 0,5px su mobile** (vedi sopra),
**−2px su desktop** con curva quasi piatta, cioè al più 2px su 900 e comunque
sotto la dissolvenza.

## Tempi

In `src/lib/intro-timing.ts`:

| | |
|---|---|
| `cueBeforeEnd: 2.3` | secondi **prima della fine** in cui header e contenuti cominciano a comparire |
| `fade: 1.8` | dissolvenza, calibrata per **finire** quando finisce il clip |

Cue e dissolvenza sono su normali timer. Prima erano guidati da un ciclo per
fotogramma, perché la rampa ne richiedeva comunque uno; ora che posizione del
clip e tempo reale coincidono, quel ciclo sveglierebbe il thread principale
sessanta volte al secondo durante l'unica animazione che non deve essere
disturbata.

Il cue è misurato **all'indietro dalla fine**, non in avanti dall'inizio. Con un
solo numero contato dall'avvio le due versioni non davano la stessa esperienza,
perché non durano uguale: entrambe scoprivano l'hero dopo un secondo, e su
mobile cadeva giusto all'inizio della dissolvenza, ma la versione desktop dura
0,8s in più e lì il testo restava sopra ad altri tre secondi di video ancora in
corso. Contato dalla fine, lo stesso numero indica lo stesso momento in entrambe.

Misurato:

| | cue | header | hero | dissolvenza | fine |
|---|---|---|---|---|---|
| desktop | 1,75s | 1,91s | 2,21s | 2,26s | 4,08s |
| mobile | 1,20s | ≈1,34s | ≈1,66s | 1,70s | 3,50s |

Per il mobile attuale cue e fine sono misurati sulla pagina (1,20s e 3,50s
dall'evento `playing`); header e hero sono il cue più gli stessi ritardi di
prima. Il cue cade mentre i tratti stanno finendo di disegnarsi, la dissolvenza
comincia a disegno compiuto.

In `next dev` l'intro durava meno di così: React esegue due volte l'effetto che
avvia il clip, la seconda assegnazione della sorgente annulla il primo `play()`
e quell'`AbortError` veniva scambiato per un autoplay rifiutato — hero subito,
overlay dissolto sotto un clip ancora in corso. Ora viene ignorato; in
produzione non è mai successo.

## Comportamento

- Con `prefers-reduced-motion` l'intro non parte **e il video non viene
  nemmeno scaricato** — la sorgente viene assegnata all'idratazione, dopo aver
  letto la preferenza, e il preload è condizionale.
- Se l'autoplay viene rifiutato, il file manca o la decodifica fallisce, gli
  elementi compaiono subito e l'overlay sparisce.
- Un watchdog libera comunque l'hero se la riproduzione si blocca.
- Pulsante "Salta" e tasto Esc, che sbloccano la pagina **subito**.
- Lo scorrimento è bloccato per la durata del clip e rilasciato appena finisce.
  Su una ricarica a metà pagina l'intro viene saltata del tutto: sarebbe fuori
  schermo, e bloccare la pagina per un video che non si vede non avrebbe senso.
