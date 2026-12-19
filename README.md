# O3 practice build: visit report by voice

A working rehearsal for the hackathon, not the final tool. A staff member presses one button, says one sentence about the visit, and the page fills in the administrative visit record. Speech is recognised on this computer by a local Whisper model, so no audio and no spoken text leaves the machine and no key is needed. Saved visits stay in a file on this computer. The one thing that can leave it is the summary e-mail, and only after someone has set that up and a person presses the button.

Everything in it is practice data. Do not enter real patients.

## Run

| Do | How |
|---|---|
| Use the tool | Double-click `run.cmd`. The model loads in about 10 seconds, then the page opens at `http://127.0.0.1:8765`. Closing the window stops it. |
| Run without a graphics card | `run.cmd --device cpu` takes about 9 seconds per sentence. `run.cmd --device cpu --model small` takes about 2.5 seconds and makes more mistakes. |
| Run the tests | `node --test` (16 tests of the rules) and `python test_server.py` (9 tests of the visit store, the caller check and the e-mail; no speech model needed, no real mail sent) |
| Check one recording | `.venv\Scripts\python server.py --check <audio file>` prints the text and the time |
| Check the page in a real browser | The check saves a visit, so give it a server of its own with an empty file: `.venv\Scripts\python server.py --port 8766 --db <new file>`. Then `npm i --no-save puppeteer-core` and `node page-check.mjs <empty folder> [48 kHz wav]` (34 checks). The wav is played as the microphone. |
| Turn on the summary e-mail | See "The summary e-mail" below. Off until then. |

`run.cmd` expects Python 3.10 (`py -3.10`), because on this laptop that install holds PyTorch and with it the graphics-card libraries. On another computer, change that line. With no usable graphics card the server falls back to the processor by itself (checked by hiding the card).

## The summary e-mail

Off by default. It is on when the server finds these environment variables at start. The window then prints `Summary e-mail: on, to <address>`.

| Variable | Holds |
|---|---|
| `O3_SMTP_HOST` | The mail server, for example `smtp.gmail.com` |
| `O3_SMTP_PORT` | Optional, 587 if left out |
| `O3_SMTP_USER` | The account that sends |
| `O3_SMTP_PASSWORD` | Its password. For Gmail this is an app password, not the normal one. |
| `O3_MAIL_FROM` | Optional sender address, the user if left out |
| `O3_MAIL_TO` | The one address that receives the summary |

In a command window, before starting:

```
set O3_SMTP_HOST=smtp.example.com
set O3_SMTP_USER=someone@example.com
set O3_SMTP_PASSWORD=...
set O3_MAIL_TO=office@example.com
run.cmd
```

- The recipient is fixed here. The page has no address box, so a summary cannot go to a mistyped address.
- The page shows the address and asks before it sends. The message holds what the summary page shows: the totals per staff member and the list of visits of that month, with patient numbers. It goes through the mail service you set, outside this computer.
- The password is sent only over an encrypted connection whose certificate was checked. With an account set, a mail server that offers no encryption gets neither the password nor the message.
- Only port 587 with STARTTLS is supported. A server that wants port 465 will not work.
- The password is read from the environment and never written to a file by this build. Do not put it in a file inside this folder.
- No real mail account was tried. The tests and the browser check send to a fake mail server on this computer.

## Files

| File | Holds |
|---|---|
| `config.js` | Everything the care team provides: staff, visit types, localities, required fields, the questions, the list of fields filled in by hand, and the two limits behind the warnings |
| `extract.js` | Sentence to form fields by rules, short replies, the worked-out third of start, end and length, the warnings, the monthly summary |
| `extract.test.js` | Tests for the rules |
| `server.py` | The local server. Serves the page, transcribes recordings, keeps the saved visits and sends the summary e-mail. |
| `test_server.py` | Tests for the visit store and the e-mail |
| `visits.db` | The saved visits, made at first start. Form fields only. Delete the file to start empty. |
| `index.html` | The page |
| `run.cmd` | Starts the server and opens the page |
| `page-check.mjs` | Browser check used during the rehearsal |
| `models/large-v3-turbo/` | The speech model, 1.6 GB. If the folder is missing, the first start downloads it. |
| `.venv/` | Python packages, 200 MB. Safe to delete: `run.cmd` builds it again, which needs internet. |

## Real and placeholder

**Real:** the measurements below, and the rule from the brief that the assistant never fills in medical or regulated fields and points the staff to complete them by hand.

