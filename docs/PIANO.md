# MacroCaloriesTrack: piano di implementazione

Ultimo aggiornamento: 30 dicembre 2026.

## Obiettivo

Diario alimentare personale sul modello di FatSecret: registrazione per pasto (colazione, pranzo, cena, spuntino), obiettivo calorico e di macronutrienti da peso e obiettivo personali, database alimenti, lettura dei valori da foto dell'etichetta, storico, export e import. Ospitato su GitHub Pages, dati sincronizzati su Dropbox. Priorità assoluta: protezione dei dati personali.

## Decisioni prese

| Tema | Decisione | Motivo |
|---|---|---|
| Utenti | Più utenti, ciascuno sui propri dispositivi e con il proprio Dropbox; ognuno crea la propria app Dropbox e ne inserisce l'App key nell'app | Nessun backend e nessuna dipendenza da un'app Dropbox condivisa: niente limite di 500 utenti né revisione Dropbox oltre i 50. Prezzo: configurazione più tecnica per l'utente. Decisa il 12 novembre 2026 (prima: solo Eric). |
| Foto | Etichetta (testo con Testo live) e, dal 25 novembre 2026, foto del piatto stimata da Gemini con la chiave dell'utente | La stima da foto ha errori ampi su porzioni e condimenti: niente salvataggio automatico, sempre un foglio di revisione; i valori per 100 g vengono dalla banca dati quando c'è un alimento corrispondente. |
| Motore foto | OCR locale (Tesseract.js), con correzione manuale sempre possibile | Gratuito e privato: l'immagine non lascia il dispositivo. |
| Stack | TypeScript strict, nessuna dipendenza a runtime, IndexedDB nativo, DOM nativo | Superficie d'attacco minima. TypeScript è solo strumento di sviluppo. Sostituisce Vite, Preact e Dexie del piano iniziale. |
| Fonte dei dati | IndexedDB sul dispositivo; Dropbox come replica cifrata | L'app funziona offline; Dropbox non vede mai dati in chiaro. |
| Storico | Ogni voce di diario copia i valori dell'alimento | Modificare o eliminare un alimento non altera i giorni passati. |
| Obiettivo dei giorni passati | Calcolato col peso e, dal 22 dicembre 2026, con le impostazioni valide in quel giorno | Lo storico non cambia quando il peso scende o quando cambi obiettivo. |
| Alimenti generici | Banca dati svizzera dei valori nutritivi (USAV), versione italiana | Uso esplicitamente consentito anche in app di diario alimentare, con indicazione della fonte; nomi già in italiano; tutti gli 8 valori dell'etichetta UE. CREA scartato per licenza non chiara. |
| Alimenti esterni | Copiati tra gli alimenti personali al primo uso (`source`, `sourceId`) | Lo storico e le modifiche non dipendono dalla fonte; nessun doppione. |
| Origine web | Organizzazione GitHub dedicata `EricFormentinOrg`: app su https://ericformentinorg.github.io/MacroCaloriesTrack/, nessun altro sito nell'organizzazione | `formentineric.github.io` è condivisa con altri due siti Pages, uno con script da CDN: stessa origine = accesso a IndexedDB, chiave e token. Decisa il 12 novembre 2026, prima della Fase 3. |

## Architettura

- **Hosting**: GitHub Pages, deploy da GitHub Actions (build, test unitari, e2e in Chromium headless shell, pubblicazione di `dist/`). Dal 23 dicembre 2026 gli stessi test partono anche sulle pull request verso `main`, senza pubblicare. Action fissate agli SHA dei commit, permessi dichiarati per job. Routing su hash (`#/diario/2026-11-11`), nessuna riscrittura lato server.
- **App**: PWA installabile su iPhone dalla schermata Home, service worker con tutti i file in cache, funzionamento completo offline.
- **Sicurezza nel browser**:
  - CSP rigida via meta tag (GitHub Pages non permette header personalizzati): solo risorse dello stesso sito. Ogni dominio esterno futuro va aggiunto solo a `connect-src`.
  - Nessun `innerHTML`: il DOM si costruisce solo con `createElement` e `textContent`, quindi un nome alimento o un file importato non possono iniettare markup.
  - Nessuno script di terze parti; referrer disattivato.
- **Cifratura** (modulo già pronto e testato: `src/crypto.ts`):
  - Chiave derivata dalla passphrase con PBKDF2-SHA256 a 600.000 iterazioni, il valore OWASP per questo algoritmo.
  - Cifratura AES-GCM 256 con IV nuovo a ogni scrittura.
  - Il percorso del file entra come dato autenticato, quindi un file spostato o scambiato con un altro non si decifra.
  - Un valore di controllo verifica la passphrase senza toccare i dati.
  - La chiave è salvata in IndexedDB come non estraibile.
- **Sincronizzazione** (Fase 3): OAuth PKCE con refresh token, permesso limitato alla cartella dell'app. File remoti:
  - `meta.json`: salt, parametri della derivazione e valore di controllo, in chiaro.
  - `profile.enc`, `foods.enc`, `weights.enc`;
  - `recipes.enc`, `routines.enc` (dal 29 novembre 2026) e `goals.enc` (obiettivi passati, dal 22 dicembre 2026); le versioni precedenti ignorano i file che non conoscono.
  - `diary/AAAA-MM.enc`: un file per mese.

  Il merge per record (`src/merge.ts`, già pronto) usa `id`, `updatedAt` e i tombstone per le cancellazioni. Ogni upload è condizionato alla revisione del file remoto; se fallisce, l'app scarica, unisce e riprova.

## Modello dati (`src/model.ts`)

