# Asset manifest — Valentine Tattoo

Inventario completo degli asset visivi: cosa è già nel repository, cosa è
procedurale, cosa manca ancora e va fornito dal cliente.

**Principio applicato:** nessuno screenshot di riferimento è stato ritagliato e
usato come asset, e nessuna immagine generata da AI è presentata come materiale
reale di Valentina.

---

## 1. Marchio e ornamenti — ✅ presenti (vettoriali, nel codice)

Tutti gli ornamenti sono componenti SVG generati da parametri, non file raster.
Sono ricolorabili, scalano senza perdita e pesano complessivamente pochi KB.

| Asset | Dove | Formato | Note |
| --- | --- | --- | --- |
| Logo mark | `public/brand/logo-valentine-{96,192,288}.webp` | WebP α | **logo reale fornito**, ritagliato al bounding box (5–24 KB) |
| Wordmark hero | `public/brand/wordmark-valentine-{640,960,1400}.webp` | WebP α | **lettering reale fornito**, ritagliato (67–158 KB) |
| Wordmark header | `SiteHeader` + `BrandLockup` | **testo HTML** | resta selezionabile ed editabile |
| Sigillo principale (hero) | `ornaments/SigilOrnament.tsx` + `sigil-geometry.ts` | SVG generato | lame irregolari, vuoti biomeccanici, membrane |
| Ornamenti d'angolo | `SigilOrnament.tsx` → `CornerSigil` | SVG generato | 4 orientamenti da una sola geometria |
| Badge sigillo | `SigilOrnament.tsx` → `SigilBadge` | SVG inline | usato in strip, form, quote card |
| Stella a 4 punte | `ornaments/SigilStar.tsx` | SVG inline | il marcatore più ripetuto del sito |
| Diamante separatore | `SigilStar.tsx` → `SigilDiamond` | SVG inline | |
| Divisori ornamentali | `ornaments/OrnamentDivider.tsx` | SVG + CSS | riga hairline + stella centrale |
| Arco ornamentale | `OrnamentDivider.tsx` → `OrnamentArc` | SVG inline | sopra i titoli centrati |
| Rail laterali | `ornaments/SideGlyphRail.tsx` | SVG inline | glifi **non semantici**, `aria-hidden` |
| Cornici chrome | `ui/ChromeFrame.tsx` + `globals.css` | CSS `clip-path` | hairline 1px con angoli tagliati |
| Bracket d'angolo | `ChromeFrame.tsx` → `FrameBrackets` | SVG inline | |
| Gradienti/filtri chrome | `ornaments/ChromeDefs.tsx` | `<defs>` SVG | definiti una sola volta per tutto il documento |

### Sostituzioni rispetto agli screenshot

| Nello screenshot | Nell'implementazione | Perché |
| --- | --- | --- |
| Stringa decorativa `666` | rimossa | contenuto casuale privo di significato |
| Testo verticale illeggibile sui rail | glifi ornamentali non semantici + parole del brand | pseudo-lettere non riproducibili né accessibili |
| Metriche `♥ 317  💬 12` sulle card | rimosse | metriche social inventate |
| Strip `3+ / 500+ / 100%` | 3 blocchi qualitativi (CUSTOM / PLACEMENT / TRIGGIANO) | statistiche non verificate |
| Voci nav `WORKS`, `FLASH` | rimosse | sezioni non esistenti |
| Firma manoscritta di Valentina | nome in testo reale (corsivo Bodoni) | una firma disegnata sarebbe un artefatto inventato |
| Card citazione "Non è solo un tatuaggio…" | rimossa | frase non attribuibile né verificata |

---

## 1b. Sfondi ornamentali — ✅ presenti (forniti dal cliente)

Cinque piastre desktop (render) e quattro mobile (disegnate a mano da
Valentina), pensate per proseguire l'una nell'altra. Composte da `PageBackdrop` come **striscia unica** dietro tutto il
documento in `mix-blend-mode: screen`, non una per sezione.

| Asset | Sorgente | Export |
| --- | --- | --- |
| `hero-desktop-{1440,2048,2688}.webp` | `new references/Desktop/1.png` | 57–160 KB |
| `about-desktop-*` | `Desktop/2.png` | 53–158 KB |
| `instagram-desktop-*` | `Desktop/3.png` | 40–132 KB |
| `booking-desktop-*` | `Desktop/4.png` | 32–112 KB |
| `booking-tail-desktop-*` | `Desktop/5.png` | 33–116 KB |
| `hero-mobile-{480,760,1080}.webp` | `NEW MOBILE BACKGROUND PICTURES/IMG_2448 (1).PNG`, ruotata di 180° | 9–29 KB |
| `about-mobile-*` | `…/IMG_2416.PNG` | 10–31 KB |
| `instagram-mobile-*` | `…/IMG_2415.PNG` | 12–38 KB |
| `booking-mobile-*` | `…/IMG_2413.PNG` | 12–38 KB |