**Placeholder:** everything in `config.js`. Staff names, visit types, localities, required fields and the list of manual fields are guesses. Replace them with the care team's own visit form and list of manual fields. Every sentence and every recording used here was made up.

## How it works

1. The browser records the sentence and sends it to `server.py` on the same computer.
2. Whisper (`large-v3-turbo`) writes it down in Romanian. A voice filter removes silence first, so an empty recording gives no text. The localities and visit types from `config.js` are passed as a hint.
3. `extract.js` reads the fields with rules: patient number, day, start and end, length, visit type, locality, kilometres, colleague. Number words become digits. Of start, end and length, the missing one is worked out from the other two.
4. If a required field is missing, the assistant asks for it, one question at a time. A short reply such as "patruzeci de minute" fills it.
5. The staff member checks the form, corrects anything by keyboard and saves. A typed value is never overwritten by a later sentence.
6. Values that do not fit get a warning under the form: a length that contradicts the two times, a visit of less than 1 minute or more than 4 hours, a day more than 31 days back or a moment in the future, and a visit to the same patient at the same day and hour that this staff member already saved. A warning never blocks saving. The two limits are in `config.js`.
7. The visit is saved by `server.py` into `visits.db` on this computer, so every browser on this computer shows the same visits.
8. The summary page shows visits, time and kilometres for each staff member and month. "Tipărește / PDF" opens the browser's print dialog for the view that is open, without the buttons; "Save as PDF" there gives the PDF. With e-mail set up, "Trimite rezumatul pe e-mail" sends the same tables to the fixed address.

**The medical boundary.** The form has no medical field, and the rules can only write the nine fields above, so a medical detail has nowhere to go. When the sentence contains a medical word, the page shows a reminder to write it by hand in the patient's file. The sentence stays in the text box until the visit is saved or reset. Only the form fields are stored, in `visits.db`, and the server refuses a record that carries anything else. The sentence and the recording are never stored, and the server keeps no log of what was said.

**Where the warnings, the stored history, printing and e-mail come from.** They were added on 18 December after reading another team's speech-to-form project, which had a history, a PDF, e-mail and, on one branch, warnings. Its way of repairing recognition errors with a language model was not taken over.

**Why rules and not a language model.** Both were measured on the same sentences. A local 7-billion-parameter model got 71% of the fields right, no sentence completely right, and needed 21 seconds per sentence on this laptop. The rules got every field right on the written sentences, answer at once, and cannot invent a value. The price is that the rules only know the phrasings they were written for.

## Measured

All recordings are synthetic: two Romanian computer voices, each sentence clean and with background talkers at two levels. Real voices, accents and phone microphones will do worse.

**Speech engines**, first set of 72 clips, then the fields the rules read from each transcript:

| Engine | Fields right | Sentences fully right | Time per sentence |
|---|---|---|---|
| Whisper large-v3, local | 488 of 492, 99.2% | 68 of 72 | 5.4 s |
| **Whisper large-v3-turbo, local (used)** | 484 of 492, 98.4% | 67 of 72 | 2.8 s |
| Chrome's recognition (audio goes to Google) | 478 of 492, 97.2% | 61 of 72 | streams |
| Whisper medium, local | 468 of 492, 95.1% | 53 of 72 | 2.9 s |
| Whisper small, local | 451 of 492, 91.7% | 49 of 72 | 1.2 s |

The rules were tuned on Whisper's spellings, which costs Chrome a little here. Sentences average 8.6 seconds of audio.

**The whole chain with the app's settings** (turbo, voice filter, hint):

| Sentences | Fields right | Fully right | Wrong value | Left empty |
|---|---|---|---|---|
| Written, both sets (24) | 165 of 165 | 24 of 24 | 0 | 0 |
| First set, spoken (72 clips). The rules were written against this set. | 485 of 492, 98.6% | 67 of 72 | 1 | 6 |
| Second set, spoken (72 clips), first run. These sentences were written before the rules and not looked at until this run. | 458 of 498, 92.0% | 44 of 72 | 12 | 28 |
| Second set after fixing the rules. No longer an unseen test. | 485 of 498, 97.4% | 63 of 72 | 2 | 11 |

The third row is the honest estimate for new phrasings: about 9 fields in 10 right at the first try, and of the misses about a third are wrong values and the rest are left empty. The page asks about an empty required field. A wrong value has to be caught by the person reading the form, unless it contradicts another value or the calendar, which the warnings catch. How many of the wrong values in these sets the warnings would have caught was not measured.

