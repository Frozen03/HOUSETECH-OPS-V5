# LEG-09 · preverjanje na razvojni veji

20. decembra 2026 so bili uporabljeni lokalni sintetični podatki. Stanje pred LEG-10 je primerjano z izhodiščem `aee6585`.

| Ukaz | Rezultat | Opomba |
| --- | --- | --- |
| `python3 scripts/legal-accounting-check.py` | 33/33 | Ločen izračun z Decimal in ROUND_HALF_UP primerja pričakovanja in izhod Node po skupinah. Tuji primer mora ostati brez izračuna. |
| `node --test --test-concurrency=2 --test-reporter=tap tests/{bank-*,catalog-review-core,document-*,fin-*,finance-*,inbound-planning,legal-*,obr-*,onedrive-pdf-routing,payroll-*,pla-*,settlement*,search-01}.test.cjs` | 207/213 | Odprti so uvoz prejetih dokumentov, navigacija OBR-01, urejevalnik OBR-02, OneDrive in dva testa SEARCH-01. |
| `npm run test:integration` | 7/8 | Prejšnja skripta je kazala na manjkajočo datoteko. Zdaj izvede vse štiri datoteke z imenom *integration.test.cjs. Ostaja test vlog pri ekipah. |
| `CHROMIUM_PATH="$CHROMIUM_PATH" node --test --test-reporter=tap scripts/audit-sandbox.cjs` | 8/11 | Sistemski zaganjalnik je brez izvršne datoteke. Ponovitev z lokalnim Chromiumom @sparticuz je pokazala iste tri težave kot pred posegom. Manjkajo opozorilo o podvojeni vrstici, pravilen zagon nove plače in pričakovana omejitev NFC. |

V testu motorja je dodatnih 5.015 primerjav različnih osnov in parov postavk po režimu. Primerjava z neodvisnim izračunom preverja aritmetiko. Ne potrjuje upravičenosti do znižane stopnje ali pravilnosti dejanske izdaje.

## Odprta strokovna primerjava

Računovodja naj preveri primere v `server/legal/examples.json` z lastnim obračunom in navede vir, datum, primer, odstopanje ter odločitev. Preveri tudi pogoje za 76.a in 9,5 %, davčni dogodek avansa, dobropis, seštevek po stopnjah in predznak popravka. Za 5 %, oprostitve, tujino in uradno plačo mora do ločene potrditve ostati obvezni pregled. V repozitorij ne sodi poslovna dokumentacija. Zunanje potrditve ni bilo.