**Le piastre sono ritagliate.** Ogni sorgente è una schermata autonoma: porta la
propria cornice, una riga sottile in alto (~0,5%) e un'altra in basso (81–99%
secondo l'immagine), più un piccolo divisore centrato. Corretto per una singola
schermata — ma impilate in una striscia continua quelle righe si ripetono lungo
la pagina come bordi di scatola, ed è ciò che faceva sembrare lo sfondo un
mucchio di immagini invece di un fondale unico.

`scripts/build-backdrops.mjs` **misura** dove cadono le righe in ogni immagine
(variano parecchio) e ritaglia la banda compresa fra loro. Gli ornamenti stanno
ai bordi laterali e corrono per tutta l'altezza, quindi il ritaglio non toglie
nulla di significativo. La cornice esterna della pagina è disegnata una sola
volta in CSS (`.page-frame`).

**Le piastre mobile sono disegnate a mano** (dicembre 2026). Valentina le ha
ridisegnate ricalcando i render che sostituiscono — stesse forme, stessi punti —
e questo le rende un sorgente di tipo diverso. Lo script le tratta a parte:

- **Abbinamento.** I file hanno il nome del rullino, non quello dello slot.
  Quale disegno sostituisce quale piastra è stato stabilito per correlazione con
  le quattro originali (0,84–0,88 con la propria, al più 0,63 con le altre) ed è
  fissato in `MOBILE_PLATES`. I vecchi render restano in `new references/Mobile/`
  e non sono più letti.
