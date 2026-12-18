# Spese – app per registrare spese ed entrate (MVP)

Web app installabile su iPhone (PWA). Inserimento rapido di spese ed entrate, elenco per mese,
riepilogo per categoria, ed export di un file Excel **completo di analisi** (Cruscotto, Analisi,
Mensile) generato dallo stesso modello `Expense Tracker.xlsx` (v2).

- Nessun server, nessun account: i dati restano **solo sul telefono** (localStorage).
- Funziona offline dopo la prima apertura.
- Nessuna dipendenza esterna (niente CDN, niente librerie).

## Struttura

| File | Ruolo |
|---|---|
| `index.html`, `style.css` | Interfaccia minimal (3 schede: Aggiungi, Mese, Altro), tema chiaro/scuro automatico |
| `core.js` | Logica pura: parsing importi, date, riepiloghi, CSV, validazione backup |
| `xlsx-export.js` | Riempie i fogli Transazioni e Categorie del modello e crea lo .xlsx (zip scritto a mano) |
| `template.js` | Il modello Excel v2 incorporato (generato, non modificare a mano) |
| `app.js` | Collega interfaccia, salvataggio, export e backup |
| `sw.js`, `manifest.webmanifest`, `icons/` | Installazione su Home e funzionamento offline |
| `tools/make_template.py` | Rigenera `template.js` da un nuovo modello Excel |
| `tests/` | Test unitari, verifica dell'export con ricalcolo LibreOffice, test nel browser |

## Il file Excel esportato (modello v3)

Il file si apre in Numbers (Mac e iPhone) ed Excel. Contiene sempre **tutti** i movimenti: le correzioni si fanno nell'app
e si riesporta. Le celle gialle sono le uniche da cambiare.

| Foglio | Cosa mostra |
|---|---|
| Cruscotto | Il mese scelto a colpo d'occhio (invariato rispetto alla v2) |
| Mese | Mese scelto vs mese prima, stesso mese anno prima e media dei 12 mesi precedenti, totale e per categoria |
| Anno | Matrice 12 mesi × categorie dell'anno scelto, totali, media mensile, quota uscite |
| Confronto anni | Anno scelto vs anno precedente per categoria; per l'anno in corso confronta lo stesso periodo |
| Categoria | Una categoria nel dettaglio: 12 mesi, n. movimenti, importo medio, 10 movimenti più grandi |
| Transazioni, Categorie | Dati scritti dall'app (la colonna E di Transazioni è un calcolo di supporto) |
| Analisi, Mensile, Leggimi | Calcoli di supporto del Cruscotto e istruzioni |

Il modello si genera con `foglio-spese/v3-analisi-dettagliata/build_foglio_spese_v3.py`. `xlsx-export.js` trova i fogli
Transazioni e Categorie per nome, quindi l'ordine dei fogli nel modello si può cambiare.

## Regole sui dati (uguali al foglio v2)

- L'importo si scrive **senza segno**; entrata o uscita lo decide la categoria (`Tipo` in Categorie).
- Decimali con la virgola. `1.234` viene rifiutato perché ambiguo (1234 o 1,234?).
- Massimo 20 categorie (il foglio legge `Categorie!A2:A21`). Rinominare una categoria aggiorna anche i movimenti.
- Avviso di doppione: stesso importo e categoria entro 2 minuti.

## Pubblicazione (serve HTTPS per installarla su iPhone)

È un sito statico: basta un hosting HTTPS gratuito. I dati **non** vanno sul server, solo il codice.

**GitHub Pages**
1. Crea un repository (es. `spese`) e carica tutti i file di questa cartella.
2. Settings → Pages → Source: *Deploy from a branch*, branch `main`, cartella `/ (root)`.
3. Dopo 1-2 minuti l'app è su `https://<utente>.github.io/spese/`.

Su un account gratuito GitHub Pages richiede un repository pubblico: il codice è visibile, i dati no.

## Installazione su iPhone

1. Apri l'indirizzo in **Safari** (non in un'altra app).
2. Condividi → **Aggiungi alla schermata Home**.
3. Apri l'app dall'icona "Spese". Da qui in poi usa sempre l'icona: i dati dell'icona e quelli di Safari sono separati.

## Uso

- **Aggiungi**: importo → categoria → Salva. Nota e data facoltative (data = adesso).
- **Mese**: saldo, entrate, uscite, uscite per categoria e movimenti del mese. Tocca un movimento per modificarlo o eliminarlo.
- **Altro → Esporta Excel con analisi**: si apre il foglio di condivisione; *Salva su File* o apri con Numbers/Excel.
  Il file contiene **tutti** i movimenti: ogni export sostituisce il precedente, non va unito a mano.
- **Altro → Salva backup**: file JSON da tenere su iCloud Drive. *Ripristina* lo ricarica (sostituisce i dati).

## Test

```bash
node --test tests/*.test.js                       # logica (Node 18+)
node tests/export_sample.js /tmp/s.xlsx /tmp/s.json
python3 tests/verify_export.py /tmp/s.xlsx /tmp/s.json /tmp/calc   # richiede openpyxl e LibreOffice
python3 tests/verify_v3.py /tmp/s.xlsx /tmp/calc/s.xlsx            # fogli Mese, Anno, Confronto anni, Categoria
python3 -m http.server 8765 &  node tests/e2e.js http://127.0.0.1:8765/ /tmp/e2e   # richiede Playwright + Chrome
```

## Aggiornare il modello Excel

Se modifichi `build_foglio_spese_v3.py`, rigenera il modello vuoto e poi:

```bash
python3 tools/make_template.py "Expense Tracker.xlsx" template.js
```

e incrementa `VERSION` in `sw.js`, altrimenti i telefoni continuano a usare la copia in cache.


## Spese ricorrenti

In **Altro → Ricorrenti**: nome, importo, categoria e giorno del mese. Il movimento viene registrato
con la data del giorno scelto, all'inizio di ogni mese (alla prima apertura del mese; se non la apri per
mesi, all'apertura recupera tutti i mesi mancanti). Il 29, 30 e 31 nei mesi corti diventano l'ultimo giorno.
Eliminare una ricorrente non cancella i movimenti già registrati; un movimento ricorrente eliminato a mano non viene ricreato.

## Altre funzioni

- **Swipe**: a sinistra su un movimento per eliminarlo (con *Annulla*); nel grafico Andamento scorri tra tutti i mesi, tocca un mese per selezionarlo o scegli l'anno dal menu.
- **Ordine categorie**: in Altro → Categorie tocca *Ordina*, poi trascina la maniglia ≡ o usa le frecce ▲▼; la tendina del primo foglio e il foglio Excel seguono quest'ordine. Ogni categoria mantiene il suo colore.
- **Ricerca** (scheda Mese): testo libero su nota, categoria o importo (es. `12,50`) e filtro per categoria, in tutti i mesi.
- **Categorie**: nel menu sono ordinate per uso negli ultimi 90 giorni, con un colore (lo stesso del grafico); in fondo al menu si crea una nuova categoria.
- **Ricorrenti**: tocca per modificare; *Pausa/Riprendi* (alla ripresa non recupera i mesi in pausa); *Fino a* per una data di fine.
- **Import Revolut** (Altro → Importa estratto Revolut): CSV dell'estratto conto. Importo negativo = uscita, positivo = entrata,
  commissione sommata alle uscite. Partono deselezionate: righe non completate, valute diverse da EUR, ricariche/cambi,
  doppioni. La categoria proposta deriva da come hai classificato movimenti con la stessa descrizione.
