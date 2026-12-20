# STAB02 in LEG · zaključni pregled na beta_vAi

Pregled z dne 20. 12. 2026 zajema spremembe od `aee6585f705e32d12ef31bff7839038dbb8cc8c4` do commita s tem poročilom. Na zahtevo lastnika je cilj samo `beta_vAi`. Ob preverjanju je bila `beta_1.0` na `8be686dccb333f923fa08630e21380f46635c92c`. Uporabljeni so bili začasne lokalne shrambe, sintetični podatki, Node 24.24.0, PGlite in Chromium. Produkcijski podatki, migracija gostovanja in zunanji AI niso bili del izvedbe.

**Odločitev za produkcijo ostaja odprta.** Vseh 152 ciljnih testov je uspelo. V celotni zbirki ostaja 13 neuspelih testov in v brskalniku trije. Vsi so bili neuspešni že v izhodišču. Potrebna sta neodvisni strokovni pregled in ponovitev na ločeni namestitvi ciljnega okolja.

## Dokazi po korakih

Za vsak rezultat v tabeli je bil ob ustreznem commitu uporabljen ukaz `node --test --test-concurrency=2 --test-reporter=tap` z navedenimi datotekami v Bashu. Skupine se prekrivajo. Rezultati se zato ne seštevajo.