- **Food**: nome, marca, barcode facoltativo, unità (g o ml), valori per 100 g/ml, porzioni.
- **Entry**: data locale, pasto, riferimento all'alimento, quantità in g o ml, copia dei valori per 100, porzione usata.
- **Weight**: una pesata al giorno, con id uguale alla data.
- **Recipe**: nome, ingredienti (riferimento all'alimento, quantità in g o ml, copia di nome e valori come riserva), peso finale facoltativo, porzioni, preparazione, preferita.
- **Routine**: nome e voci (alimenti o ricette, con quantità ed eventuale porzione; stessa copia di riserva).
- **Profile**:
  - sesso, data di nascita, altezza, livello di attività;
  - obiettivo (perdere, mantenere, aumentare), ritmo in kg a settimana, peso obiettivo;
  - proteine in g/kg (predefinito 1,8) e grassi in % delle calorie (predefinito 25);
  - obiettivi impostati a mano, in alternativa al calcolo.
- **PastGoal**: obiettivo sostituito da un altro, con la data del cambio (id uguale alla data): attività, obiettivo, ritmo, proteine per kg, % di grassi, obiettivi a mano. Vale per i giorni prima di quella data.
- Nutrienti nell'ordine dell'etichetta UE (Reg. 1169/2011): energia, grassi, di cui saturi, carboidrati, di cui zuccheri, fibre, proteine, sale.

## Fasi

### Fase 0: prove tecniche (parziale)
- [x] Ciclo cifra, decifra e verifica passphrase (test in Node).
- [x] Login Dropbox da PWA installata su iPhone, con il codice da copiare (nessun ritorno da redirect, che su iOS rischiava di aprirsi in Safari invece che nella PWA). "Prova la connessione" riuscita il 12 novembre 2026, riferito da Eric.
- [x] Tesseract.js su etichette di prova (12 novembre 2026, cartella locale `TestFoto/`, esclusa da git): 7 immagini, 6 miniature web a 474 px e una foto di lattina con tabella ruotata in greco e inglese. Con tesseract.js 7.0.0 (core 7.0.0, modelli `best_int` ita+eng) e il parser dell'app: immagini originali 3/43 valori esatti; con pre-elaborazione in canvas (lato lungo 2000 px, grigi, contrasto) e segmentazione a blocco unico (PSM 6) 12/43 esatti e 6 sbagliati, alcuni senza segnalazione (virgole perse: 0,8 → 8, 3,2 → 32); lattina 0/7 in ogni variante. Qualità insufficiente per ora: resta il testo copiato con Testo live. Da provare: Testo live sulle stesse immagini e su foto vere ad alta risoluzione.

### Fase 1: diario (completata)
- [x] Profilo e calcolo degli obiettivi (Mifflin-St Jeor, fattori di attività da 1,2 a 1,9, circa 7700 kcal per kg), con obiettivi manuali.
- [x] Giornata con quattro pasti, budget per pasto, macro, valori extra, navigazione tra i giorni con selettore della data.
- [x] Alimenti personali:
  - valori nell'ordine dell'etichetta, energia inseribile in kJ;
  - porzioni;
  - controlli di plausibilità: kcal contro macro, saturi non oltre i grassi, zuccheri non oltre i carboidrati, somma entro 100 g.
- [x] Aggiunta rapida: ricerca senza accenti, alimenti recenti, ultima quantità proposta, creazione di un alimento dalla ricerca.
- [x] Modifica ed eliminazione delle voci, con "Annulla".

### Fase 2: database alimenti (completata)
- [x] Verificare la licenza di ridistribuzione delle tabelle CREA (composizione degli alimenti). Esito dell'11 novembre 2026: nessuna licenza formale; il sito vieta la riproduzione "senza una chiara indicazione della fonte originale" e non offre download (832 schede da estrarre una per una). Non chiaramente compatibile. Alternative valutate: Banca dati svizzera dei valori nutritivi, Ciqual, USDA FoodData Central, BDA. Scelta: banca dati svizzera.
- [x] Dataset generico come JSON statico in precache, con ricerca locale:
  - `public/data/alimenti-ch.json`: 1.216 alimenti, versione 7.1 del 1° luglio 2026, 126 KB (32 KB gzip);
  - generato da `scripts/import-ch.mjs` dal file Excel ufficiale; "tr." e "<x" valgono 0, "nd" resta vuoto;
  - validato all'avvio (`src/catalog.ts`), ricerca senza accenti su nome, sinonimi e categoria.
- [x] Open Food Facts (`src/off.ts`, `src/sources.ts`):
  - ricerca testuale con `/cgi/search.pl` su richiesta esplicita (pulsante), dal 27/11/2026 con Search-a-licious come riserva; ricerca per codice a barre con `/api/v2/product`;
  - risposte validate campo per campo, testo ripulito da caratteri di controllo e invisibili;
  - limiti lato client sotto quelli documentati (12 letture e 8 ricerche al minuto), timeout di 12 secondi;
  - cache in IndexedDB (store `cache`, database versione 2): ricerche 7 giorni, prodotti 30, al massimo 300 voci; senza rete usa la copia scaduta; non entra nel backup; "Cancella tutti i dati" la svuota;
  - prodotti incompleti o incoerenti aprono l'editor con un avviso prima del primo uso;
  - solo `https://world.openfoodfacts.org` aggiunto a `connect-src`.
- [x] Preferiti (`favorite` sull'alimento, sincronizzato come gli altri campi): stella negli elenchi, sezione "Preferiti" in Aggiungi e in Alimenti.
- [x] Copia come alimento personale al primo uso (aggiunta al diario o preferito), con provenienza mostrata nell'editor. Le modifiche successive non toccano la fonte.

### Fase 3: sincronizzazione Dropbox (completata)
- [x] App key inserita dall'utente in Impostazioni e salvata in IndexedDB (non è un segreto). Accesso OAuth PKCE con codice da copiare: nessun redirect URI da configurare e nessun problema di ritorno nella PWA su iOS. Token in IndexedDB, rinnovo automatico, disconnessione con revoca. Il challenge resta lo stesso se l'app si ricarica durante il login. "Prova la connessione" scrive, rilegge e cancella un file. Moduli: `src/dropbox.ts` (puro, testato), `src/dropboxClient.ts`, `src/views/dropboxSettings.ts`. Login provato su iPhone il 12 novembre 2026.
- [x] Prima configurazione: passphrase (almeno 12 caratteri, ripetuta) e `meta.json` con salt e valore di controllo, creato in modo esclusivo (se un altro dispositivo lo crea nello stesso momento, si passa alla verifica). Sugli altri dispositivi la passphrase è verificata col valore di controllo prima di toccare i dati. La chiave è una `CryptoKey` non estraibile in IndexedDB; se il browser non la sa salvare resta in memoria e alla riapertura serve di nuovo la passphrase.
- [x] Motore puro `src/sync.ts`, testato in Node con due dispositivi e un Dropbox in memoria:
  - per ogni file: download se la revisione remota è cambiata, decifratura, validazione con le regole del backup (record, mese giusto, niente duplicati), merge per record in locale;
  - upload se l'impronta (SHA-256 del JSON canonico) differisce da quella remota nota, condizionato alla revisione (`strict_conflict`); su conflitto rilegge, unisce e riprova (fino a 4 volte);
  - nessuna coda esplicita: le modifiche fatte offline risultano diverse dall'ultima impronta e partono al giro successivo.
- [x] `src/syncService.ts`: sincronizzazione 3 secondi dopo ogni modifica, all'apertura, al ritorno online e quando l'app torna in primo piano. Stato in Impostazioni (ultima sincronizzazione, errore), "Sincronizza ora", avviso quando arrivano modifiche. Il ridisegno automatico tocca solo Diario e Alimenti, per non cancellare ciò che si sta scrivendo.
- [x] e2e con due dispositivi su un Dropbox simulato condiviso: passphrase diverse rifiutate, dati cifrati (nessun nome in chiaro sui file), invio automatico, ricezione, scollegamento che revoca il token e dimentica la chiave.
- [x] Domini aggiunti a `connect-src`: `https://api.dropboxapi.com`, `https://content.dropboxapi.com` (CORS verificato: entrambi accettano l'origine dell'app ed espongono `Dropbox-API-Result`).

### Fase 4: etichetta e foto del piatto (parziale)
- [x] Senza librerie: "Leggi dall'etichetta" nell'editor accetta il testo copiato con Testo live di iOS (o Google Lens) e compila i campi.
- [ ] Foto o file, ritaglio manuale, pre-elaborazione (scala di grigi, contrasto, ingrandimento).
- [ ] Tesseract.js self-hosted: worker, core WASM e modelli di lingua serviti da `public/`, caricati solo al primo uso. Lingue iniziali: italiano, inglese, tedesco, francese. In attesa dell'approvazione di Eric. Dati verificati il 12 novembre 2026: tesseract.js 7.0.0 e tesseract.js-core 6.1.2 (Apache-2.0); core SIMD-LSTM 2,87 MB di WASM; modelli LSTM `4.0.0_best_int` compressi: ita 1,66 MB, eng 2,95 MB, deu 1,33 MB, fra 0,71 MB (pacchetti `@tesseract.js-data/*` 1.0.0, MIT).
- [x] Parser `src/label.ts` (puro, testato). Dal 12 novembre 2026 considera anche le letture alternative tipiche degli errori (virgola persa, "g" letta come 9, zero iniziale, "keal", unità prima del numero, punto delle migliaia, sodio al posto del sale, colonna per 100 g seconda dopo la porzione) e sceglie la combinazione coerente con le kcal dichiarate; se nessuna lo è, lascia le letture letterali e l'editor mostra l'incoerenza. Sugli stessi testi OCR della prova: da 12 a 20 valori esatti su 43, errori da 6 a 3 (1 non segnalato). Dettagli iniziali: voci in italiano, inglese, tedesco e francese; primo valore della riga (colonna per 100 g/ml); unità ml riconosciuta; kJ convertiti; mg in g; "< x" inserito 0 o come la voce "di cui"; correzioni O→0 e l→1 tipiche dell'OCR; testo copiato per colonne abbinato per posizione. Ogni valore incerto è segnalato.
- [x] Controlli di plausibilità dell'editor applicati ai valori letti.
- [x] Risultato precompilato nell'editor alimento, con i campi dubbi evidenziati e spiegati; correggere un campo toglie l'evidenza. Manca la foto accanto (arriva con l'OCR).
- [ ] CSP: verificato in Chromium il 12 novembre 2026 che un worker caricato da un file dello stesso sito compila WebAssembly anche con la CSP attuale (la CSP in meta non si applica al worker; GitHub Pages non invia header CSP), mentre nel thread principale è bloccato e i worker `blob:` sono vietati da `worker-src 'self'`. Con `workerBlobURL: false` non servirebbe `'wasm-unsafe-eval'`. Da verificare su Safari iOS.

- [x] Foto del piatto con Gemini (25 novembre 2026), decisa con Eric: chiave Gemini dell'utente in Impostazioni (IndexedDB, mai nel backup né su Dropbox), modello predefinito `gemini-3.8-flash`.
  - Verificato: `generateContent` accetta chiamate dal browser dall'origine dell'app con `x-goog-api-key` (preflight CORS 200); l'endpoint `interactions` richiede l'header `Api-Revision`, che il preflight rifiuta (403). Chiave sempre nell'header, mai nell'URL. `connect-src` include `https://generativelanguage.googleapis.com`.
  - Foto ridotta a 1280 px e ricodificata in JPEG sul dispositivo: niente EXIF, quindi niente posizione GPS. Non viene conservata.
  - Risposta JSON con `responseJsonSchema`; se lo schema è rifiutato si riprova senza. Validazione rigorosa in `src/dishAi.ts` (puro, testato): voci non valide scartate e contate, testi ripuliti, valori entro limiti, controlli di coerenza.
  - Foglio di revisione: quantità modificabili, voci eliminabili, valori della banca dati svizzera quando l'alimento generico indicato dal modello corrisponde (scelta modificabile), totale; "Aggiungi" in un'unica transazione, con annulla. Le voci hanno `estimate: 'photo'` (validato nel backup e nella sync) e nel diario riportano "stima da foto".
  - Formato della chiave non documentato da Google (le "auth keys" create in AI Studio dal 28/05/2026 sono diverse dalle vecchie "AIza…"). Il primo controllo, inventato da me su 30-64 caratteri alfanumerici, scartava chiavi valide: corretto il 26/11/2026, ora si accettano caratteri stampabili senza spazi (20-512) e la verifica la fa Google.
  - Termini Google verificati: con chiave gratuita foto e risposte possono essere lette da revisori umani e usate per migliorare i prodotti; con fatturazione attiva no. Scritto nell'app.
  - Prova con la chiave reale di Eric (26/11/2026, Chromium, app in locale): chiave valida, CORS corretto, risposta con schema letta e validata. In quel momento `gemini-3.8-flash`, `3.7-flash`, `3.5-flash` e `3.1-flash-lite` rispondevano 503 "high demand"; la richiesta con la foto su 3.8 Flash è rimasta aperta oltre 6 minuti senza risposta. `gemini-3.5-flash-lite` rispondeva in 1,6 s. Su iPhone l'errore visto era "Connessione a Gemini non riuscita": dedotto, non verificato, che Safari chiuda la richiesta appesa prima dei 90 s di attesa dell'app.
  - [x] Ripiego automatico (26/11/2026, deciso con Eric): con sovraccarico (503), altri errori 5xx, 429, 404, tempo scaduto o errore di rete l'app riprova una volta con `gemini-3.5-flash-lite` e lo scrive nel foglio di revisione. Nessun ripiego per chiave sbagliata, permessi (403) o offline. Attesa per tentativo ridotta da 90 a 50 s. Corretto anche un mio errore: il campo della chiave aveva `maxlength` 64 e avrebbe tagliato in silenzio chiavi più lunghe; ora 512 come la validazione.
  - [x] OpenRouter come secondo servizio (26/11/2026, scelto da Eric tra Claude diretto e OpenRouter): chiave dell'utente in Impostazioni → OpenRouter (`kv`: `openrouter`, solo IndexedDB, header `Authorization: Bearer`), `connect-src https://openrouter.ai`. Ordine dei tentativi (`dishPlan`): Gemini scelto, Gemini Flash-Lite, OpenRouter; senza chiave Gemini solo OpenRouter. Si passa al successivo solo per errori del servizio o del modello.
    - Verificato il 26/11/2026: preflight CORS 204 con `Access-Control-Allow-Origin: *` e `Authorization` permesso; formato Chat Completions con `image_url` (data URL), `response_format` json_schema, `provider.require_parameters`; codici di errore (401 chiave, 402 credito, 403 blocco, 408, 429, 502, 503); limiti dei modelli gratuiti (20 al minuto, 50 al giorno, 1000 con almeno 10 crediti acquistati); OpenRouter non conserva i contenuti salvo opt-in; impostazioni privacy separate per fornitori gratuiti e a pagamento che addestrano sui dati.
    - Modello predefinito `openrouter/free` (router dei modelli gratuiti, filtra quelli che accettano immagini e structured outputs); alternative a pagamento verificate nel catalogo: `anthropic/claude-haiku-5.5`, `openai/gpt-6-luna`, `anthropic/claude-sonnet-5.5`. Schema con `strict: false`: la documentazione avverte che le modalità rigide limitano le funzioni di JSON Schema usabili e il nostro schema ha campi facoltativi; la risposta passa comunque da `parseDish`.
    - Prova con la chiave reale di Eric (26/11/2026, Chromium, app in locale, foto disegnata di una mela). Con l'addestramento escluso per i gratuiti restava un solo modello adatto (`inclusionai/ling-3.2-flash:free`, Ant Digital), spesso in 429 "rate-limited upstream": 1 risposta su 3. Nemotron e Particle esclusi ("Free model training violation", 404); Gemma senza structured outputs (404 "requested parameters"). Con l'addestramento permesso: 6 risposte su 6 dal router (Nemotron, Ling, Particle), 3–11 s; poi 4 su 4 dal percorso dell'app, 11–21 s. Stime coerenti (mela 150–200 g, 52 kcal/100 g).
    - [x] Nuovo tentativo automatico su 429, 502 e 503 di OpenRouter: al massimo due, dopo 3 e 6 s (o il Retry-After, se leggibile e non oltre 10 s). Con il router gratuito il nuovo tentativo può finire su un altro modello. Messaggi chiari per il 404 delle impostazioni privacy, il 404 dei parametri e il 429 del fornitore. Verificato con l'e2e (429 simulato); dal vivo non è capitato un 429 durante la prova.
    - Da verificare: qualità delle stime su foto vere di piatti, tempi su iPhone.
    - Corretto un errore precedente nel README: diceva che la CSP permetteva solo Open Food Facts, mentre c'erano già Dropbox e Gemini.

- [x] Descrizione del pasto (27/11/2026, chiesta da Eric): "Descrivi il pasto" in Aggiungi invia il testo (al massimo 1000 caratteri, ripulito da caratteri invisibili) a Gemini o OpenRouter con lo stesso schema, la stessa validazione e lo stesso ordine dei tentativi della foto. Prompt dedicato: le quantità scritte dall'utente prevalgono, quelle mancanti sono porzioni tipiche con confidenza media o bassa, niente doppi condimenti per i piatti composti. Richiesta senza immagine (Gemini: una sola parte di testo; OpenRouter: solo `text`).
  - Le voci hanno `estimate: 'text'` e nel diario riportano "stima da descrizione". Cambio del modello dati deciso con Eric: le versioni precedenti dell'app rifiutano il file del mese che contiene una voce `'text'` (validazione rigorosa di `estimate`), quindi su un dispositivo non aggiornato la sincronizzazione segnala un errore finché l'app non si aggiorna (alla riapertura online, "Ricarica").
  - Modulo della vista rinominato da `dishPhoto.ts` a `dish.ts`: un solo foglio di revisione per foto e descrizione, con "Modifica la descrizione" (o "le indicazioni") per tornare al testo e rifare la stima.
- [x] Valori per 100 g modificabili nel foglio di revisione (27/11/2026, deciso con Eric: per 100 g, non totali della porzione), per foto e descrizione. Ogni voce ha "Valori per 100 g": i campi partono dai valori in uso (banca dati o stima); una correzione li rende "Valori corretti da te", ricalcola totale e avvisi di coerenza. Energia e tre macronutrienti obbligatori, massimo 1000 kcal e 100 g (`editedValues` in `src/dishAi.ts`, testata); con valori non validi "Aggiungi" resta disattivato. Gli avvisi di coerenza ora riguardano solo i valori stimati o corretti: prima comparivano quelli della stima anche quando era scelta la banca dati, e sui valori della banca dati l'avviso kcal/macro dell'alcol sarebbe un falso allarme.
- [x] Servizio da provare per primo (27/11/2026, chiesto da Eric): Impostazioni → Stima del pasto → "Prova per primo" Gemini (predefinito) o OpenRouter, salvato in IndexedDB (`kv`: `ai-prefs`, mai nel backup né su Dropbox). Con OpenRouter per primo l'ordine è OpenRouter, Gemini scelto, Flash-Lite; con una sola chiave conta solo quella. La sezione Gemini si chiama ora "Gemini" (prima "Foto del piatto").
  - Da verificare dal vivo: che `openrouter/free` scelga un modello adatto anche per le richieste di solo testo (dedotto dalla documentazione del router, non provato); qualità delle stime da descrizione.

### Fase 5: storico e portabilità (completata)
- [x] Export JSON completo, con i tombstone.
- [x] Import con validazione rigorosa: file intero rifiutato se un record non è valido, campi sconosciuti scartati, anteprima, poi "Unisci" o "Sostituisci".
- [x] CSV del diario per Excel in italiano: separatore `;`, virgola decimale, formule neutralizzate.
- [x] Settimana nel diario: sette giorni con una barretta per lo stato rispetto all'obiettivo (entro ±10%, sotto, oltre il 5%), tocco per spostarsi; il selettore della data resta sul titolo.
- [x] Pesata dal diario (riga "Peso": registra, modifica, elimina con annulla), obiettivo ricalcolato col peso del giorno.
- [x] Scheda Andamento (`src/views/trends.ts`, calcoli in `src/stats.ts`, puro e testato): periodo di 2 settimane, 1 mese o 3 mesi; peso con punti, media mobile a 7 giorni e obiettivo; variazione mostrata solo su almeno una settimana di pesate; calorie per giorno (per settimana sui 3 mesi) con l'obiettivo di ciascun giorno; medie dei macronutrienti; tabella delle settimane. Grafici in SVG costruiti con `createElementNS`.

### Fase 6: rifiniture (parziale)
- [x] Copia di un pasto (anche su un altro pasto) o di un giorno intero su un'altra data, con scorciatoie Oggi, Domani e Ieri e "Annulla" nel toast. Le copie hanno id nuovi e gli stessi valori registrati.
- [x] Ricette e routine (29/11/2026, chieste da Eric; scelte con lui: record separati, valori che seguono gli alimenti, foglio di conferma per le routine, peso finale facoltativo).
  - Modello dati: tipi `Recipe` e `Routine` con voci `FoodRef` (riferimento all'alimento o alla ricetta e copia di nome, unità e valori, usata se l'alimento viene eliminato). Store IndexedDB `recipes` e `routines` (database versione 3), file `recipes.enc` e `routines.enc` su Dropbox, sezioni `recipes` e `routines` nel backup (assenti nei backup precedenti: elenchi vuoti; formato del backup invariato). Scelti i record separati perché `syncOnce` ignora i file remoti sconosciuti: un dispositivo non aggiornato non vede ricette e routine ma non va in errore. Una ricetta come alimento con un campo in più avrebbe rischiato la perdita degli ingredienti (le versioni vecchie scartano i campi sconosciuti e potevano riscrivere il record).
  - Calcoli in `src/recipe.ts` (puro, testato): peso = peso finale o somma degli ingredienti (ml contati come g); valori per 100 g arrotondati come in etichetta; un nutriente facoltativo compare solo se tutti gli ingredienti lo riportano, altrimenti il totale sarebbe sottostimato; porzione = peso / porzioni. Ricette e routine usano i valori correnti degli alimenti; le voci del diario copiano i valori del momento, come sempre. Niente ricette dentro ricette (niente cicli); le routine possono contenere ricette.
  - Validazione nel backup e nella sync: 1–100 ingredienti, 1–50 voci, porzioni intere da 1 a 100, peso finale 1–50.000 g, quantità oltre 0 fino a 10.000, preparazione fino a 5000 caratteri; un record non valido fa rifiutare il file intero.
  - Interfaccia: in Alimenti la navigazione Alimenti / Ricette / Routine. Editor della ricetta: ingredienti dai propri alimenti o dalla banca dati svizzera (copiati tra i propri alla conferma della quantità), quantità modificabili, peso finale, porzioni, preparazione, riepilogo con totale, per 100 g e per porzione. Editor della routine con alimenti e ricette. In Aggiungi: routine in cima (foglio con le quantità già compilate, modificabili solo per quella volta, poi un'unica transazione con Annulla), ricette tra preferiti, recenti e ricerca; la ricetta si aggiunge come un alimento, a porzioni (proposta 1) o a grammi. Dal diario: icona di copia del pasto → "Salva come routine". Eliminazione di ricette e routine con Annulla.
  - Non c'è Open Food Facts nella scelta degli ingredienti: un prodotto confezionato va prima aggiunto da Aggiungi o da Alimenti.
  - Da verificare su iPhone: uso reale degli editor con la tastiera aperta.
- [x] Suggerimenti dallo stesso pasto (04/12/2026, dettagli scelti da Eric): in Aggiungi, dopo le routine, "Mangiati a pranzo di recente" (alimenti e ricette dello stesso pasto nei 14 giorni prima della data, prima quelli mangiati in più giorni, con l'ultima quantità a quel pasto nel foglio) e "Pranzi dei giorni scorsi" (pasti interi con almeno due voci, combinazioni uguali mostrate una volta, "Aggiungi tutto" con "Annulla"). Comprese le stime da foto o da descrizione, raggruppate per nome e riaggiunte con gli stessi valori. Anche nella ricerca i suggerimenti che corrispondono vanno in cima, senza doppioni. Calcoli in `src/mealHistory.ts` (puro, testato). Complementari alle routine: queste si salvano a mano, i suggerimenti vengono dallo storico.
- [x] Correzioni dopo l'analisi del 22/12/2026 (difetti riprodotti prima di correggerli, un test per ciascuno):
  - **Quantità sotto 0,05 g**: venivano salvate come 0 e l'app rifiutava poi il proprio backup e il file sincronizzato. Ora minimo 0,01, due decimali sotto 1; chi legge accetta gli zeri già salvati; ogni record è controllato con le regole del backup prima di essere scritto (`assertValid`), e un salvataggio rifiutato si vede.
  - **Sincronizzazione**: tempo massimo su ogni richiesta a Dropbox, corpo compreso (`src/http.ts`: 30 s, 120 s per i contenuti); una modifica fatta durante un giro ne fa partire un altro; un file con dati non validi viene saltato e segnalato, gli altri si sincronizzano.
  - **Stima AI**: la banca dati è abbinata solo se il nome dice la stessa cosa ("carote" finiva su "Torta di carote") ed è predefinita solo se l'energia è entro il 20% (o 15 kcal) dalla stima. Le soglie sono scelte da me su un centinaio di nomi tipici, non misurate su foto vere.
  - **Cambio di giorno** con l'app aperta (`src/dayWatch.ts`), **codice a barre** di un prodotto già salvato, **testo dell'obiettivo** in Andamento quando si vuole aumentare, **fibre, zuccheri, saturi e sale** indicati come "almeno" se qualche voce non li riporta.
  - **Ricerca** (`src/search.ts`): singolare e plurale, apostrofo curvo di iPhone, parole vuote, niente corrispondenze a metà parola, ordine che mette prima l'alimento cercato. `src/catalogNames.ts` aggiunge i nomi di uso comune in Italia alla banca dati svizzera. Su 147 alimenti comuni quelli senza risultati passano da 27 a 11, e gli 11 nella banca dati non ci sono (farro, orata, branzino, yogurt greco, grana padano, stracchino, spritz, passata, pecorino, proteine in polvere): nessun sostituto, avrebbe valori diversi.
- [x] Storico degli obiettivi (22/12/2026, modifica al modello dati approvata da Eric): prima un cambio di obiettivo riscriveva il giudizio su tutti i giorni passati.
  - Si salva l'obiettivo **che finisce**, non quello che inizia: quello in corso resta nel profilo, quindi nessuna migrazione e le versioni precedenti dell'app leggono il profilo come prima. Per un giorno vale il record con la data di cambio più vicina dopo quel giorno, altrimenti il profilo (`src/goals.ts`, puro, testato).
  - Un record al giorno: il primo cambio della giornata conserva l'obiettivo valido fino a ieri, i successivi non aggiungono niente. Sesso, data di nascita e altezza non sono storicizzati: una correzione vale per tutti i giorni.
  - Store IndexedDB `goals` (database versione 4), `goals.enc` su Dropbox, `goals` facoltativo nel backup. Verificato che la versione pubblicata prima di questa legge il backup nuovo e ignora sia il campo sia il file.
  - Limiti: i cambi fatti prima di questa versione, o da un dispositivo non aggiornato, non sono registrati. Due cambi in giorni diversi su due dispositivi non ancora sincronizzati possono attribuire ai giorni in mezzo l'obiettivo sbagliato.
- [x] Test prima del merge (23/12/2026): il workflow `deploy.yml` parte anche sulle pull request verso `main`. Artefatto e pubblicazione solo su `main`; un gruppo di concorrenza per ramo, così una pull request non annulla una pubblicazione in corso.
- [x] Promemoria mensile di backup (23/12/2026): nel diario di oggi, dopo 30 giorni dall'ultimo backup esportato da quel dispositivo (o dal primo uso), se c'è qualcosa da salvare. "Più tardi" lo rimanda di 7 giorni. Un foglio di condivisione chiuso senza salvare non conta. La data è in Impostazioni → Backup. Regole in `src/backupReminder.ts` (puro, testato), date in IndexedDB (`kv`: `backup-state`), mai nel backup né su Dropbox: ogni dispositivo ha il suo promemoria.
- [x] Quote giornaliere di fibre, zuccheri, saturi e sale (29/12/2026): in fondo al diario, in "Altri valori del giorno", chiuso finché non lo apri. Per ogni valore la quota e quanto manca, quanto resta o di quanto si è oltre. Regole in `src/guidelines.ts` (puro, testato); nessun dato nuovo salvato.
  - Quote per adulti sani: fibre almeno 25 g; zuccheri totali fino al 15% e saturi fino al 10% delle calorie obiettivo di quel giorno (2000 kcal, come sulle etichette UE, senza obiettivo); sale fino a 5 g.
  - Fonti: fibre EFSA 2010 e LARN IV revisione (25 g anche sotto le 2000 kcal); zuccheri e saturi LARN 2024; sale OMS (2 g di sodio) e LARN 2024; 2000 kcal Reg. UE 1169/2011, allegato XIII. Verificate il 29/12/2026 sui risultati di ricerca, non aprendo i documenti originali: i siti non erano raggiungibili dall'ambiente di sviluppo. Il valore delle fibre nella V revisione dei LARN (2024) non è stato trovato.
  - Le percentuali sulle etichette UE usano altri riferimenti (su 2000 kcal: zuccheri 90 g, saturi 20 g, sale 6 g), quindi non coincidono con queste quote.
  - Limiti: sopra i 65 anni i LARN 2024 indicano meno sodio (1,6 g, circa 4 g di sale), non gestito; per i minori le quote non valgono. Se una voce non riporta il dato, il testo dice "al massimo" o "almeno".
- [x] Medie di Andamento senza la giornata in corso (30/12/2026, difetto sfuggito all'analisi del 22/12): con la sola colazione registrata oggi abbassava le medie (due giorni da 2000 kcal e 350 oggi davano 1450). Il periodo sono i 14, 30 o 90 giorni conclusi prima di oggi; oggi resta nel grafico per giorno. Vale per media, macro, settimane e barre settimanali. Restano falsati i giorni passati registrati a metà: servirebbe un segno "giorno incompleto" (modello dati, non approvato).
- [x] Medie di fibre, zuccheri, saturi e sale in Andamento (30/12/2026), con le stesse quote del diario calcolate sull'obiettivo medio del periodo.
- [x] "Da dove arriva" (30/12/2026): toccando calorie, macro o altri valori (diario e Andamento) si apre l'elenco degli alimenti in ordine di contributo, con la percentuale. Gli alimenti senza quel dato sono nominati a parte: la percentuale è sul totale noto. Raggruppamento per alimento o ricetta, e per nome le stime AI (`src/contributors.ts`, puro, testato; foglio in `src/views/nutrientDetail.ts`).
- [x] "Cosa ci sta ancora" in Aggiungi (30/12/2026), chiuso finché non lo apri; solo oggi e giorni futuri, e solo con un obiettivo (`src/whatFits.ts`, puro, testato).
  - Candidati: alimenti, ricette e pasti interi mangiati a quel pasto negli ultimi 60 giorni, nell'ultima quantità; pranzo e cena valgono l'uno per l'altra. Esclusi quelli già nel pasto e sotto le 30 kcal.
  - Spazio: ciò che resta del giorno meno la media dei pasti principali successivi (con almeno 3 giorni di storico). Senza, a colazione "ci starebbe" tutta la giornata.
  - Ordine: più proteine mancanti in rapporto alle calorie usate; a proteine raggiunte, ciò che si mangia più spesso. 60 giorni, 3 giorni e 30 kcal sono scelte di progetto, da rivedere con l'uso.
- [x] Stessa conferma per ogni eliminazione (30/12/2026): "Sei sicuro di voler eliminare?" anche per voci del diario e pesate, che prima si eliminavano subito. "Annulla" nel messaggio dopo l'eliminazione resta dov'era.
- [ ] Lettura del codice a barre con Open Food Facts: per i confezionati è più affidabile dell'OCR.

## Limiti da accettare

- **OCR**: su confezioni curve, lucide o con testo piccolo le correzioni saranno frequenti. La Fase 0 dirà quanto.
- **Passphrase**: se la perdi, i dati su Dropbox sono irrecuperabili. L'export JSON in chiaro è l'unico paracadute.
- **Open Food Facts**: le ricerche rivelano al loro server cosa cerchi. I valori sono inseriti da volontari e vanno controllati.
- **Ricerca testuale su Open Food Facts**: l'11 novembre 2026 `/cgi/search.pl` rispondeva quasi sempre 503 ("sovraccarico o non disponibile agli utenti anonimi"), senza header CORS. La ricerca per codice a barre funzionava. Search-a-licious (`search.openfoodfacts.org`) risponde, ma senza `Access-Control-Allow-Origin` per origini esterne: dal browser non è usabile. Superato: il 27/11/2026 Search-a-licious rimanda l'origine dell'app ed è usato come riserva (sotto).
  - Diagnosi del 27/11/2026, dopo la segnalazione di Eric ("Nessuna risposta utilizzabile da Open Food Facts" a ogni ricerca per nome). La causa è il servizio di OFF, non l'app: il monitor ufficiale di OFF (repository `openfoodfacts/openfoodfacts-upptime`, `history/summary.json`, letto il 27/11/2026) dà a "Search API v2", cioè `cgi/search.pl?...&json=1` (lo stesso endpoint dell'app), una disponibilità del 54,10% nelle ultime 24 ore, 87,10% nell'ultima settimana e 97,03% nell'ultimo mese. Nello stesso monitor la API prodotto (codice a barre) e Search-a-licious sono al 100% su giorno e settimana. Incidenti "Search API v2 is down" (HTTP 503) aperti dal monitor: 127 a maggio, 319 ad agosto, 602 a ottobre, 619 dal 1° al 27 novembre. Il 503 arriva senza header CORS: il browser lo vede come errore di rete, da cui il messaggio. Da questa sessione OFF non era raggiungibile (rete dell'ambiente), quindi niente prova dal vivo.
  - Ipotesi non verificata: l'header `X-User-Agent` rende la richiesta "non semplice" e aggiunge un preflight OPTIONS. Sono due richieste da far riuscire invece di una, e forse contano entrambe nel limite di 10 al minuto.
  - Corretto il 27/11/2026: un risultato vuoto finiva in cache per 7 giorni; ora non va in cache (né per la ricerca né per il codice a barre). Messaggio d'errore più chiaro: dice che il problema è del servizio e propone codice a barre o etichetta.
  - [x] Ricerca di riserva con Search-a-licious (27/11/2026). Verificato dal vivo, con i domini aperti nella rete dell'ambiente:
    - `cgi/search.pl` rispondeva 503 (pagina "high demand, or not available to anonymous users", senza header CORS) a 3 richieste su 4, compreso il preflight OPTIONS; quando risponde 200 manda `Access-Control-Allow-Origin: *`, permette `X-User-Agent` e un `Access-Control-Max-Age` di 20 giorni. L'ipotesi sul preflight resta secondaria: il problema è il 503.
    - Search-a-licious (`search.openfoodfacts.org/search`) rimanda l'origine dell'app in `Access-Control-Allow-Origin`, anche sul preflight con `X-User-Agent` e sugli errori 400 e 500. Indice aggiornato: prodotti modificati il 23/11/2026 indicizzati il 24/11/2026; falsa l'affermazione di un progetto terzo su un indice fermo al dicembre 2024.
    - I documenti hanno `code`, `product_name(_it)`, `brands` come elenco (a volte con prefisso "xx:"), `quantity`, `product_quantity_unit`, `serving_quantity_unit`, ma i nutrienti solo in 13 risultati su 192 (8 ricerche italiane), anche quando la scheda prodotto li ha.
    - Query in sintassi Lucene: ":", virgolette, parentesi o "AND" finale danno 400; tutte le parole devono comparire nel nome ("Nutella 750g" dà 0 risultati).
    - Implementato: se `search.pl` non risponde (rete, CORS, 429, 5xx, pagina HTML, tempo scaduto) l'app cerca su Search-a-licious con la query ripulita (`salQuery`) e `langs=it`; per 5 minuti va dritta alla riserva. I risultati della riserva mostrano marchio e "valori alla scelta"; al tocco i valori arrivano dalla scheda prodotto (`/api/v2/product`, in cache 30 giorni), poi il flusso è quello solito. Risultati della riserva in cache 1 ora, non per codice. Se falliscono entrambe resta il messaggio della ricerca principale. `connect-src` include `https://search.openfoodfacts.org`.
    - Prova dal vivo in Chromium, app in locale e servizi reali: "yogurt greco" (principale in 503, riserva con 24 risultati, valori dalla scheda: 58 kcal), "passata di pomodoro" e "coca cola" (principale in pausa, riserva diretta; Coca Cola in ml con porzione da 330 ml). Nessuna violazione CSP.
    - Corretto: una confezione senza unità ("33") con porzione in ml risultava in grammi; ora vale l'unità della porzione.
    - Non verificato: il limite di frequenza di Search-a-licious (l'app ne fa al massimo 8 al minuto, come per `search.pl`); comportamento su Safari iOS.
- **Banca dati svizzera**: nomi in italiano svizzero ("pane bigio", "Olio d'oliva" senza "extravergine"), qualche refuso della fonte lasciato com'è. I valori sono per 100 g anche per le bevande. 24 alimenti, quasi tutti alcolici, fanno scattare l'avviso kcal/macro dell'editor perché l'energia dell'alcol non è nei macronutrienti.
- **iPhone**: l'app va installata sulla schermata Home e va concessa l'archiviazione persistente, altrimenti Safari può cancellare i dati dopo giorni di inattività.
- **Repository pubblico**: con il piano GitHub gratuito, Pages richiede un repository pubblico. Il codice è visibile, i dati no.

- **Sincronizzazione**:
  - vince la modifica più recente per record (`updatedAt`): con gli orologi dei dispositivi sfasati, due modifiche quasi simultanee allo stesso record possono risolversi a favore di quella "sbagliata";
  - cambiare la passphrase non è ancora possibile (richiede di cifrare di nuovo tutti i file);
  - il backup non annulla una cancellazione: "Unisci" tiene la cancellazione perché è più recente, e dopo "Sostituisci" la sync la riporta da Dropbox (verificato sul merge il 23/12/2026);
  - "Cancella tutti i dati" agisce solo sul dispositivo: ricollegando Dropbox i dati tornano;
  - "Importa → Sostituisci" su un dispositivo sincronizzato: alla sync successiva tornano i record remoti più recenti;
  - Dropbox vede nomi, dimensioni e date dei file (quali mesi hanno dati), mai il contenuto.

## Da verificare

- **Foto del piatto con una chiave Gemini reale**: formato della richiesta e della risposta verificati il 26/11/2026 (con Flash-Lite). Restano da verificare: qualità delle stime su piatti veri, tempi di 3.8 Flash quando non è sovraccarico (se superano 50 s il ripiego scatta senza motivo), costo per foto (il conteggio dei token di un'immagine non è verificato). Su Safari iOS: apertura della foto con l'orientamento corretto (c'è una seconda strada se `createImageBitmap` non basta) e il ripiego dopo una richiesta appesa.

- **Su iPhone reale**, perché non testabile in Chromium headless:
  - il passaggio al giorno nuovo riaprendo l'app dopo la notte (in Chromium provato con l'orologio simulato);
  - il foglio della quantità sopra la tastiera (c'è una correzione basata su `visualViewport`);
  - l'export dal foglio di condivisione;
  - il selettore della data toccando il titolo;
  - l'installazione della PWA e l'archiviazione persistente.
- **Licenza CREA**: verificata l'11 novembre 2026, non chiaramente compatibile (vedi Fase 2). Una conferma scritta del CREA la renderebbe utilizzabile.
- **Sincronizzazione reale**: verificata il 12 novembre 2026 da Eric su due dispositivi con lo stesso Dropbox: sincronizzazione rapida, `CryptoKey` conservata da Safari iOS alla riapertura della PWA, nessun errore.
- **Peso dei modelli Tesseract** per lingua: misurato, vedi Fase 4. Qualità di lettura su etichette reali: da misurare.
- **Open Food Facts**: limiti verificati nella documentazione l'11 novembre 2026: 15 richieste al minuto per IP sulle schede prodotto, 10 sulle ricerche; oltre i limiti globali risponde 503. Ricerca testuale solo con `/cgi/search.pl`. Richiede un User-Agent `NomeApp/Versione (email)`. Verificato in Chromium: `fetch` ignora un `User-Agent` personalizzato; l'app invia `X-User-Agent: MacroCaloriesTrack/<versione> (+<indirizzo dell'app>)`, accettato dal preflight CORS. Che OFF lo consideri equivalente non è documentato. Al posto dell'email c'è l'indirizzo dell'app, per non pubblicare un contatto personale. Comportamento su Safari iOS: da verificare.
- **GitHub Actions**: aggiornate l'11 novembre 2026 a `checkout` v7.0.1, `setup-node` v7.1.0, `upload-pages-artifact` v5.0.0, `deploy-pages` v5.0.1, `upload-artifact` v7.0.2, fissate agli SHA. Primo run (11 novembre 2026): build e test unitari ok; `playwright install --with-deps` fallito dopo 10 minuti perché i mirror apt di Ubuntu non si risolvevano. Corretto: runner `ubuntu-24.04` esplicito, installazione senza `--with-deps` (le librerie ci sono già con Chrome preinstallato), timeout di 5 minuti sugli step di Playwright. Verificato col run di `7a718c2`: verde in 51 secondi, e2e compreso; il sito pubblicato serve solo `dist/`. Il 30/11/2026 il run del merge della PR #2 (ricette e routine) è fallito nell'e2e, con deploy saltato e sito rimasto alla versione precedente: il test cercava ieri nella striscia della settimana (lunedì–domenica), che di lunedì non lo contiene. Difetto del test, non dell'app; corretto passando da "Giorno precedente" quando ieri non è nella settimana, verificato di lunedì anche con UTC ed en-US.
- **Formato dei numeri**: in Chromium `it-IT` non mette il separatore delle migliaia sotto 10.000 ("1270"); Safari potrebbe mostrare "1.270". Non cambia i calcoli.