**Speed on this laptop** (i7-9850H, Quadro T1000 with 4 GB):

| What | Time |
|---|---|
| Model load at start | 10 s |
| One sentence on the graphics card | median 2.7 s, 95th percentile 2.8 s |
| One sentence through the browser, button to filled form | 2.9 s (one measurement, 7.5 s of speech) |
| One sentence on the processor only | 9.2 s |
| `small` model on the processor only | 2.5 s, and 52 of 56 fields against 54 of 56 on the same 8 quiet clips |

**Other checks:** on nine odd recordings (silence, hiss, hum, a thump, clipped, reversed and very quiet speech) the hint text never came back as a transcript. The server refuses calls from other websites, junk and oversized uploads, and serves only the three page files.

**Checks added on 18 December:** 16 rule tests, 8 server tests and 34 browser checks pass in headless Chrome 159, and 11 checks in headless Firefox 162. Covered: each kind of warning shows and goes away again; a saved visit reaches the file with form fields only; a record carrying a sentence is refused; a visit that the earlier version kept in the browser moves to the file; delete works; the print view hides the controls and Chrome makes a PDF of the summary; with e-mail on, the page's button delivered the summary to a fake mail server; with a user name set and no encryption offered, no password and no message were sent.

## Limits

- It runs on one computer and has no login. The server only listens on that computer, and browsers give the microphone only to pages on https or localhost. A phone can reach it through a private https proxy on the same computer, with that proxy's host name passed as `--also-host <name>`. Everyone who can reach that address can read, add and delete visits, so never put it on the open internet.
- The text appears after the sentence ends, not while speaking.
- The rules know the phrasings they were written for. Expect new misses with real staff and plan time on the day to add their phrasings.
- Some recognition mistakes look like valid values. "14.14" was heard once for "14.40". The warnings do not catch that one: only a person reading the form can.
- The warning limits (4 hours, 31 days) are guesses. Ask the home-care team what is usual.
- The patient is a number. Names were left out on purpose: they are personal data, and how well the recognition spells them was not tested.
- Checked in Chrome 159 and Firefox 162. In Firefox the month box on the summary page is a plain text field (`2026-12`).
- The date and time boxes follow the browser's language. In an English Chrome or Firefox they show 12/17/2026 and 02:45 PM. A Chrome started with `--lang=ro` and its own profile shows 17.12.2026 and 14:45 (checked). Setting Chrome's display language to Romanian should do the same (not checked).
- Visits are stored in one file on one computer, without a password and without encryption. Anyone who can open the folder can read it. There is no spreadsheet export.
- Printing gives the open view: the summary of a month, or the record being filled in. A saved visit cannot be opened again as a record.
- In Firefox only the print button itself was checked, not the printed sheet.
- The e-mail was not tried with a real mail account, and it has no attachment: the tables are in the message.
- The Romanian wording of the page was not reviewed by a native editor.
- Setting up on a computer without PyTorch was not tested.

## Draft guide for the care team

In Romanian, to finish on the day once the real form is in.

> **Ghid pe scurt**
>
> 1. Porniți `run.cmd` și așteptați să se deschidă pagina. Durează câteva secunde.
> 2. Alegeți-vă numele la „Cine sunteți”.
> 3. Apăsați butonul rotund și spuneți într-o propoziție la cine ați fost, când și cât a durat. De exemplu: „Am fost la pacientul 14 azi, de la zece la zece patruzeci și cinci, vizită de rutină.” Apăsați din nou când ați terminat.
> 4. Dacă lipsește ceva, asistentul întreabă. Răspundeți pe scurt, cu vocea sau în scris.
> 5. Verificați câmpurile. Orice câmp se poate corecta cu tastatura. Dacă apare un avertisment roșu sub fișă, ceva nu se potrivește, de exemplu durata cu orele: corectați, sau salvați dacă este totuși bine.
> 6. Apăsați „Salvează vizita”.
> 7. Datele medicale nu se trec aici. Se completează de mână, în fișa pacientului.
> 8. Pagina „Rezumat” arată vizitele, timpul și kilometrii fiecărui coleg, pe luni. „Tipărește / PDF” o tipărește sau o salvează ca PDF.
> 9. Dacă e-mailul a fost configurat, „Trimite rezumatul pe e-mail” trimite rezumatul lunii la adresa stabilită. Pagina arată adresa și întreabă înainte.
> 10. Vocea este transcrisă pe acest calculator. Nu se salvează și nu pleacă nicăieri. Vizitele se păstrează pe acest calculator.
