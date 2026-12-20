# Strokovna baza in predlogi na beta_vAi

Izhodišče 20. 12. 2026 je `0a512d4fd5de8696243a9c53296f0785ed745203` na `beta_vAi`. Ob začetku je bila `beta_1.0` na `8be686d`. Vsi preizkusi uporabljajo sintetične podatke. Preizkusi v brskalniku uporabljajo začasno lokalno instanco in Chromium iz `@sparticuz/chromium`.

## KB-01

V `server/seeds/knowledge-housetech.json` in `server/knowledge-housetech.js` so strokovni izrazi, enote, faze, odvisnosti in tehnične razlike. Baza razlikuje oznake IP65 in IP67, moči 3,7 in 7,4 kW ter izvedbi UTP in FTP. Splošno ime serije ne določa modela. Pri nepodprtem paru je odgovor neznan. Predlog opozori na manjkajočo dolžino traku ali nejasno pripravo opreme brez samodejnega dodajanja. Vzorci niso potrjen katalog izdelkov ali projektantska presoja. Preverjanje baze ob nalaganju zavrne podvojene pare in neveljavne sklice.

Razširjeni primeri v `tests/kb-01-knowledge.test.cjs` so bili preverjeni z naslednjima ukazoma. Uspelo je 21/21 testov in 1/1 scenarij sandboxa.

```bash
node --test --test-concurrency=2 --test-reporter=tap tests/{kb-0*,intelligence-core,confirmed-learning}.test.cjs
CHROMIUM_PATH="$CHROMIUM_PATH" node --test --test-reporter=tap --test-name-pattern='KB-01' scripts/audit-sandbox.cjs
```

## KB-02

Izvirno besedilo in številka vrstice ostaneta ob predlogu in v osnutku. Števec x ali × se razlikuje od preseka kabla in oznak MP. Izrecni SKU, znamka ali model se preverijo skupaj z mersko enoto in tehničnimi lastnostmi. Podobni zadetki ostanejo možnosti brez prevzete cene. Predlagana in opcijska dela ostanejo ločena, alternative ohranijo svoje povezave in cene. Ponavljajoče se vrstice so označene in ostanejo v dokumentu. Ob urejanju naziva ali enote se stara avtomatska cena umakne. Prazen podatek in izrecno potrjena ničla sta ločena. Predhodno shranjenih ničel ni mogoče zanesljivo razločiti brez pregleda izvora.

**Datoteke** — `server/field-notes.js`, `server/knowledge-matching.js`, `scripts/audit-sandbox.cjs`, `server/catalog-review-core.js`, `server/issued-sales-learning.js`, `server/item-identity.js`, `server/material-review.js`, `server/planned-quote.js`, `server/server.js`, `server/v5-routes.js`, `tests/kb-02-identity.test.cjs`, `web/document-items.js`, `web/document-workflow.js`, `web/finance.css`, `web/finance.js`.

Uspelo je 95/95 testov in 3/3 preizkusi sandboxa. V brskalniku je preizkušen popravek količine in cene LED traku ter ponovno odpiranje shranjenega predračuna brez prištevanja opcijskega napajalnika.

```bash
node --test --test-concurrency=2 --test-reporter=tap tests/{kb-0*,confirmed-learning,intelligence-core,fin-alt*,fin-f4*,catalog-review-core,material-review,alternative-catalog-selection,worklist,v5}.test.cjs tests/material-review-unit-conflict.test.js tests/{issued-sales*,finance-calc,fin-f2*,document-*,legal-advisory}.test.cjs
CHROMIUM_PATH="$CHROMIUM_PATH" node --test --test-reporter=tap --test-name-pattern='KB-01|F4' scripts/audit-sandbox.cjs
```

## KB-03

Pri pripravi ponudbe ali predračuna odpri izvor pod nazivom postavke. Če med urejanjem izbereš drugo postavko iz cenika, lahko z gumbom **Zapomni si povezavo** potrdiš par nazivov. Izbira brez potrditve spremeni samo trenutno postavko. Ob naslednji analizi se cena prebere iz veljavnega cenika podjetja. Preklic je v Uvozu in izvozu pri potrjenih povezavah. Preklic ohrani že shranjene dokumente.

