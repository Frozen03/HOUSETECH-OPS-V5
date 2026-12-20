# Inteligenca aplikacije na beta_vAi

## F0 · Pregled 20. 12. 2026

Izhodišče je `ba9c236` po STAB02, LEG in KB. Razpored sledi sklopu Inteligenca aplikacije iz načrta beta 1.0 v3. Stare oznake FIN-F za posamezne poslovne module imajo ločeno zgodovino. Finančne odločitve ostajajo v modulih LEG. Globalno iskanje ostaja ločen načrt.

| Del | Vstop v aplikacijo in klic | Stanje ter preizkus |
|---|---|---|
| F1–F2 | web/v5.js in web/document-workflow.js → /finance/v5/document-plan, /catalog/review, /materials/review in /journal-analysis → server/intelligence-core.js, review-core.js | Šest lokalnih analiz, različne oblike napak. Preveri izvor, prazne zneske, nedovoljene vrstice, popuste in obvezno potrditev v dejanskih poteh. |
| F3–F4 | web/inbound.js → /finance/v5/imports/batches/:id/draft in /apply. web/finance.js, document-items.js in document-workflow.js → /document-plan in /quote-document | Osebni osnutki v inbound-workspace.json. Preveri zavrnitev brez spremembe vira, razlike, obnovo, ročno urejanje, podvojeno kamero, alternative, dnevnik in nedosegljiv AI. |
| F5 | server/material-review.js → /materials/group in /materials/apply, server/server.js | Revizija in predlogi v v5-workspace.json. Preveri predogled, enote, model, zneske in nespremenjene zgodovinske dnevnike. |
| F6-01–03 | web/Finance.html, inbound.js → /finance/v5/imports/workspace, /local, /analyze, /batches/:id/original/:rowId → server/v5-inbound-routes.js, bounded-zip.js, invoice-pdf-layout.js | Paketi in izvirniki že obstajajo. Manjkajo enotna zgodovina s filtri, preverjanje notranjosti XLSX, račun XML in jasen postopek za skene. Preveri pravice, omejitve, tuj račun in neprepoznana polja. |
| F6-04–06 | /imports/apply → issued-document-import.js, server.js in v5-storage.js. /exports/documents in /exports/excel → server/document-export.js in web/document-export.js | Zgoščena vrednost in številka sta na voljo. Ločeni zapisi dokumentov in paketa zahtevajo preverjanje prekinitve in obnove. Primerjaj imena in vsebino obeh izvozov, omejitev 20 PDF ter sled dejanskih dogodkov. |
| F7 | /finance/bank/import in /commit, /finance/work-settlements/preview, /finance/v5/pzi → bank-match.js, server.js in v5-routes.js | Preveri enotne napake, vir, neodločen izid in dokaz za ujemanje. |
| F8 | /finance/v5/learning/aliases in /:id/revoke → knowledge-context.js, v5-workspace.json | KB že uporablja potrjene izraze. Preveri sled popravka, razveljavitev, dve podjetji in nespremenjen DDV. |
| F9 | tests, scripts/audit-sandbox.cjs in /sandbox/version | Primerjaj vse teste, lokalni sandbox, pravice, porabo pomnilnika in dosegljivo različico Render. |

Osnovni vzorec `node --test tests/{intelligence-core,review-core,material-review,import-review-draft,document-export,issued-document-import,bounded-zip}.test.cjs` je uspel 19/19. Ob prevzemu je bilo uspešnih 475/488 v celotni zbirki in 10/12 v lokalnem brskalniku. Uporabljeni so samo sintetični primeri. Natančne datoteke in ukazi po sklopih so v zgodovini `git log --reverse --name-only ba9c236..HEAD`.

## Spremembe in dokazi po sklopih

Pregledi so potekali z umetnimi podatki in lokalnim izvajalnikom. Števila v tabeli opisujejo preizkuse ob dokončanju posameznega sklopa. Nekateri preizkusi se ponavljajo v več sklopih.

