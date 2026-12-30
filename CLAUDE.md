# CLAUDE.md

Istruzioni per Claude Code su questo repository. Leggi anche `docs/PIANO.md`: contiene decisioni, architettura e stato delle fasi.

## Progetto

MacroCaloriesTrack è un diario alimentare personale di Eric, ispirato a FatSecret. È una PWA statica su GitHub Pages; i dati stanno in IndexedDB e in futuro saranno sincronizzati su Dropbox, cifrati lato client. Più persone possono usarla, ciascuna sui propri dispositivi e con il proprio Dropbox (App key personale inserita nell'app): nessun dato condiviso, nessun backend. Interfaccia e documentazione sono in italiano.

## Comandi

- `npm install`: installa le dipendenze di sviluppo (TypeScript e Playwright, versioni esatte).
- `npm run build`: pulisce `dist/`, compila `src/` in `dist/js/`, copia `public/` e scrive versione e precache nel service worker (`scripts/build.mjs`).
- `npm test`: test unitari con `node --test` sui moduli compilati in `dist/js/`. Richiede prima la build.
- `npm run serve`: server statico su http://localhost:8080.
- `npm run e2e`: flusso completo (`flow.e2e.mjs`) e casi isolati (`cases.e2e.mjs [parte del nome]`) in Chromium. Playwright è già in `devDependencies` (versione esatta); il browser si scarica una volta con `npx playwright install chromium`. Gira anche in CI, sulle pull request verso `main` (solo test) e su `main` (test e pubblicazione).

Dopo ogni modifica: `npm run build && npm test`. Dopo modifiche alla UI esegui anche `npm run e2e`.

## Struttura

- `src/model.ts`: tipi, pasti, nutrienti nell'ordine dell'etichetta UE, `clean()`.
- Moduli puri, senza DOM, testati in Node:
  - `src/dates.ts`, `src/format.ts` (compresi minimo e arrotondamento delle quantità: `MIN_QTY`, `roundQty`), `src/nutrition.ts`;
  - `src/search.ts` (parole, singolare e plurale, pertinenza), `src/catalogNames.ts` (nomi di uso comune per la banca dati: solo lo stesso alimento con un altro nome, mai uno simile);
  - `src/goals.ts` (obiettivo valido in un giorno: `profileOn`, `planOn`; per calcolare l'obiettivo di un giorno del diario usa sempre `planOn`, mai `computePlan` sul profilo attuale);
  - `src/guidelines.ts` (quote giornaliere di fibre, zuccheri, saturi e sale, e quanto manca o eccede; fonti in `docs/PIANO.md`);
  - `src/contributors.ts` ("Da dove arriva": alimenti in ordine di contributo a un valore);
  - `src/whatFits.ts` ("Cosa ci sta ancora" in Aggiungi: spazio per il pasto e scelta dallo storico);
  - `src/http.ts` (`fetchWithin`: fetch con tempo massimo, corpo compreso; ogni richiesta a un servizio esterno passa da qui);
  - `src/crypto.ts`, `src/merge.ts`, `src/backup.ts`, `src/backupReminder.ts` (quando mostrare il promemoria mensile; date in `kv`: `backup-state`, solo sul dispositivo);
  - `src/catalog.ts` (banca dati svizzera), `src/off.ts` (Open Food Facts: URL, validazione, limiti; Search-a-licious come riserva della ricerca per nome);
  - `src/dropbox.ts` (Dropbox: PKCE, URL, validazione delle risposte, classificazione degli errori);
  - `src/sync.ts` (motore di sincronizzazione con adattatori: meta, cifratura dei file, merge, conflitti; i file remoti sconosciuti sono ignorati, quindi un tipo di record nuovo va in un file nuovo, mentre un campo nuovo in un record esistente viene scartato dalle versioni precedenti e può andare perso);
  - `src/label.ts` (lettura della tabella nutrizionale da testo: voci multilingua, valori per 100 g, letture alternative scelte con le kcal, dubbi);
  - `src/stats.ts` (totali per giorno, settimane, tendenza del peso, scala degli assi; le medie in Andamento escludono sempre la giornata in corso);
  - `src/recipe.ts` (ricette e routine: peso, totali, valori per 100 g, porzione, valori correnti degli alimenti con copia di riserva, routine da un pasto del diario);
  - `src/dishAi.ts` (stima del pasto da foto o da descrizione, `DishInput`: prompt, richiesta Gemini, schema, validazione della risposta, abbinamento con la banca dati, errori, ordine dei tentativi `dishPlan` con il servizio scelto come primo, valori corretti a mano `editedValues`);
  - `src/mealHistory.ts` (storico dello stesso pasto per i suggerimenti in Aggiungi: alimenti frequenti e pasti interi);
  - `src/openrouter.ts` (OpenRouter come riserva o alternativa: richiesta Chat Completions, risposta, errori, modelli proposti).
- `src/sources.ts`: caricamento della banca dati e chiamate a Open Food Facts con cache in IndexedDB; se `cgi/search.pl` non risponde, ricerca su Search-a-licious (risultati `partial`, valori dalla scheda prodotto alla scelta).
- `src/dropboxClient.ts`: login con codice, token in IndexedDB (`kv`: `dropbox`, `dropbox-pending`), rinnovo, RPC, upload condizionato, download.
- `src/gemini.ts`: chiave e modello Gemini in IndexedDB (`kv`: `gemini`), preparazione della foto (ridotta, senza EXIF), chiamata con nuovo tentativo senza schema.
- `src/openrouterClient.ts`: chiave e modello OpenRouter in IndexedDB (`kv`: `openrouter`), chiamata. `src/aiHttp.ts`: POST comune con tempo massimo (50 s) e messaggi di errore di rete.
- `src/dishService.ts`: `analyzeDish` (foto o descrizione), prova i tentativi di `dishPlan` finché uno risponde: con Gemini per primo Gemini scelto, Flash-Lite, OpenRouter; con OpenRouter per primo OpenRouter, poi i due Gemini. Servizio da provare per primo in IndexedDB (`kv`: `ai-prefs`, solo sul dispositivo).
- `src/syncService.ts`: adattatori IndexedDB e Dropbox per `sync.ts`, chiave (`kv`: `sync-key`) e stato (`sync-state`), sincronizzazione automatica. Le scritture della sync usano `putBatch(..., silent)` per non rilanciarla.
- `src/db.ts`: IndexedDB nativo (versione 4: store `foods`, `entries`, `weights`, `recipes`, `routines`, `goals`, `kv`, `cache`). `src/repo.ts`: operazioni di dominio; ogni salvataggio di dati inseriti dall'utente passa da `assertValid` prima della scrittura, altrimenti un dato non rileggibile blocca backup e sync.
- `src/dayWatch.ts`: avvisa quando cambia il giorno con l'app aperta.
- `src/ui.ts`: helper `h()` e `svg()` (sempre `createElement`/`createElementNS`), icone, toast, fogli modali (`<dialog>`), controlli; ogni eliminazione di dati dell'utente chiede conferma con `confirmDelete`. `src/components.ts`: elementi condivisi.
- `src/router.ts`: routing su hash. `src/nav.ts`: `refresh()` della vista corrente.
- `src/views/*`: diario (settimana, peso, copia), andamento (`trends.ts`, grafici SVG), aggiunta, elenco alimenti, editor alimento, profilo, impostazioni (con `dropboxSettings.ts`, `aiSettings.ts` per il servizio da provare per primo, `geminiSettings.ts` e `openrouterSettings.ts`), esportazione del backup e promemoria nel diario (`backupExport.ts`), valori con quota e foglio "Da dove arriva" (`nutrientDetail.ts`), foglio quantità, fogli di peso e copia (`sheets.ts`), stima del pasto da foto o descrizione con foglio di revisione condiviso (`dish.ts`), ricette (`recipes.ts`), routine con foglio di conferma e "Salva come routine" (`routines.ts`), parti comuni di ricette e routine: scelta dell'alimento e righe con quantità (`refs.ts`).
- `public/`: `index.html` (con la CSP), `sw.js`, `css/app.css`, font, icone, manifest, `data/alimenti-ch.json` (generato da `scripts/import-ch.mjs`, non modificarlo a mano).
- `tests/*.test.mjs`: test unitari. `tests/e2e/flow.e2e.mjs`: flusso end-to-end di un utente; `tests/e2e/cases.e2e.mjs`: casi isolati (difetti corretti, sync, database), indipendenti e in parallelo; Open Food Facts (compreso Search-a-licious), Dropbox, Gemini e OpenRouter sono sempre simulati con `route`, mai chiamati davvero.

## Regole non negoziabili

1. **Nessuna dipendenza a runtime.** Una libreria esterna (Tesseract.js per l'OCR) va proposta a Eric prima di aggiungerla, motivata, servita da `public/` con versione fissata, mai da CDN.
2. **CSP**: resta rigida. Un dominio esterno va solo in `connect-src`, e solo quando serve. Niente `'unsafe-inline'` o `'unsafe-eval'`. Se il WASM richiede `'wasm-unsafe-eval'`, chiedi prima.
3. **Mai `innerHTML`, `outerHTML`, `insertAdjacentHTML` o `document.write`.** Solo `h()` e `textContent`. Gli stili dinamici passano dalla prop `style` di `h()` (CSSOM); l'attributo `style` è bloccato dalla CSP.
4. **Date locali** con `todayISO()` e `toISODate()`; mai `toISOString()` per le date del diario.
5. **Le voci di diario copiano i valori dell'alimento**: non legarle a valori correnti dell'alimento.
6. **Ogni record sincronizzabile** ha `id`, `updatedAt` e `deleted` (tombstone): niente cancellazioni fisiche dei dati utente, tranne "Cancella tutti i dati".
7. **Validazione rigorosa di ogni dato esterno** (file importati, Dropbox, Open Food Facts, OCR, risposte di Gemini e OpenRouter), sul modello di `src/backup.ts`.
8. **Segreti**: l'App key di Dropbox e le chiavi Gemini e OpenRouter le inserisce l'utente e stanno solo in IndexedDB del suo dispositivo (mai nel codice, nel backup o su Dropbox); l'App secret mai, né nel codice né nell'app. La chiave Gemini va solo nell'header `x-goog-api-key`, quella OpenRouter solo in `Authorization: Bearer`; mai nell'URL. Token e chiavi solo in IndexedDB; la chiave AES come `CryptoKey` non estraibile.
9. **Test** per ogni modulo puro nuovo; aggiorna l'e2e per ogni flusso nuovo.
10. **Classi CSS**: controlla collisioni prima di introdurne di nuove. `.seg` è già il controllo segmentato. Un errore di questo tipo ha già causato un bug: la barra del giorno usa `.day-seg` e `.tone-*`.

## Design

- Palette in `public/css/app.css` (`:root`, con tema scuro sotto `prefers-color-scheme`).
- Macro con colori fissi: proteine `--protein` (rosso bresaola), carboidrati `--carbs` (grano duro), grassi `--fat` (olio).
- Titoli in Lora, numeri nel font di sistema con cifre tabulari.
- Niente card con ombra: liste su superfici piatte separate da righe.
- Input a 16 px o più, perché sotto iOS ingrandisce la pagina al focus.
- Bersagli toccabili di almeno 44 px.
- Testi dell'interfaccia: italiano, frasi brevi in sentence case. Gli errori dicono cosa correggere.

## Come lavorare con Eric

- Rispondi in italiano, in modo diretto e denso, senza preamboli.
- Distingui ciò che hai verificato (test eseguiti, documentazione letta) da ciò che deduci o non sai. Non inventare valori nutrizionali, limiti di API o versioni: verificali o dichiara che non li hai verificati.
- Se una sua premessa è sbagliata o c'è una strada migliore, dillo prima di procedere.
- Prima di cambiare architettura, stack o modello dati, chiedi. Per il resto procedi e riporta cosa hai fatto e verificato.
- Se scopri un errore in un lavoro precedente, dichiaralo esplicitamente e correggilo.
- Aggiorna le caselle di stato in `docs/PIANO.md` quando chiudi un punto.