| Faza in commit | Kaj preverja | Datoteke testov | Uspeli / vsi |
| --- | --- | --- | --- |
| [STAB02](STAB02.md) · [f6e4013](https://github.com/Frozen03/HOUSETECH-OPS-V5/commit/f6e401369b231a0fae34df7a3857fe161abe42a6) | Obnova v prazno shrambo, poškodovana kopija, prekinitev transakcije, zaščita sandboxa in ponovna migracija zgodovine količin | `tests/{stab02,v5-storage,infra-lock1-advisory-lock,sandbox,journal-migration}.test.cjs` | 32/32 |
| LEG-01 · [74361d3](https://github.com/Frozen03/HOUSETECH-OPS-V5/commit/74361d39b5d056bd9ad0f501b33eec6a791151fe) | Shema registra, veljavnost in prednost virov, podvojeni ID, neposredna izbira pravila ob konfliktu in neznana država | `tests/legal-{engine,jurisdictions}.test.cjs` | 22/22 |
| LEG-02 · [96c84c3](https://github.com/Frozen03/HOUSETECH-OPS-V5/commit/96c84c3e94ae51cbc674a3b55ff1d52b9bc99db6) | Naslov vira, člen, datum preverjanja in stanje pravil. Nezadostno podprta pravila ostanejo v pregledu | `tests/legal-{engine,jurisdictions,advisory,snapshot,integration}.test.cjs` | 40/40 |
| LEG-03 · [5113ea5](https://github.com/Frozen03/HOUSETECH-OPS-V5/commit/5113ea566258cc3c711a4d220fc1fe62fd6fc840) | Ločena režim in stopnja, pogoji pri stanovanjih in programiranju, datum avansa, dobropisi in prihodnje leto | `tests/legal-*.test.cjs` | 67/67 |
| LEG-04 · [966ffdc](https://github.com/Frozen03/HOUSETECH-OPS-V5/commit/966ffdce5415ff6d4b1dd22e83ba0b82f304a6e4) | 33 primerov s pričakovanji, tudi mešani režimi, negativni zneski, polovica centa in zavrnjeni primeri | `tests/legal-{engine,examples}.test.cjs` | 23/23 |
| LEG-05 · [e3c1de3](https://github.com/Frozen03/HOUSETECH-OPS-V5/commit/e3c1de366a7dafa9e4af3e657f1189d3c72481c1) | Lokalno iskanje po izbranih odlomkih in povzetkih, citati in opozorila pri načrtu dokumenta ter uvozu | `tests/legal-*.test.cjs tests/{review-core,fin-f0-tax-integration}.test.cjs` | 73/73 |
| LEG-06 · [ec1bdfa](https://github.com/Frozen03/HOUSETECH-OPS-V5/commit/ec1bdfa6f257275d37e88575bfe803139e204cc1) | Obvezno strežniško preverjanje, centi in popusti, 76.a, avansi, sklici, omejitve načinov plačila, predogled in ohranitev izdanega PDF | `tests/{legal-*,fin-f*,finance-*}.test.cjs` | 135/135 |
| LEG-07 · [582379a](https://github.com/Frozen03/HOUSETECH-OPS-V5/commit/582379a0e18bbf21e125b029b0c8f99e4deaea8d) | Potrjene odsotnosti znotraj obdobja in oseb, zgodovinski datumi, pravice, informativni obračuni ter blokada uradne izdaje plač | `tests/{legal-payroll*,payroll-*,*payroll-settings,settlement*,legal-jurisdictions}.test.cjs` | 39/39 |
| [LEG-08](LEG-08.md) · [29f544c](https://github.com/Frozen03/HOUSETECH-OPS-V5/commit/29f544c5a9dc62409d32e011c0202fa00d92ad00) | Različica, tabela, dogodek, razčlenitev DDV in kontrolna vsota v posnetku. Zaznava poškodb in preverjanje starejših posnetkov | `tests/{legal-*,mgr-04-compliance-ui,fin-f3-advances,finance-numbering}.test.cjs` | 93/93 |
| [LEG-09](LEG-09.md) · [2c587eb](https://github.com/Frozen03/HOUSETECH-OPS-V5/commit/2c587eb6171d73c9eb7fd813268e376113975a51) | 5.015 dodatnih primerjav zneskov. Ločeni finančni, integracijski in brskalniški zagoni so v povezanem poročilu | `tests/legal-engine.test.cjs` | 20/20 |
| [LEG-10](LEG-10.md) · [32b1bdc](https://github.com/Frozen03/HOUSETECH-OPS-V5/commit/32b1bdc89f8c13e3dfa46a1737a6394c4ca7ce4e) | Dve ločeni instanci, zamenjava sej, ločene shrambe in obnova, neodvisnost jezika, valute ter pristojnosti. Pri testu zaklepa se čas meri po inicializaciji PGlite | `tests/{legal-*,stab02,v5-storage,infra-lock1-advisory-lock,fin-f0-*,finance-numbering,settlement*,*payroll*,mgr-04-*}.test.cjs` | 135/135 |
| LEG-AUD · ta commit | Manjkajoča polja pri izdaji, neusklajeni sklici, zaščita zunanjih referenc, podatki UPN iz posnetka, izvirni račun na dobropisu, davčne osnove na PDF in ohranitev oštevilčenja pri zavrnitvi | `tests/{legal-*,fin-f*,finance-*,upn-*}.test.cjs` | 152/152 |

## Kaj je mogoče potrditi

Ukaz `node scripts/legal-review.cjs aee6585` se je zaključil uspešno. Paket `SI-2026.2` ima šest novih in dvanajst spremenjenih vnosov. Kontrolna vsota ustreza zapisu v Git.

```text
ab5a3217855bd376f1e2268ea24770e18c4e93ef5709c850f8c15cf863d1e7ce
```

[Register](../server/legal/si-2026.json) vsebuje 18 vnosov. Devet jih ima stanje `approved`, devet `draft`. Stanja so tehnične oznake. [Lokalni viri](../server/legal/sources/si-2026.json) vsebujejo izbrane odlomke in označene povzetke. Celotne zbirke uradnih dokumentov ni v repozitoriju. Ob spremembah je treba preveriti izvirnike. Analiza poda priporočilo in vir. Odločitev o izdaji sprejme strežniška validacija po [tabeli pravil](../server/legal/decisions-si.json). Potrditev izdaje pravil poteka ločeno v Git. Samodejnega vklopa prek uporabniškega vmesnika ni.

Ukaz `python3 scripts/legal-accounting-check.py` je neodvisno z Decimal ponovil [33 primerov](../server/legal/examples.json). Izidi so se ujemali po skupinah in skupaj. Računovodja primerov še ni potrdil. Pri 5 %, oprostitvah, tujini, nepotrjenih obdobjih vključno z 2027, uradnih plačah in gotovinskem oziroma kartičnem potrjevanju je treba ohraniti omejitve. Za zamudne obresti samodejni obračun brez potrjene stopnje ostane izključen. Izolacija podjetij je preverjena pri ločenih namestitvah. Skupna večnajemniška baza ni bila preverjena.

## Primerjava z izhodiščem

| Preizkus | Pred STAB02 | Po LEG-AUD | Novi neuspehi po imenih testov |
| --- | --- | --- | --- |
| `node --test --test-concurrency=2 --test-reporter=tap tests/*.test.cjs tests/*.test.js` | 441/458 | 463/476 | 0 |
| `CHROMIUM_PATH="$CHROMIUM_PATH" node --test --test-reporter=tap scripts/audit-sandbox.cjs` | 8/11 | 8/11 | 0 |

Oba zaključna zagona sta se zaradi spodnjih težav končala s kodo 1. Preskočenih testov ni bilo. V Chromiumu je bila uporabljena izvršna datoteka iz `@sparticuz/chromium`. Pri LEG-09 je širši finančni izbor dosegel 207/213 in `npm run test:integration` 7/8. Neuspešen integracijski test ekip je zajet tudi v celotni zbirki. Štirje prej neuspešni testi so zdaj uspešni. Pokrivajo ponovno odpiranje dokumenta, datuma novega in shranjenega avansa ter pravice in prikrivanje podatkov v API za plače.

| Odprto v celotni zbirki | Število |
| --- | ---: |
| Potrditev prejetih paketov in čiščenje izvlečkov OneDrive | 2 |
| Filtri odsotnosti in API za ekipe | 2 |
| Postavitev administracije v Manager PRO in nekdanje nastavitve TV ter 2FA | 2 |
| OBR-01 in OBR-02, odpiranje urejevalnika in prikaz napačne cene | 2 |
| PLAN-2, EVI-E4 in EVI-TV2 | 3 |
| SEARCH-01, iskanje in osveževanje indeksa | 2 |

V brskalniku je treba posebej razrešiti opozorilo o podvojeni postavki F4, začetek nove plače brez predhodnega avansa PLA-01 in omejitev priprave NFC na Owner ter CEO. Pred uvedbo ponovi te tri scenarije z različnimi vlogami. Pri obnovi na gostovanju preveri še zunanjo hrambo priponk, prazen ciljni PostgreSQL, ponoven zagon in povrnitev po postopku STAB02. Pregled pravil ter primerjava z računovodstvom sledita navodilom LEG-08 in LEG-09.

## Spremenjene datoteke po fazah

Seznam za posamezen commit je ponovljiv z ukazom `git diff-tree --no-commit-id --name-only -r SHA`.

| Faza | Datoteke |
| --- | --- |
| STAB02 | `docs/STAB02.md`, `scripts/recovery.cjs`, `scripts/sandbox-init.cjs`, `server/v5-storage.js`, `tests/stab02.test.cjs` |
| LEG-01 | `server/legal/registry.js`, `tests/legal-engine.test.cjs` |
| LEG-02 | `server/legal/advisory.js`, `server/legal/registry.js`, `server/legal/si-2026.json`, `tests/legal-advisory.test.cjs`, `tests/legal-engine.test.cjs` |
| LEG-03 | `server/legal/decisions-si.json`, `server/legal/document-check.js`, `server/legal/engine.js`, `server/legal/examples.json`, `tests/legal-engine.test.cjs` |
| LEG-04 | `server/legal/examples.json`, `tests/legal-examples.test.cjs` |
| LEG-05 | `server/legal/advisory.js`, `server/legal/sources/si-2026.json`, `server/review-core.js`, `server/v5-inbound-routes.js`, `server/v5-routes.js`, `tests/legal-advisory.test.cjs`, `web/document-workflow.js`, `web/finance-legal-ui.js`, `web/inbound.js` |
| LEG-06 | `server/finance-pdf.js`, `server/legal/document-check.js`, `server/server.js`, `server/v5-core.js`, `server/v5-routes.js`, `tests/fin-f1-pdf-qr.test.cjs`, `tests/fin-f2-fields-validation.test.cjs`, `tests/fin-f3-advances.test.cjs`, `tests/finance-advance-paid-date.test.cjs`, `tests/finance-calc.test.cjs`, `tests/finance-numbering.test.cjs`, `tests/legal-document-check.test.cjs`, `web/docflow/document-preview.js`, `web/finance-calc.js`, `web/finance-legal-ui.js`, `web/finance.js` |
| LEG-07 | `server/legal/payroll-review.js`, `server/payroll-settings.js`, `server/settlement-core.js`, `tests/legal-payroll-review.test.cjs`, `web/manager-payroll.js` |
| LEG-08 | `docs/LEG-08.md`, `scripts/legal-review.cjs`, `server/finance-pdf.js`, `server/legal/advisory.js`, `server/legal/canonical.js`, `server/legal/document-check.js`, `server/legal/engine.js`, `server/legal/release-si.json`, `server/legal/release.js`, `server/legal/si-2026.json`, `server/legal/snapshot.js`, `server/server.js`, `tests/legal-snapshot.test.cjs`, `web/manager-compliance.js` |
| LEG-09 | `docs/LEG-09.md`, `package.json`, `scripts/legal-accounting-check.py`, `tests/legal-engine.test.cjs` |
| LEG-10 | `docs/LEG-10.md`, `scripts/recovery.cjs`, `server/legal/advisory.js`, `server/legal/company.js`, `server/legal/document-check.js`, `server/legal/engine.js`, `server/legal/payroll-review.js`, `server/legal/registry.js`, `server/legal/snapshot.js`, `server/payroll-settings.js`, `server/server.js`, `server/v5-core.js`, `server/v5-routes.js`, `server/v5-storage.js`, `tests/infra-lock1-advisory-lock.test.cjs`, `tests/legal-company.test.cjs`, `tests/legal-document-check.test.cjs` |
| LEG-AUD | `docs/BETA_1_0_INTELLIGENCE_ROADMAP.md`, `docs/LEG-AUD.md`, `server/finance-pdf.js`, `server/legal/document-check.js`, `server/legal/snapshot.js`, `server/server.js`, `tests/fin-f1-pdf-qr.test.cjs`, `tests/finance-calc.test.cjs`, `tests/finance-numbering.test.cjs`, `tests/legal-company.test.cjs`, `tests/legal-document-check.test.cjs`, `tests/legal-integration.test.cjs`, `tests/legal-issue-fixture.cjs`, `tests/legal-snapshot.test.cjs`, `web/finance-calc.js`, `web/finance-legal-ui.js`, `web/finance.js` |