| Sklop in commit | Sprememba | Ciljni preizkusi |
|---|---|---|
| F0 · ebab94e | Pregled poti in izhodišča po KB | 19/19 |
| F1 · 92a662f | Skupen predlog z virom, stopnjo pregleda, opozorili in zahtevo za potrditev. Obstoječi odjemalci obdržijo uporabno besedilo napake. | 13/13 |
| F2 · ea559bd | Strežniški pregled postavk, partnerjev, cenika, zaloge, zneskov, enot in popustov. Prazna cena se razlikuje od izrecno vnesene ničle. Davčne odločitve ostanejo v LEG. | 32/32 |
| F3 · fea5545 | V Finance PRO uporabnik primerja vir s predlogom, popravi podatke, nadaljuje osebni osnutek, zavrne ali potrdi vrstico. | 1/1 Chromium |
| F4 · efe80e0 | Samodejna priprava, ročna pot, cenik, dnevniki in izvor cene. Opcijske postavke zahtevajo ločeno izbiro. Ročne spremembe ostanejo v osnutku. | 29/29 in 4/4 v brskalniku |
| F5 · a65989f | Pred združitvijo pregled identitete, modela, enote, količin in cen. Nezdružljive vrstice ostanejo ločene. Preverjena je ohranitev zgodovinske porabe. | 25/25 |
| F6-01 · 56b1ef7 | Uvoz in izvoz s filtri po vrsti, stanju, datumu in osnutkih. Dostop do izvirnika se preveri na strežniku. | 2/2 v sandboxu |
| F6-02 · c965276 | Preverjanje PDF, ovojnice XML, vsebine XLSX, poti in velikosti arhivov pred obdelavo. | 20/20 in 5/5 v sandboxu |
| F6-03 · d7b6598 | UBL in večjezični računi, izdajatelj, celotna številka, datumi, postavke, davek in ločen preostanek za plačilo. Lokalni OCR za skene. Nabavne postavke ostanejo zunaj učenja prodajnega cenika. | 19/19, med njimi slikovni račun in nemški naslovi |
| F6-04 · 0ca8054 | Uvoz dokumenta, povezav in odločitve v istem zapisu transakcije. Dnevnik za obnovo lokalnih datotek. Preverjanje izvirnika in dvojnikov. | 19/19 in 1/1 prek API z dvema sočasnima pregledovalcema |
| F6-05 · 06b668e | Izvoz ZIP in Excel uporablja skupna pravila izbire in imenovanja. Pri enakih imenih se doda zaporedna številka. | 12/12 in 1/1 prek API. F9 preveri tudi dejanski prenos v brskalniku. |
| F6-06 · b8ba73f | Zabeleženi so čas, uporabnik, napake, delna potrditev in nadaljevanje. Ločena dogodka za pripravo izvoza in sestavo v brskalniku. | 23/23 in 5/5 v sandboxu |
| F7 · 0e3b0ef | Bančna povezava zahteva isti predogled in pregledovalca. Nejasno ujemanje ostane odprto. Obračuni in PZI dobijo izvor in napake v skupnem pregledu. | 55/55 |
| F8 · 8dc417a | Znanje podjetja hrani samo potrjene povezave z virom in avtorjem. Zamenjava in preklic ohranita sled. Učenje ne sme prepisati davkov, cen in plačil. | 28/28 in 2/2 v sandboxu |

## F9 · Regresija in obnova

V lokalnem Chromiumu je preizkus iz 14 vrstic terenskih zapiskov ustvaril 13 osnovnih in eno opcijsko postavko. Shranjeni osnutek je ohranil vse vire. Tudi ob tipkarski napaki pri predpripravi polnilnice aplikacija prepozna storitev. Možna ponovitev brez količine sproži opozorilo. Zapisov v različnih sklopih ali z dodatnim opisom aplikacija na tej podlagi ne združi. Ločen scenarij preverja spremembo cene in količine, ponovno odprtje ter naknadno dodajanje opcije. Testi vključujejo tudi pripravo za kamere, nedoločeni model, dolžino LED, žaluzije, izbiro KNX ali DALI in manjkajoče cene.

Preizkus prenosa je odkril napačen dostop do števila PDF po sestavi ZIP. Prikaz števila dokumentov in obravnava napake ob zapisu zgodovine sta popravljena. Prenos je preverjen z odpiranjem ZIP in primerjavo vsebine s sintetičnim izvirnikom. Zgodovina lahko potrdi sestavo izvoza v brskalniku. Shranjevanja na uporabnikov disk ne more potrditi.

Na PostgreSQL se novi lokalno naloženi izvirniki računov PDF oziroma XML shranijo v isti transakciji kot uvozni paket. Ob zagonu se preveri SHA-256 in manjkajoča datoteka se obnovi. Preizkus PGlite je uspel po odstranitvi lokalne kopije. Preizkušeni sta tudi prekinitev lokalnega zapisovanja in ponovitev potrditve. Stare datoteke ostanejo na obstoječih lokacijah. Samodejnega prenosa zgodovinskih datotek v bazo ni. Pred menjavo diska je zanje še vedno potrebna kopija. OneDrive ohrani oddaljeni sklic, začasna kopija se odstrani.

### Ponovitev

Izvedi v ločenem delovnem okolju z odvisnostmi projekta. Za brskalnik je potreben Chromium, dostopen prek spremenljivke `CHROMIUM_PATH`. Izbirni test skeniranega računa potrebuje Tesseract.

