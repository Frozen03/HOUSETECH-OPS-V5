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
