# MacroCaloriesTrack

Diario alimentare personale: calorie e macronutrienti per pasto, obiettivo calcolato da profilo e peso, storico, backup. Funziona offline come app installata sulla schermata Home dell'iPhone. I dati restano sul dispositivo. Escono solo quando lo chiedi tu: le ricerche su Open Food Facts, la foto o la descrizione inviate per una stima a Gemini o OpenRouter, e la copia cifrata su Dropbox, se la attivi.

Stato: diario con settimana e pesate, banca dati svizzera, Open Food Facts, preferiti, copia di pasti e giorni, sincronizzazione cifrata su Dropbox, valori dall'etichetta con Testo live, stima del pasto da foto o da descrizione con Gemini o OpenRouter, ricette e routine, e scheda Andamento (peso, calorie, medie settimanali). Resta la lettura del codice a barre. Il dettaglio è in [docs/PIANO.md](docs/PIANO.md).

## Requisiti

- Node.js 22 o successivo (serve solo per compilare; l'app pubblicata non ha dipendenze).

## Avvio in locale

```
npm install
npm run build
npm test
npm run serve
```

Poi apri http://localhost:8080. Su localhost il service worker e la crittografia del browser funzionano anche senza HTTPS.

Durante lo sviluppo, `npm run watch` ricompila il TypeScript a ogni modifica. Dopo un cambio in `public/`, rilancia `npm run build`.

### Test end-to-end

Playwright è tra le dipendenze di sviluppo con versione esatta. Il browser va scaricato una volta:

```
npx playwright install chromium
npm run build && npm run e2e
```

`tests/e2e/flow.e2e.mjs` percorre l'intero flusso in Chromium con viewport da iPhone; `tests/e2e/cases.e2e.mjs` prova casi isolati, ognuno da un database vuoto (`node tests/e2e/cases.e2e.mjs sync` lancia solo quelli con "sync" nel nome). Entrambi falliscono su qualunque errore JavaScript o violazione della CSP. Le schermate finiscono in `tests/e2e/screens/`. Gli stessi test girano anche in GitHub Actions prima di ogni pubblicazione.

## Pubblicazione su GitHub Pages

1. Crea un repository su GitHub e carica il contenuto di questa cartella sul branch `main`. Con il piano GitHub gratuito, Pages richiede un repository pubblico: il codice è visibile, i tuoi dati no, perché non stanno mai nel repository.
2. `package-lock.json` è nel repository: la CI installa con `npm ci`, quindi esattamente le versioni del lockfile.
3. Su GitHub apri **Settings → Pages** e in **Build and deployment** scegli **GitHub Actions** come sorgente.
4. A ogni push su `main` il workflow `.github/workflows/deploy.yml` compila, esegue test unitari ed end-to-end e pubblica solo se passano. Sulle pull request verso `main` esegue gli stessi test senza pubblicare. L'indirizzo è https://ericformentinorg.github.io/MacroCaloriesTrack/. Le action del workflow sono fissate allo SHA del commit: per aggiornarle va cambiato lo SHA, non solo il numero di versione.

## Installazione su iPhone

1. Apri l'indirizzo in Safari.
2. Tocca **Condividi → Aggiungi alla schermata Home**.
3. Apri l'app dall'icona. Da Safari, senza installazione, iOS può cancellare i dati dopo giorni di inattività.
4. In **Impostazioni** dell'app controlla che l'archiviazione risulti persistente.

## Obiettivo giornaliero

Si calcola in **Profilo** da peso, età, altezza, attività e obiettivo, oppure si imposta a mano. Se lo cambi vale da oggi: i giorni passati, nel diario e in Andamento, restano confrontati con l'obiettivo e il peso di allora.

In fondo al diario, **Altri valori del giorno** si apre con un tocco e mostra fibre, zuccheri, grassi saturi e sale con la quota giornaliera: quanto manca, quanto resta o di quanto sei oltre. Sono riferimenti per adulti sani (LARN, EFSA, OMS), non indicazioni mediche. Le medie dello stesso periodo sono in **Andamento**, che conta solo i giorni conclusi: oggi è escluso.

Tocca calorie, macro o uno di questi valori per vedere **da dove arriva**: gli alimenti in ordine di contributo.

In **Aggiungi**, **Cosa ci sta ancora** propone ciò che mangi di solito a quel pasto e rientra nelle calorie che restano, partendo da quello che copre meglio le proteine mancanti. Tiene da parte lo spazio per i pasti principali ancora da fare.

## Backup

**Impostazioni → Esporta backup** produce un file JSON con tutti i dati in chiaro. Su iPhone si apre il foglio di condivisione, da cui puoi salvare in File o in Dropbox. **Importa backup** mostra cosa contiene il file e ti fa scegliere:

- **Unisci**: tiene la versione più recente di ogni record.
- **Sostituisci**: cancella i dati del dispositivo e li sostituisce con quelli del file.

Dopo 30 giorni senza un backup esportato da quel dispositivo, il diario te lo ricorda; **Più tardi** rimanda di una settimana. La data dell'ultimo è in **Impostazioni → Backup**.

Senza la sincronizzazione con Dropbox, il backup è l'unico modo per non perdere dati se cambi dispositivo. Non serve invece ad annullare una cancellazione: con **Unisci** resta valida la modifica più recente, cioè la cancellazione, e dopo **Sostituisci** la sincronizzazione la riporta.

## Sicurezza

- La CSP permette solo risorse dello stesso sito: nessuno script o font esterno. Uniche eccezioni, in `connect-src`, le chiamate API a Open Food Facts (`world.openfoodfacts.org` e, come riserva della ricerca per nome, `search.openfoodfacts.org`), Dropbox (`api.dropboxapi.com`, `content.dropboxapi.com`), Gemini (`generativelanguage.googleapis.com`) e OpenRouter (`openrouter.ai`).
- Le risposte di Open Food Facts vengono validate campo per campo, come i backup.
- Chiavi Gemini e OpenRouter solo in IndexedDB e solo negli header della richiesta; le risposte dei modelli sono validate campo per campo.
- Nessun `innerHTML` nel codice: testi e file importati non possono iniettare markup.
- Il backup importato viene validato campo per campo; i campi sconosciuti vengono scartati.
- Il CSV esportato neutralizza le formule (celle che iniziano con `=`, `+`, `-`, `@`).
- I file su Dropbox sono cifrati con AES-GCM 256, con chiave derivata dalla passphrase (PBKDF2-SHA256, 600.000 iterazioni). La passphrase non lascia mai il dispositivo; la chiave resta in IndexedDB come `CryptoKey` non estraibile. Il percorso del file è dato autenticato: un file spostato o scambiato non si decifra. Ogni file scaricato viene validato come un backup.
- Dropbox: login OAuth con PKCE e codice da copiare, permesso limitato alla cartella dell'app, nessun segreto nell'app; `connect-src` include solo `api.dropboxapi.com` e `content.dropboxapi.com`.

## Valori dall'etichetta

Nell'editor di un alimento, **Leggi dall'etichetta** compila i valori dal testo della tabella nutrizionale. Su iPhone: inquadra la tabella con la Fotocamera (o apri una foto), tieni premuto sul testo, **Seleziona tutto**, **Copia**, poi incolla nell'app. I campi incerti restano evidenziati finché non li controlli.

## Ricette e routine

In **Alimenti → Ricette** crei una ricetta: ingredienti con le quantità (dai tuoi alimenti o dalla banca dati svizzera), peso finale della preparazione se lo conosci (la cottura cambia il peso; senza, vale la somma degli ingredienti), porzioni e preparazione. In **Aggiungi** la ricetta si usa come un alimento, a porzioni o a grammi.

Una **routine** è un gruppo di alimenti che mangi spesso insieme, con le loro quantità (es. la colazione di sempre). La crei in **Alimenti → Routine** oppure dal diario: icona di copia del pasto, poi **Salva come routine**. In **Aggiungi** la routine compare in cima: si apre con le quantità già compilate, le cambi se serve e aggiungi tutto con un tocco.

Ricette e routine usano i valori attuali degli alimenti: se ne correggi uno, si aggiornano. Le voci già nel diario non cambiano.

In **Aggiungi** trovi in cima, dopo le routine, quello che hai mangiato allo stesso pasto nei 14 giorni precedenti: i singoli alimenti (i più frequenti prima, con l'ultima quantità) e i pasti interi da riaggiungere con **Aggiungi tutto**.

## Stima del pasto: foto o descrizione

In **Aggiungi**:
- **Foto del piatto** invia la foto a Gemini o OpenRouter con la tua chiave;
- **Descrivi il pasto** invia quello che scrivi (es. "2 fette di pizza margherita e una birra media"); le quantità indicate prevalgono, quelle mancanti vengono stimate come porzioni tipiche.

In entrambi i casi l'app propone alimenti, grammi e valori per 100 g. Prima di aggiungere puoi correggere le quantità e i valori per 100 g (sezione **Valori per 100 g** di ogni voce), togliere voci e scegliere i valori della banca dati svizzera quando c'è un alimento corrispondente. Niente viene salvato senza conferma; nel diario le voci riportano "stima da foto" o "stima da descrizione".

1. Crea una API key in Google AI Studio (https://aistudio.google.com) e limitala alla sola Gemini API.
2. Incollala in **Impostazioni → Gemini**. Resta solo sul dispositivo.

Se il modello scelto è sovraccarico o non risponde entro 50 secondi, l'app riprova una volta con Gemini 3.5 Flash-Lite e lo indica nella revisione.

**OpenRouter.** In **Impostazioni → OpenRouter** puoi aggiungere una chiave OpenRouter (https://openrouter.ai). In **Impostazioni → Stima del pasto → Prova per primo** scegli quale servizio usare per primo quando hai entrambe le chiavi: con Gemini (predefinito) OpenRouter interviene se anche Flash-Lite non risponde; con OpenRouter, se OpenRouter non risponde si passa a Gemini. Con una sola chiave l'app usa quella. Il modello predefinito è il router dei modelli gratuiti (`openrouter/free`): nessun costo, al massimo 20 richieste al minuto e 50 al giorno (1000 con almeno 10 crediti acquistati). In alternativa, a pagamento con il credito OpenRouter: Claude Haiku 5.5, GPT-6 Luna, Claude Sonnet 5.5. OpenRouter non conserva i contenuti salvo log attivato nel tuo account; nelle sue impostazioni privacy puoi escludere i fornitori che addestrano sui dati, ma per i modelli gratuiti con foto ne restano pochissimi (il 26/11/2026 uno solo, spesso al limite). Se il fornitore è al limite, l'app riprova da sola fino a due volte.

La foto viene ridotta e ripulita dei metadati (anche la posizione) prima dell'invio e non viene conservata. Con una chiave gratuita Google può usare foto, testi e risposte per migliorare i suoi prodotti e farli leggere a revisori umani; con la fatturazione attiva no. Non scrivere dati personali nella descrizione. Le stime sono approssimative, soprattutto su quantità e condimenti.

## Collegare Dropbox

Ogni persona usa il proprio Dropbox tramite una propria app Dropbox: i dati non passano da nessun server dell'app. Le etichette della console Dropbox potrebbero differire leggermente da queste.

1. Vai su https://www.dropbox.com/developers/apps e premi **Create app**.
2. Scegli **Scoped access** e **App folder**, poi un nome: diventa la cartella `Apps/<nome>` nel tuo Dropbox.
3. In **Permissions** abilita `files.metadata.read`, `files.content.read` e `files.content.write`, poi premi **Submit**.
4. In **Settings** copia l'**App key**. L'**App secret** non serve e non va mai inserito nell'app.
5. Nell'app apri **Impostazioni → Sincronizzazione con Dropbox**, incolla l'App key, premi **Apri Dropbox**, consenti l'accesso e incolla il codice che Dropbox mostra.

Non serve configurare redirect URI: il login usa il codice da copiare (OAuth con PKCE). Se Dropbox rifiuta il login dicendo che i client pubblici non sono consentiti, attivali in **Settings → OAuth 2** (non verificato se sia già attivo per le app nuove).

Su ogni dispositivo si ripete il passo 5 con la stessa App key. Token e App key restano nel dispositivo (IndexedDB); "Scollega Dropbox" revoca il token.

### Sincronizzazione tra dispositivi

- **Primo dispositivo**: dopo il collegamento l'app chiede di creare una passphrase. Se la dimentichi, i dati su Dropbox non si recuperano: conservala in un gestore di password.
- **Altri dispositivi**: stessa App key, stesso Dropbox, stessa passphrase. I dati del dispositivo e quelli su Dropbox vengono uniti.
- Le modifiche partono da sole pochi secondi dopo, all'apertura dell'app e al ritorno della connessione; offline l'app funziona e recupera al primo collegamento. In **Impostazioni** c'è lo stato e "Sincronizza ora".
- Nella cartella `Apps/<nome>` trovi `meta.json` (salt e valore di controllo, in chiaro), `profile.enc`, `foods.enc`, `weights.enc`, `recipes.enc`, `routines.enc`, `goals.enc` (gli obiettivi passati) e `diary/AAAA-MM.enc`: non modificarli a mano. Se un file contiene dati non validi l'app lo salta, lo segnala in **Impostazioni** e sincronizza gli altri.

## Aggiornare la banca dati degli alimenti

1. Scarica il file Excel da https://naehrwertdaten.ch/it/downloads/ (versione italiana).
2. `node scripts/import-ch.mjs <percorso del file .xlsx>` riscrive `public/data/alimenti-ch.json` e si ferma su qualunque dato inatteso.
3. `npm run build && npm test`, poi controlla il diff: una riga per alimento.

Gli alimenti già usati restano com'erano: sono copie personali.

## Licenze

Il font Lora (`public/fonts/Lora-Variable.ttf`) è distribuito senza modifiche ed è soggetto alla SIL Open Font License 1.1 (https://scripts.sil.org/OFL, l’indirizzo riportato nei metadati del font). Copyright 2011 The Lora Project Authors. La licenza è riportata anche nei metadati del file.

Alimenti generici: Banca dati svizzera dei valori nutritivi, Ufficio federale della sicurezza alimentare e di veterinaria (USAV), https://naehrwertdaten.ch. L'uso, anche in applicazioni di diario alimentare, è consentito con l'indicazione della fonte; il file `public/data/alimenti-ch.json` ne è una conversione in JSON.

Prodotti confezionati: Open Food Facts, https://world.openfoodfacts.org, banca dati sotto Open Database License (ODbL). L'app interroga il servizio e conserva in locale solo i prodotti cercati.