| Področje | Vir in omejitev |
| --- | --- |
| Splošna pravila | Enote, oblika števil in primerjava identitete. Manjkajoči podatki ne pomenijo samodejne potrditve. |
| Strokovna baza | Različica 2 za elektroinštalacije. Sopomenka je namig za iskanje. Za ceno je potrebna ujemajoča se identiteta ali aktivna potrjena povezava. |
| Podjetje | Strežnik poda trenutni cenik, material, potrjene povezave, popise, sestave in dovoljene dnevnike. Indeksi so lokalni posamezni analizi. Druga namestitev ne dobi teh podatkov. |
| Uvoz, material in cenik | Uvožena cena ostane predlog. Potrjeno ime lahko pokaže obstoječi artikel. Pred objavo se povezava preveri še enkrat. Pri zalogi sta pregled in združitev ločena koraka. |
| Dokumenti in PZI | Ročne načrtovane cene, tudi nič, imajo prednost. Izrecna alternativa in opcijska oprema nista dodatni obvezni postavki. Davčno presojo izvaja LEG. |
| Dnevniki in obračuni | Cene dela izvirajo iz storitev. Dejanske zgodovinske cene se ohranijo. Predlog za manjkajočo ceno materiala podjetja se pri obračunu prikaže posebej. Pri lastnem materialu delavca ga ni. |

**Datoteke** — `scripts/audit-sandbox.cjs`, `server/confirmed-learning.js`, `server/finance-catalog-clean.js`, `server/intelligence-core.js`, `server/knowledge-context.js`, `server/knowledge-matching.js`, `server/planned-quote.js`, `server/server.js`, `server/settlement-core.js`, `server/v5-core.js`, `server/v5-inbound-routes.js`, `server/v5-routes.js`, `tests/company-instance.cjs`, `tests/kb-03-context.test.cjs`, `tests/legal-company.test.cjs`, `web/document-items.js`, `web/finance.js`, `web/settlements.js`.

### Dokazi izolacije in pregled

- Dve začasni instanci z enakim uporabnikom in ID-jem artikla vrneta ločeni ceni 41 in 92. Po preklicu v prvi instanci nov predlog nima cene. Osnutek ostane pri 41 in druga instanca pri 92. Tuja seja, zamenjava podjetja, tuj zapis in dostop zaposlenega do finančne analize so zavrnjeni.
- V brskalniku je bila preizkušena ročna izbira iz cenika. Preklic dialoga ni ustvaril povezave. Potrditev je vplivala na naslednji predlog, menjava merske enote je umaknila ceno in preklic pravila je ustavil njegovo nadaljnjo uporabo.
- Brez samodejnega učenja iz shranjevanja osnutka. Neaktivni artikli, spremenjena identiteta in preklicana pravila ne dajo samodejne cene. Pri spremembah tehničnih podatkov je treba pregledati povezave in ponoviti predogled čiščenja cenika.
- Velja način iz [LEG-10](LEG-10.md) z enim podjetjem na namestitev in ločenimi shrambami. Pri označeni namestitvi se skupni vzorčni poslovni ceniki ne naložijo. Obstoječa namestitev brez oznake ostane enopodjetniška. Skupna večnajemniška baza, produkcijska objava in zunanji AI niso bili del izvedbe. Preizkušeni so sintetični scenariji, brez dejanskega predračuna stranke.

### Ukazi za ponovitev

```bash
node --test --test-concurrency=2 --test-reporter=tap tests/kb-*.test.cjs
node --test --test-concurrency=2 --test-reporter=tap tests/{kb-0*,fin-clean,legal-company,settlement*,v5-operations,payroll-archive-sales-bank,confirmed-learning,intelligence-core,fin-alt*,fin-f4*,catalog-review-core,material-review,alternative-catalog-selection,worklist,v5}.test.cjs tests/material-review-unit-conflict.test.js tests/{finance-calc,fin-f2*,document-*,legal-advisory}.test.cjs
node --test --test-concurrency=2 --test-reporter=tap tests/*.test.cjs tests/*.test.js
CHROMIUM_PATH="$CHROMIUM_PATH" node --test --test-reporter=tap scripts/audit-sandbox.cjs
git diff --check 0a512d4
```

| Izbor | Izhodišče LEG-AUD | Po KB-03 |
| --- | ---: | ---: |
| Samo KB | — | 24/24 |
| Širši ciljni izbor | — | 131/131 |
| Celotna zbirka | 463/476 | 475/488 |
| Brskalnik in lokalni API | 8/11 | 10/12 |

Izbori se prekrivajo. Celotna zbirka in sandbox sta končala s kodo 1. Primerjava neuspešnih testov po imenih z [LEG-AUD](LEG-AUD.md) ni pokazala novih neuspehov. Noben test ni bil preskočen. Prej neuspešen scenarij F4 za dvojnike je zdaj uspešen. Dodan je preizkus učenja in preklica v brskalniku.

Preostalih 13 neuspehov v celotni zbirki se nanaša na prejem dokumentov, OneDrive, odsotnosti, administracijo, ekipe, OBR-01, OBR-02, PLAN-2, EVI-E4, EVI-TV2 in SEARCH-01. V brskalniku ostajata neuspešna PLA-01 za novo plačo in omejitev priprave oznak NFC za vlogo vodje. Preverjanje na gostujočem strežniku ni bilo izvedeno.
