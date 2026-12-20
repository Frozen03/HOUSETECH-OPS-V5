# AUD02 · Preizkusi ob začetku veje beta_vAi

Pregled z dne 20. 12. 2026 dopolnjuje [AUD01](AUD01.md). **Prednost ima ločitev lokalnih osnutkov ob menjavi uporabnika.** Po preklopu med testnima računoma Owner in CEO v istem brskalniku je bila v Financah vidna neshranjena opomba prejšnje osebe. To je bilo ponovljeno v lokalnem sandboxu. Ugotovitev se nanaša na preklop v sandboxu, obnašanje pri produkcijski prijavi ni preverjeno.

## Obseg in prevzem

- Koda je pri [8be686d](https://github.com/Frozen03/HOUSETECH-OPS-V5/commit/8be686dccb333f923fa08630e21380f46635c92c). Prvi commit pregleda [2666c42](https://github.com/Frozen03/HOUSETECH-OPS-V5/commit/2666c4254e72257cf4d8513cc7759ecff9068b5d) je dodal samo dokumentacijo. Nova preverjanja tečejo ločeno od običajnega ukaza npm in ne spreminjajo aplikacije.
- Renderjev sandbox je ob pregledu na GET `/sandbox/version` vrnil `8be686dccb333f923fa08630e21380f46635c92c`, `sandbox=true` in `storage=postgres`. Različica je potrjena za celotno izhodišče. Obeh revizijskih commitov nismo objavili na Renderju.
- [Matrika po fazah](AUD01.md) veže oznako, izvedbeni commit, datoteke, izid testne datoteke in nadaljnji scenarij. Za **vsako** vrstico velja, da je samostojni ročni prevzem uporabnika odprt. Za manjkajočo izvedbo je potrjeno le stanje izhodišča. Fizični NFC, ponudnik GPS, obračunska oziroma pravna potrditev ter meritve na gostovanju ostajajo odprti.
- Testni zagoni so uporabljali sintetične podatke. Dostop do oddaljenega sandboxa je bil omejen na različico. Preverjanja v brskalniku so tekla lokalno v začasni shrambi. Pri izhodišču GitHub ni vrnil statusov niti zagonov Actions za dogodek push.

## Rezultati

| Zagon | Skupaj | Uspešno | Neuspešno | Preskočeno |
|---|---:|---:|---:|---:|
| Starejša točka F9 [264e778](https://github.com/Frozen03/HOUSETECH-OPS-V5/commit/264e778cf8161319cd5e24676a3b8999c687460c), vseh 104 testnih datotek | 430 | 428 | 2 | 0 |
| Izhodišče, vzorec npm za 110 datotek .test.cjs | 453 | 433 | 20 | 0 |
| Izhodišče, vseh 111 datotek, prvi zagon | 454 | 434 | 20 | 0 |
| Izhodišče, vseh 111 datotek, ponovitev | 454 | 434 | 20 | 0 |
| Dodatni lokalni scenariji AUD02 | 8 | 4 | 4 | 0 |

Rezultati posameznih zagonov se prekrivajo. Dodatnih osem scenarijev se vodi ločeno. Širša zbirka vključuje tudi [preizkus neskladnih enot](../tests/material-review-unit-conflict.test.js), ki ga vzorec npm izpusti. Oba polna zagona sta imela enak seznam odstopanj, brez preklicanih testov in brez oznak TODO.

Stari [zapis F9](BETA_1_0_INTELLIGENCE_ROADMAP.md) je navajal 48 uspešnih in 11 blokiranih poskusov iz delnega prenosa. Imena vseh enajstih niso navedena. Na celotnem arhivu tedanjega in sedanjega commita so se zagnale vse obstoječe datoteke, tudi tiste z Express, JWT, XLSX, jsPDF, PGlite in načrtovalnikom ekip. Manjkajoče odvisnosti niso več ustavile zbirke. Prejšnjih enajstih poskusov ni mogoče poimensko izenačiti z uspešnimi testi.

## Osem ponovljivih scenarijev

[Samostojni preizkus](../scripts/audit-sandbox.cjs) pripravi novo začasno mapo, preveri oznako lokalnega sandboxa, zažene aplikacijo in po koncu zapre proces ter odstrani lastno mapo. Zahteve strani v brskalniku so omejene na ta lokalni naslov. Skripta ne sprejema naslova gostovane aplikacije. Če kateri pogoj ni izpolnjen, ukaz vrne kodo 1.

| Oznaka | Postopek in izid | Rezultat |
|---|---|---|
| KB-01, KB-02, F1 | Prazen opis je zavrnjen. Priprava kamer, EV in montaža žaluzij so ostale storitve. Neznana količina ali cena je ostala prazna, KNX in DALI sta alternativi. Analiza ni ustvarila dokumenta. | Uspešno |
| F4, F7 | Dve enaki vrstici za kamero sta ohranjeni. Opozorila omenjajo manjkajočo ceno in ujemanje v ceniku, možnega dvojnika ne označijo. | Neuspešno |
| FIN-F4 | Predračun iz 3 m LED traku in opcijskega napajalnika ima eno obvezno postavko. Po popravku na 4 m in ceno 12, shranjevanju ter ponovnem odprtju sta obe vrednosti ohranjeni. | Uspešno |
| OBR-01 | Plus na Računih odpre račun in na Obračunih odpre obračun z internim tipom internal. | Uspešno |
| PLA-01 | Po avansu prehod v Plačilne dokumente in klik na plus odpre prejšnji urejevalnik. Neposredna izbira Plačilna lista v izbirniku v ločenem preizkusu odpre pravi pogled. | Neuspešno |
| STAB01, CLOUD01 | Po osvežitvi se lokalna opomba pravilno obnovi lastniku, po menjavi uporabnika pa tudi CEO. Preveriti je treba še odjavo in predogled. | Neuspešno |
| VEH05 | Druga vrstica ima zastarelo pričakovano količino. Strežnik vrne 409 in obe stanji ostaneta 5. Računovodja, s.p. in TV ne dobijo dostopa do inventure. | Uspešno |
| NFC01, NFC02 | Pri pripravi NFC oznake je od osmih vlog odstopal vodja, ki je dobil 200 namesto 403. Ta preizkus ne zapisuje fizičnega čipa. Pravice do skeniranja, inventure in dnevnika so ločene. | Neuspešno |

### Kaj pregledati pri popravkih

1. **Osnutek** se v [Finance PRO](../web/finance.js) hrani pod skupnim ključem. [Preklop v sandboxu](../server/sandbox-auth.cjs) zamenja sejo. Preveri ločenost osnutka po uporabniku in podjetju, ohranitev osnutka istega uporabnika ter odstranitev zastarelega predogleda.
2. **Plačilni dokumenti** nimajo enake oznake vrste kot drugi zavihki. Preveri izbor pri funkcijah `contextualNewType` in `syncDocsAddButton` v [finance.js](../web/finance.js). Ponovi po vsaki vrsti dokumenta.
3. **Dvojnik** v [planned-quote.js](../server/planned-quote.js) naj se pokaže z izvorom obeh vrstic. Uporabnik lahko potrdi obe. Ne briši samodejno.
4. **Priprava oznake** v [server.js](../server/server.js) in [index.html](../web/index.html) mora slediti enakim pravilom. Pri spremembi preveri tudi branje, inventuro in dodajanje v dnevnik, da dovoljeni delovni postopki ostanejo dostopni.

## Kdaj se je pojavilo 20 neuspehov

Ponovitev istih 15 datotek z 90 testi na vseh devetih zaporednih commitih je pokazala naslednji potek. Na obeh skrajnih commitih je tekla celotna zbirka. Vmes so tekle samo te izbrane datoteke. Stolpec s prvim odstopanjem pove, kdaj je preizkus prvič padel v pregledanem razponu. Razlog je lahko tudi sprememba zahtev ali neustrezen testni model.

| Commit | Uspešni od 90 | Neuspešni od 90 | Prvič opažena odstopanja |
|---|---:|---:|---|
| [264e778](https://github.com/Frozen03/HOUSETECH-OPS-V5/commit/264e778cf8161319cd5e24676a3b8999c687460c) | 88 | 2 | Nalaganje računskih skript in potrditev uvoza že padeta na začetku. |
| [ff17414](https://github.com/Frozen03/HOUSETECH-OPS-V5/commit/ff17414e534ea926cac026132a152c817831ffdc) | 84 | 6 | Ponovno odprtje dokumenta, dva preizkusa datumov avansa in hramba starega izvirnika. |
| [c07c676](https://github.com/Frozen03/HOUSETECH-OPS-V5/commit/c07c6765d2c15590058238223f299dcba421e0b5) | 77 | 13 | Odsotnosti, dve preverjanji Managerja, tri preverjanja projektov in TV ter dostop vodje. |
| [6ac9ed0](https://github.com/Frozen03/HOUSETECH-OPS-V5/commit/6ac9ed02f573f3a6354b88fc3af1ef5bcca25699) | 77 | 13 | Brez dodatnega neuspeha v izboru. |
| [7bf939a](https://github.com/Frozen03/HOUSETECH-OPS-V5/commit/7bf939a9832320c44357de89b36c6191e127f385) | 76 | 14 | Brisanje osnutka brez izrecne potrditve. |
| [2819db9](https://github.com/Frozen03/HOUSETECH-OPS-V5/commit/2819db9300f7400464f05b060e10514fcff3892b) | 75 | 15 | Preverjanje povezave do sloga Managerja. |
| [3377ffc](https://github.com/Frozen03/HOUSETECH-OPS-V5/commit/3377ffc6f0b5ebeb012896d5404da9f011604d5d) | 71 | 19 | Dva navigacijska testa obračuna, urejevalnik in polja imenika za plače. |
| [fd3fc69](https://github.com/Frozen03/HOUSETECH-OPS-V5/commit/fd3fc6943499089c72c1b2a7a2ed3123bdc805a2) | 70 | 20 | Preverjanje starega imena funkcije iskalnika. |
| [8be686d](https://github.com/Frozen03/HOUSETECH-OPS-V5/commit/8be686dccb333f923fa08630e21380f46635c92c) | 70 | 20 | Brez dodatnega neuspeha v izboru. |

Vseh 104 testnih datotek iz F9 je v izhodišču nespremenjenih. Medtem je bilo dodanih sedem datotek s 24 uspešnimi testi. Pri testu uvoza je v starejši različici odpovedala druga trditev kot danes.

## Vseh 15 prizadetih testnih datotek

| Test | Padli | Kaj je bilo ugotovljeno in kaj preveriti |
|---|---:|---|
| [fin-f4-docflow](../tests/fin-f4-docflow.test.cjs) | 1 | Simulirani DOM nima iterabilne lastnosti grid.children. Pravi brskalnik je ohranil predračun. Ponovi še izvorni scenarij shranjenega dokumenta. |
| [finance-advance-paid-date](../tests/finance-advance-paid-date.test.cjs) | 2 | Ista prekinitev pred preverjanjem datuma. Pri novem avansu v brskalniku je datum prazen. Odloči, ali se sme predlagati današnji datum, in posebej preveri ohranitev že vnesenega datuma. |
| [finance-calc](../tests/finance-calc.test.cjs) | 1 | Iskanje dobesednega imena skripte ne upošteva oznake različice. V HTML je finance-calc.js pred finance.js. Preveri vrstni red po poti brez poizvedbe. |
| [inbound-planning](../tests/inbound-planning.test.cjs) | 1 | Preizkus išče povezan paket s cenami iz nabave. Trenutna pot prejetih računov takih postavk ne ustvari. Ohrani ločitev nabave in prodaje ter preveri preostale trditve o potrditvi in dvojnikih. |
| [leaves-panel](../tests/leaves-panel.test.cjs) | 1 | Simulirani pogled nima funkcije canApproveLeaves. Preveri dovoljene in zavrnjene vloge s sedanjo pravico. |
| [mgr-01-admin-ui](../tests/mgr-01-admin-ui.test.cjs) | 1 | Točno ujemanje naslova finance.css ne prepozna pripone z različico. Admin se odpre tudi pri širini 390 px. |
| [mgr-02-access-controls](../tests/mgr-02-access-controls.test.cjs) | 1 | Pri kombinaciji zaposlen in stare vloge TV je polje TV zaslon označeno. Preveri želeno pretvorbo pred naslednjim shranjevanjem uporabnika. |
| [mgr-04-compliance-ui](../tests/mgr-04-compliance-ui.test.cjs) | 1 | Preverjanje vrstnega reda skript uporablja stari naslov control.js. V brskalniku se Skladnost odpre. |
| [obr-01-navigation](../tests/obr-01-navigation.test.cjs) | 2 | Simulirano nalaganje Financ se ne dokonča. Kontekstualni plus za račun in obračun je v brskalniku uspel. Neznan zavihek ostaja odprt. |
| [obr-02-editor](../tests/obr-02-editor.test.cjs) | 1 | V simuliranem DOM manjka actions.append. Ponoviti je treba preizkus napačne cene in varnega izpisa. |
| [onedrive-pdf-routing](../tests/onedrive-pdf-routing.test.cjs) | 1 | Test pričakuje izbris starih kopij ob zagonu. Pot zdaj ohranja stare izvirnike. Ločeno preveri čiščenje začasnih prenosov ob napaki in trajnost arhiva. |
| [pla-02-mgr-03-payroll-settings](../tests/pla-02-mgr-03-payroll-settings.test.cjs) | 1 | Imenik vrača še suggestedEmployment. Potrdi dovoljeni nabor polj in nato ponovno preveri preostale omejitve dostopa. |
| [project-media](../tests/project-media.test.cjs) | 3 | Testi iščejo staro polje prioritete, točen vrstni red razširitve panela ter zapis časovnika TV. Preveri obnašanje zaslona in zahteve EVI-X02 do EVI-X04. |
| [search-01](../tests/search-01.test.cjs) | 2 | Test bere izsek neobstoječega imena funkcije. Drugi poskus brisanja brez potrditve dobi 400. Ohrani varovalko, preveri zavrnitev ter izrecno potrjeno brisanje. |
| [teams-integration](../tests/teams-integration.test.cjs) | 1 | Pričakovani identifikatorji odsotnosti pri vodji brez dovoljenja manjkajo. Pot vrača omejena polja. Preveri obe stanji pravice in drugo ekipo. |

### Dodatna preverjanja zunaj navedenih zbirk

- `npm run test:integration` in `npm run test:security` se končata z napako MODULE_NOT_FOUND. [package.json](../package.json) kaže na manjkajoči datoteki `tests/integration.cjs` in `tests/security.cjs`. Obstajajo posamezni integracijski in varnostni preizkusi med običajnimi datotekami. Ne moremo potrditi, da nadomeščajo manjkajoči opravili.
- [check-settlements.cjs](../scripts/check-settlements.cjs) se pri pričakovani izdaji ustavi z odgovorom 400 zaradi manjkajočega TRR izdajatelja v testnih podatkih. [check-finance-documents.cjs](../scripts/check-finance-documents.cjs) čaka na element linkedFolderNav, ki ga ni. V začasni kopiji je bil pri teh dveh skriptah za zagon nastavljen razpoložljivi Chromium namesto vgrajene izbire kanala. Izvirni skripti sta nespremenjeni.
- Ločen pregled je pri 1440 px odprl Evidenco, Finance, Uvoz in izvoz, Manager, administracijo, skladnost in plačne nastavitve. Pri 390 px sta imeli nadzorna plošča Financ in administracija širino dokumenta 390 px. To ne pokriva vseh pogledov ali naprav.
- TV je odprl prikaz s kontrolama za celozaslonski način in izhod, obenem je zahteva za osebni povzetek dobila 403. Lokalni sandbox brez nastavljene Google prijave je na GET `/auth/config` vrnil 503. Ta odziv ima neposredno razlago v [server.js](../server/server.js). O vzroku morebitnih napak 503 na Renderju iz tega ni mogoče sklepati.
- Preostali del referenčnega predračuna pokrivajo [potrditev in preklic sopomenk](../tests/confirmed-learning.test.cjs), [zavrnjeni davčni primeri](../tests/fin-f0-tax-integration.test.cjs) in [nedosegljiv AI](../tests/ai-unavailable.test.cjs). Ti preizkusi so uspeli. Še vedno manjka preizkus dveh podjetij v skupnem okolju.

## Ponovitev

Uporabljeni so bili Node.js 24.24.0, npm 11.21.3, Playwright 1.63.0 in Chromium 158.0.8127.0. Spodnje ukaze izvajaj ločeno iz korena projekta. Za zadnjega uporabi nameščeni Playwright Chromium ali nastavi `CHROMIUM_PATH` na izvedljivo datoteko lokalnega Chromiuma.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm test
node --test --test-concurrency=3 --test-reporter=tap tests/*.test.cjs tests/*.test.js
npm run test:integration
npm run test:security
node --check scripts/audit-sandbox.cjs
node --test --test-reporter=tap scripts/audit-sandbox.cjs
```

Za zgodovinsko primerjavo uporabi ločene izvlečke `git archive` navedenih commitov. Namesti odvisnosti po pripadajoči zaklepni datoteki. Vmesne revizije so uporabljale paket odvisnosti z enakima manifestoma kot pri enem od obeh polnih zagonov. Znotraj vsakega izvlečka ponovi naslednji izbor.

```sh
node --test --test-concurrency=3 --test-reporter=tap \
  tests/fin-f4-docflow.test.cjs tests/finance-advance-paid-date.test.cjs \
  tests/finance-calc.test.cjs tests/inbound-planning.test.cjs \
  tests/leaves-panel.test.cjs tests/mgr-01-admin-ui.test.cjs \
  tests/mgr-02-access-controls.test.cjs tests/mgr-04-compliance-ui.test.cjs \
  tests/obr-01-navigation.test.cjs tests/obr-02-editor.test.cjs \
  tests/onedrive-pdf-routing.test.cjs tests/pla-02-mgr-03-payroll-settings.test.cjs \
  tests/project-media.test.cjs tests/search-01.test.cjs tests/teams-integration.test.cjs
```

Naslednji korak v zaporedju v3 je STAB01. Po popravku naj se osnutek pri osvežitvi ohrani pravemu uporabniku, pri preklopu pa ne sme biti prikazan drugemu. Pred prevzemom ponovi polno zbirko in osem ločenih scenarijev ter zabeleži preostala odstopanja.
