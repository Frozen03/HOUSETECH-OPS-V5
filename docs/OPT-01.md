# OPT-01 · Popis dejanskih poti

Izhodišče je `2eae01a3485d868deceb118fae8473e05401876d` na `beta_vAi`. Pregled je bil izveden v ločeni kopiji, v Node 22.18.0 na Windows z nameščenim Chromom. Ta faza doda popis, umetni CSV in preizkuse. Vedenje aplikacije, podatki podjetja in objava ostanejo nespremenjeni.

| Pot | Kaj preveriti |
|---|---|
| [Evidenca in Manager PRO](OPT-01-evidenca.md) | Prijava, vloge, mobilni vstopi, dnevnik, plan, projekti in nadzorna plošča |
| [Finance PRO](OPT-01-finance.md) | Dokumenti, obračuni, povezave do izvedbe, izpisi, plačila, iskanje in stare povezave |
| [Material in uvoz](OPT-01-material.md) | Posamezni artikel, zaloga, FIN-CLEAN, V5, cenik, pregled datotek, objava in povrnitev |

Popisi ločijo poti, ki so vidne v kodi, od rezultatov dejansko izvedenih testov. Pred odstranitvijo kandidata je treba preveriti enako vsebino obeh izhodov in dovoljenja. V tej fazi nismo odstranili nobene poti.

## Ponovitev z izmišljenimi podatki

V korenu projekta po `npm ci` zaženi spodnje ukaze. Za brskalniške preizkuse uporabi Playwright Chromium ali v `CHROMIUM_PATH` določi pot do lokalnega Chroma. Neobvezna spremenljivka `HT_SHOTS` določa mapo za posnetke izven repozitorija. Skripti sami pripravita začasni lokalni strežnik, preverita oznako peskovnika in omejita brskalnik na njegov naslov. Testna uporabnika sta Owner in zaposleni. Neposredni dostop zaposlenega do dokumentov in pregleda V5 je vrnil 403.

```sh
node --test --test-reporter=tap scripts/opt01-*.cjs
node --test tests/v5-storage.test.cjs tests/stab02.test.cjs tests/legal-company.test.cjs
node --test --test-reporter=tap ../housetech-codex/test/*.test.cjs
node --test --test-concurrency=2 tests/material-*.test.cjs tests/material-review-unit-conflict.test.js tests/kb-02-identity.test.cjs tests/review-core.test.cjs tests/f-intelligence.test.cjs tests/fin-clean.test.cjs tests/fin-x02-transfer.test.cjs tests/issued-document-import.test.cjs tests/import-review-draft.test.cjs tests/f-import.test.cjs tests/finance-access-roles.test.cjs tests/fin-x04-ubl.test.cjs tests/fin-x05-publication.test.cjs
node --test scripts/audit-sandbox.cjs
```

| Primer | Izmerjeno pri izhodišču | Pričakovanje za popravek |
|---|---|---|
| Finance PRO → Računi → + → Samodejna priprava, Testna hiša, oktober 2026 → Pripravi postavke → Uvozi dnevnike → Shrani osnutek | En dnevnik, prvi prikaz 62 €. V PUT in na disku sta nato vrstici 2 h × 31 € s `sourceJobId` in `sourceJobIds`. Po zagonu in novi prijavi je GET vrnil 124 €. Stari interni obračun je ostal enkrat. | OPT-03A mora ohraniti 62 € v obeh vrstnih redih in ob ponovitvi prenosa. |
| Finance PRO → Urejanje materiala → analiza → dozi −32 in 0 kos, cena 0,63 €, prešteto prazno ali 0 | Pregled v brskalniku je uspel. Obe neposredni potrditvi HTTP sta vrnili 400 pri preverjanju starega polja `qty`. Vsebina zaloge je ostala enaka. | MAT-01 mora ohraniti −32 brez premika ali nastaviti 0 z enim premikom +32. |
| V istem pregledu samo zalogovnik 100L BREZ IZM in 100 L brez izmenjevalnika | HTTP 400 pri združevanju, razlog `numeric`. Zalogovnik brez izolacije ni bil izbran. | MAT-02 naj omogoči ročno primerjavo in prepreči združitev z drugačno izvedbo. |
| Finance PRO → Uvoz / izvoz → Material brez spremembe zaloge → [material-pregled.csv](../tests/material-pregled.csv) | Vrnjen predlog 63, 185, 45 in šifra 125. Preneseni izvirnik je po bajtih enak vhodu. Zaloga se ni spremenila. Napačne cene niso bile potrjene. | IO-01 mora ohraniti 0,63 €, 1,85 €, 45 € in šifro 00125 od branja do izvoza. |