```sh
node --test --test-concurrency=2 --test-reporter=tap tests/*.test.cjs
node --test --test-reporter=tap tests/*.test.js
node --test --test-concurrency=2 tests/{intelligence-core,kb-01-knowledge,kb-02-identity,kb-03-context,f-intelligence,f-import,material-review,review-core,import-review-draft,issued-document-import,bounded-zip,document-export,fin-f5-bank,bank-camt,document-preparation}.test.cjs tests/material-review-unit-conflict.test.js
npm run test:security
HT_MEMORY_PROFILE=1 node --test --test-reporter=tap scripts/audit-sandbox.cjs
node --expose-gc scripts/profile-stab01.cjs
git diff --check ba9c236..HEAD
git log --reverse --name-only ba9c236..HEAD
```

### Rezultati

| Preverjanje | Uspešno | Opomba |
|---|---|---|
| Ciljni sklop F in KB | 64/64 | Vključuje tudi preizkus neskladnih merskih enot v datoteki JS. |
| Varnostni sklop | 50/50 | Ukaz je prej kazal na manjkajočo datoteko. Zdaj izvaja teste pravic, shrambe, uvoza, ločevanja podjetij in sandboxa. |
| Node.js 24.24.0 | 492/503 | 491/502 CJS in 1/1 JS. Izhodiščni zbirki so dodani preizkusi F. |
| Lokalni sandbox s Chromiumom in API | 18/20 | Vsi novi preizkusi so uspeli. |

V primerjavi z izhodiščem ni novih neuspešnih testov. Pri dveh prejšnjih testih smo posodobili pričakovano vedenje. Test vhodnih računov zdaj zahteva ohranitev nabavnega podatka brez prenosa v prodajni cenik. Test OneDrive zahteva izbris začasnih datotek in ohranitev starih shranjenih izvirnikov.

Enajst predhodnih napak v zbirki Node zajema dopuste, dva primera Manager PRO, OBR-01 in OBR-02, PLAN-2, EVI-E4, EVI-TV2, dva primera SEARCH-01 in pravice ekip. V Chromiumu ostajata odprta PLA-01 pri prehodu iz avansa na plače in NFC01/02, kjer lahko tudi vodja prek API pripravi oznako. Preizkus OBR-01 v Chromiumu je uspel. Pred produkcijo je treba odprte napake ločeno obravnavati. Globalno iskanje ostaja v fazi načrta do potrditve.

### Meritve in omejitve

- V lokalnem sandboxu so štirje odjemalci opravili 40 analiz. Mediana je bila 18 ms, 95. percentil 34 ms. Med celotnim preizkusom je bila največja izmerjena vrednost RSS strežnika 225,3 MiB in kopice JavaScript 72 MiB. Med meritvijo so tekli tudi drugi testi.
- Ločeno profiliranje 100.000 sintetičnih vnosov FURS je izmerilo največ 86,4 MiB RSS in 11,1 MiB kopice. Pri ZIP s štirimi datotekami po 2 MiB sta bili vrednosti 79,3 MiB in 10,7 MiB.
- Render je na javni poti `/sandbox/version` pred objavo poročal o `ba9c236`, sandboxu in PostgreSQL. Za preverjanje zasebnih dnevnikov in porabe pomnilnika gostujoče storitve ni bilo dostopa. Zgornje meritve veljajo za lokalno okolje.
- Vhodni ZIP ima omejitev 12 MiB, 30 vnosov in 24 MiB po razširitvi. Posamezna datoteka ima omejitev 8 MiB, prejeti XML UBL Invoice 2 pa 4 MiB. Prejeti račun v drugi valuti zahteva ločeno obravnavo. Samodejnega preračunavanja v EUR ni.
- OCR se izvaja lokalno za skene do treh strani ob nameščenem Tesseractu, s časovno omejitvijo 45 sekund. Razpoložljivost OCR na Renderju ni potrjena. Ob neuspehu ostane ročni pregled.
- ZIP za prenos vsebuje največ 20 PDF in do 24 MiB, Excel do 2.000 dokumentov. Pregled zgodovine prikaže zadnjih 200 dogodkov.
- Bančni predogled velja do 30 minut za istega pregledovalca v istem procesu. V pomnilniku je največ 128 potrdil pregleda. Po ponovnem zagonu ali spremembi podatkov je potreben nov pregled.
- Preizkušeni sta bili ločeni namestitvi podjetij. Delovanje v eni skupni večnajemniški podatkovni bazi ostaja nepreverjeno. Shramba predvideva en proces za zapisovanje.