- **L'hero è arrivata capovolta.** Combacia con l'originale solo ruotata di 180°
  (0,88 contro −0,06 così com'è), e allora si registra entro un pixel. Lo script
  la raddrizza: il video di apertura termina sulla composizione originale, e una
  piastra orientata al contrario salterebbe proprio nel passaggio che deve
  restare invisibile. Per usarla com'è stata consegnata: `rotate: 0`.
- **Ritaglio fisso.** Non avendo cornici, la misura automatica non aveva nulla
  da trovare; le bande sono quelle con cui erano tagliate le piastre precedenti,
  alla riga. I file mantengono nomi e dimensioni, e il ritaglio dell'intro non
  si sposta.
- **Gradazione.** Un disegno ad aerografo non risponde alla pagina come un
  render: senza correzione resta fumo grigio accanto alle scritte cromate, e il
  colour-dodge del layer molten — tarato su linee sottili — ne brucia le
  sfumature in un nastro bianco piatto. `GRADE` applica livelli, una curva che
  approfondisce i mezzi toni, un'alonatura a due raggi tinta del viola del
  molten e una leggera dominante fredda. Il nero resta nero. Ogni valore è
  commentato nello script.

Per rigenerarle dopo aver sostituito un sorgente:

```bash
npm i --no-save sharp
node scripts/build-backdrops.mjs                # entrambe le serie
node scripts/build-backdrops.mjs --only=mobile  # lascia intatti i file desktop
```

I sorgenti restano fuori dal repository — i PNG desktop (~60 MB in totale) e i
quattro disegni in `NEW MOBILE BACKGROUND PICTURES/` (2,4 MB): sono ignorati in
`.gitignore` e solo i WebP ottimizzati vengono versionati.

---

## 2. Texture di sfondo — ✅ presenti (procedurali)

| Asset | Implementazione | Perché non un file |
| --- | --- | --- |
| Grana | `--grain-url` in `globals.css` — SVG `feTurbulence` come data URI | ~380 byte inline, nessuna richiesta di rete, indipendente dalla risoluzione |
| Marmo / nuvolatura | `.atmosphere::before` — gradienti radiali sovrapposti | nessun download, nessun pattern ripetuto "rumoroso" |
| Vignettatura | `.atmosphere::after` — gradiente radiale | |
| Cornice di pagina | `.page-frame` — bordo 1px con `clip-path` | |

`public/textures/` esiste come cartella prevista dalla struttura di riferimento ma
**non contiene file**: le texture sono procedurali per scelta di performance.

---

## 3. Font — ✅ presenti (self-hosted)

| Font | File | Peso | Uso |
| --- | --- | --- | --- |
| Bodoni Moda (variable, subset latin) | `public/fonts/bodoni-moda.woff2` | 46 KB | titoli, wordmark, citazione |
| Jost (variable, subset latin) | `public/fonts/jost.woff2` | 26 KB | UI, label, testo corrente |

Self-hosted via `next/font/local`: nessuna connessione a Google Fonts a runtime
(rilevante per la privacy UE) e build riproducibili offline.

**Nota sul lettering dell'hero.** Il lettering "spinato" è ora l'immagine reale
fornita dal cliente (`wordmark-valentine-*.webp`). L'elemento resta un `<h1>`
semantico: l'immagine è `aria-hidden` e il nome accessibile è testo normale in
`sr-only`. Bodoni Moda continua a servire tutti gli altri titoli.

---

## 4. Placeholder di sviluppo — ✅ presenti, mai in produzione

| Asset | Percorso | Note |
| --- | --- | --- |
| 6 placeholder feed | `public/dev/demo-01…06.svg` | ~1,4 KB l'uno, vettoriali neutri, **non** foto |

Usati **solo** se `NODE_ENV !== "production"` **e** le credenziali Instagram mancano.
Etichettati a schermo da un banner. `fetchInstagramFeed` non li restituisce mai in
produzione.

---

## 5. Fotografie reali — ✅ ritratto presente

| File | Uso | Proporzioni | Stato |
| --- | --- | --- | --- |
| `public/images/valentina/portrait.webp` | ritratto About | 4:5 verticale | **presente** — 959×1199, 88 KB |
| `public/images/valentina/portrait-mobile.webp` | crop mobile (facoltativo) | 4:5 | non fornito — ricade su `portrait.webp` |

Il ritratto è generato da `scripts/build-portrait.mjs` a partire dalla foto
originale, che resta fuori dal repository come ogni altro sorgente:

```
node scripts/build-portrait.mjs "<percorso/della/foto>"
```

Il percorso è obbligatorio: lo script non indovina il sorgente, per non poter
mai rigenerare il ritratto dalla foto sbagliata quando ne esiste più di una.

Lo script ridimensiona al massimo che il layout possa richiedere (1600 px, mai
un ingrandimento), scrive WebP qualità 88 e non riporta i metadati EXIF —
quindi data, dispositivo ed eventuali coordinate GPS della foto non vengono
pubblicati.

**Comportamento se il file manca:** `src/lib/portrait.ts` verifica l'esistenza
del file al render lato server. Senza file, `PortraitFrame` mostra un
placeholder dichiarato — sigillo neutro + testo *"Ritratto in attesa della foto
ufficiale"* — che mantiene le proporzioni esatte. Nessuna modifica al codice è
richiesta in nessuno dei due casi.

**Il ritratto femminile visibile negli screenshot di riferimento è un'immagine
generata da AI e non è stato usato.** Presentarla come Valentina sarebbe stato
scorretto.

Consigli per una foto sostitutiva: lato lungo ≥ 1600 px, verticale vicino a 4:5,
soggetto nella metà superiore (l'`object-position` è `center 22%`).

---

## 6. Asset opzionali non richiesti dal design attuale

Percorsi previsti dalla struttura di riferimento ma non necessari, perché
l'equivalente è vettoriale nel codice:

- `public/brand/logo-valentine.svg` → `LogoMark`
- `public/brand/wordmark-valentine.svg` → testo HTML
- `public/brand/sigil-main.svg` → `SigilOrnament`
- `public/brand/ornaments/` → `CornerSigil`

Le cartelle esistono vuote: se in futuro si vuole sostituire un ornamento con un
file disegnato a mano, basta importarlo lì e scambiare il componente.

---

## 7. Ottimizzazione

- SVG generati da parametri: nessun path ridondante, coordinate arrotondate a 1 decimale.
- `next/image` per tutte le foto: AVIF/WebP automatici, `sizes` corretti, `fill` con
  proporzioni fisse (nessun CLS), `loading="lazy"` sotto la piega.
- Media Instagram: per video e Reel si usa `thumbnail_url` — non viene mai scaricato
  un video per mostrare un'anteprima.
- Host remoti consentiti limitati ai CDN Meta (`**.cdninstagram.com`, `**.fbcdn.net`)
  in `next.config.ts`; nessun wildcard.
- Nessun WebGL, nessun Three.js: l'estetica chrome è ottenuta con SVG, gradienti CSS
  e animazioni su `transform`/`opacity`.