Obe namenski brskalniški skripti preverjata ciljno vedenje in na izhodišču namerno razkrijeta napake. Pri materialu sta potrditvi in ročno združevanje zahtevka HTTP po zagonu pregleda v vmesniku. Uvoz in shranjevanje osnutka potekata prek gumbov. V nobenem primeru ni bil poslan račun ali uporabljen pravi cenik.

## Shramba in obnova

V lokalni obliki `readJSON` in zagonski bralniki v `server/server.js` odprejo zbirke pod `DATA_DIR`. V načinu PostgreSQL `server/v5-storage.js` pri zagonu obnovi zrcalo iz `ht_collections` in `ht_records`. Za vsako od štirih finančnih zbirk je test v PGlite preveril vsebino rezervne kopije po imenu zbirke, nato obnovil lokalno prazno zrcalo in primerjal zapise po ponovnem zagonu povezave. Isti izvor v štirih različnih dokumentih sam po sebi ne dokazuje dvojne izdaje.

- `finance_docs.json` uporablja `items`, starejši `finance_settlements.json` uporablja `lines`. Ob zagonu se stare vrstice brez že prisotnega ID-ja predstavijo kot interni dokumenti.
- `finance_work_settlements.json` hrani obračun z `work` in `material`. `finance_settlement_editor.json` hrani ure in material v `hours` ter `materials`. Pri slednjem sta prodajna in nabavna vrednost različni.
- `GET /finance/v5/backup` za Owner/CEO s finančnim dostopom vrne zbirke PostgreSQL. V lokalnem načinu ta prenos ni na voljo. `scripts/recovery.cjs` izvaja ločeno obnovo brez HTTP v novo mapo in preveri popis, kontrolno vsoto, okolje ter podjetje. Povrnitev uskladitve materiala je ožja operacija.
- Preizkus PGlite je uspel, vključno z zavrnjenim zapisom, obnovo izvirnika in ponovno povezavo. Uporablja lokalni gonilnik s posnemanjem zaklepa. Delujoči zunanji PostgreSQL, produkcijska obnova, zunanje prijave, OneDrive, OCR in fizična oznaka NFC niso bili preizkušeni.

## Izhodiščne meritve

Pri dodatnih testih obnove in ločevanja podjetij je uspelo vseh 8. Peskovnik Windows je najprej preprečil izdelavo testne simbolne povezave. Ponovitev z dovoljenjem je preverila tudi zavrnitev te povezave.

- Testi iz paketa so dali 10 uspehov od 15. Odpovedali so MAT 01, 02, 06 in CSV 01, 02.
- Ciljni izbor v repozitoriju je dal 57 uspehov od 58, brez napak. Preizkus OCR je bil preskočen zaradi odsotnega Tesseracta.
- Pri `HT_MEMORY_PROFILE=1` je v `scripts/audit-sandbox.cjs` uspelo 38 od 39 preizkusov v 85,4 s. Vrh procesa strežnika je bil 206,1 MiB RSS in 94,1 MiB pomnilnika kopice. To je en zagon nabora, brez ločene meritve pomnilnika Chroma. Ponovljivi cikli sodijo v OPT-04.
- Odstopanje NFC je obstajalo že pred posegi. `GET /materials/:id/nfc` je vodji vrnil 200, preizkus NFC01/NFC02 pričakuje 403. Pred spremembo pravic je treba razjasniti nasprotje v pričakovanjih. V tej fazi se pravice ne spremenijo.
