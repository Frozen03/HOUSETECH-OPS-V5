# Finance PRO na beta_vAi

Izhodišče je `c8001c4` po F9. Vzorec pred spremembami je prestal 116/116 testov. Predloge in dejanske izdaje preverjamo ločeno s sintetičnimi podatki v izolirani shrambi. Seznam datotek in identifikatorjev je dostopen z `git log --reverse --name-only c8001c4..HEAD`.

## FIN-F0 · Davčni pregled in sklic

V Dokumentih pod DDV je sprotna povratna informacija za sklic. Prepozen odziv predhodnega samodejnega pregleda ne sme nadomestiti novega. V nastavitvah dokumentov ni več polja za mesečni pribitek. Pri sklicu SI00 ostajajo omejitve modela in izrecni SI99 ostaja brez vsebine. Davčne odločitve ostanejo v LEG. Omejitev samodejnega pribitka je pravilo aplikacije. Izrecen mesečni pribitek v plačilni predlogi ali opombah zahteva popravek pred izdajo. Prosto besedilo ni nadomestilo za pravno presojo.

Pregled virov 20. 12. 2026 zajema [ZDDV-1, 33., 41., 76.a in 82. člen](https://pisrs.si/pregledPredpisa?id=ZAKO4701), [pravilnik, 139. člen](https://pisrs.si/pregledPredpisa?id=PRAV7542), [ZPOMZO-1A](https://www.uradni-list.si/glasilo-uradni-list-rs/vsebina/2006-01-4492) in [pravila ZBS](https://www.zbs-giz.si/wp-content/uploads/2023/12/Pravila-za-oblikovanje-in-uporabo-standardiziranih-referenc-pri-opravljanju-placilnih-storitev-verzija-1.4.pdf). Stopnje zamudnih obresti nismo vpisali.

`node --test --test-concurrency=2 tests/{fin-f0-tax-integration,finance-calc,legal-document-check,upn-qr,fin-f2-fields-validation,finance-advance-paid-date,fin-f4-docflow}.test.cjs` je uspel 60/60. `node --test --test-name-pattern=FIN-F0 scripts/audit-sandbox.cjs` je uspel 1/1. Za brskalniške teste nastavi CHROMIUM_PATH na lokalni Chromium.

## FIN-F1 · PDF, sklic in predplačilo

Na novem predračunu ali ob izrecnem urejanju se znesek in sklic shranita ob izdaji. Privzeti sklic predračuna dobi pripono -1, avans ima -2. Ročni sklic ostane. Polje Predplačilo je neobvezno. Pri 122 EUR in 30 % je na QR 36,60 EUR, brez vnosa 122 EUR. Predogled osnutka bere trenutni obrazec, izdani dokument odpre shranjeni PDF. Dolge tabele prestavijo celo vrstico, kadar se ta lahko prikaže na naslednji strani.

`node --test tests/{fin-f1-pdf-qr,upn-qr,finance-calc,fin-f3-advances,finance-numbering,legal-snapshot,fin-f4-docflow}.test.cjs` je uspel 63/63 in Chromium FIN-F1 1/1. Z neodvisnim čitalnikom ZXing-C++ 3.2.2 smo pri trikratni povečavi izrisa PyMuPDF prebrali tri PDF s po 50 postavkami in tremi stranmi. Transakcij ni bilo. Preverjeni so bili zneski 122 / 36,60 / 122 EUR, TRR in trije različni sklici. Poljubna lastna besedila o rezervaciji naročila zahtevajo pregled uporabnika.

## FIN-F2 · Roki, polja in osnutek

Rok uporablja koledarske dni, tudi nič. Ročno nastavljen datum ima prednost. Privzeti PDF pokaže datum zapadlosti. Napačen datum, neveljaven razpon storitve, prazen znesek in neveljaven odstotek zahtevajo popravek. Predplačilo se zaokroži na cent z decimalnim izračunom. Gumb za osnutek pri novem dokumentu ohrani osnutek tudi po ročni izbiri stanja Izdano. Shranjeni izdani dokumenti ostanejo zaščiteni.

`node --test tests/{fin-f2-fields-validation,fin-f0-tax-integration,fin-f1-pdf-qr,fin-f4-docflow,finance-calc,finance-numbering,finance-advance-paid-date,fin-f3-advances,legal-document-check}.test.cjs` je uspel 70/70. Chromium FIN-F2 je uspešno preveril nič dni, prehod v naslednje leto, ročni rok in nepopoln osnutek brez številke.

## FIN-F3 · Avansi

`server/server.js` in `server/v5-core.js` preverita podlago, datume in vsote plačanih avansov. Urejevalnik v `web/Finance.html`, `finance.js`, `finance.css` in `document-*.js` pokaže plačano, razpoložljivo ter zaključek po številki avansa. Sprememba izbire razveljavi odbitek. Izvorne vrstice ostanejo v podatkih za davčno razčlenitev.

Preverjeno z `node --test tests/{fin-f3-advances,finance-advance-paid-date,fin-f2-fields-validation,fin-f4-docflow,fin-f1-pdf-qr,v5,legal-document-check,finance-calc,document-preparation}.test.cjs` (70/70) in `scripts/audit-sandbox.cjs` FIN-F3 (1/1). Pri 122 € in plačilih 36,60 € ter 24,40 € ostane 61 € tudi po ponovnem odprtju. Potrditev plačila ostaja ročna.

## FIN-F4 · Tok dokumentov

`web/finance.js` prilagodi gumb + odprti vrsti dokumenta. V Plačah odpre pripravo obračuna za izbrani mesec z obstoječim preverjanjem pravic. `web/obracun-editor.js` pokaže način obračuna, `web/Finance.html` osveži skripti. Popravljena preizkusa OBR-01 in OBR-02 preverita ločenost internega obračuna od prodajnega osnutka ter dejanski vnos obdobja.

`node --test tests/{fin-f4-docflow,finance-quick-workflows,obr-0*,payroll-*,finance-advance-paid-date,document-preparation}.test.cjs tests/{fin-f3-advances,finance-advance-paid-date,fin-f2-fields-validation,fin-f4-docflow,fin-f1-pdf-qr,v5,legal-document-check,finance-calc,document-preparation}.test.cjs` 96/96. `scripts/audit-sandbox.cjs` FIN-F4, OBR-01, PLA-01 3/3. Preverjeni so prenos samodejnega predloga, ročne spremembe, ponovno odprtje ter gumb + v šestih zavihkih in Plačah. Brez sprememb izračuna plač.

## FIN-F5 · Banka

`server/bank-duplicates.js` in `server/server.js` preverita uvoz ob predogledu in potrditvi. Enak bančni ID na istem računu se preskoči. Če ID manjka, je ob enakem datumu, smeri, računu, partnerju, sklicu, znesku, valuti in zaporedju možna ročna potrditev ločenega plačila v `web/finance.js` in `Finance.html`. Brez primerljivih dokazov sistem ne združuje po znesku. `server/bank-match.js` uporabi tudi samodejni sklic doma izdanega računa.

`node --test tests/{fin-f5-bank,bank-*,payroll-archive-sales-bank,f-intelligence,finance-quick-workflows}.test.cjs` 27/27 in `scripts/audit-sandbox.cjs` FIN-F5 1/1. Ponovni uvoz, manjkajoč ID, ročna potrditev in različna ID-ja. Stanja še naprej temeljijo na izpisku.

## FIN-CLEAN · Čiščenje kataloga

V `web/Finance.html` in `web/finance.js` izbira po imenu in enoti nadomesti prepisovanje ID. Predogled navede količino, število osnutkov in nedotaknjenih izdanih zapisov. `server/finance-catalog-clean.js` in `server/server.js` zaznata zastarele odobritve in zavrneta ponovni prenos. Povrnitev zadnje kopije po osvežitvi zahteva nespremenjen katalog, zalogo in dokumente. Stare kopije brez dokazljivega stanja zahtevajo ročni pregled. `server/import-transaction.js` omogoča skupno obnovo izvirne vsebine. Dnevniki niso cilj zapisovanja.

`node --test tests/{fin-clean,kb-03-context,f-import,alternative-catalog-selection,catalog-review-core}.test.cjs` 25/25, `scripts/audit-sandbox.cjs` FIN-CLEAN 1/1. Uveljavitev, ohranitev izdanih dokumentov in povrnitev so preverjene samo na začasnih testnih podatkih.

## FIN-X01 · Uvoz izdanih dokumentov

`server/issued-document-import.js`, `server/v5-inbound-routes.js` in `server/server.js` ločijo številčne serije od zunanjih oznak ter pred pripenjanjem preverijo tudi datum, osnovo in DDV. `web/inbound.js` in `web/Finance.html` pokažeta rezultat obdelave in potrjeno številko v paketu. Uvoz ne izda novega dokumenta. Predlogi prodajnih cen ostanejo v ločenem pregledu.

`node --test tests/{issued-document-import,f-import,finance-numbering,import-review-draft,f-intelligence}.test.cjs` 28/28. `scripts/audit-sandbox.cjs` FIN-X01 in F6-05 2/2. Uvoz 052/2024, zaznava 52/2024, naslednja 053/2024, izvoz enakega PDF, nespremenjen cenik. Posebne zunanje oznake se ohranijo.

## FIN-X02 · Uvoz in izvoz seznamov

`server/transfer-workbook.js`, `v5-documents.js`, `v5-inbound-routes.js`, `server.js` in `import-original.js` povežejo izvoz Excel s pregledom strank, materiala in cenika ter s hrambo izvirnika CSV/XLS/XLSX. `web/Finance.html` in `web/inbound.js` dodata izbiro materiala in izvoze ob obstoječih CSV ter izvozih dokumentov. Pregled poteka po posameznih zapisih. Pri ZIP je izvirnik posamezna razpakirana datoteka. Zaloga je v izvozu informativna, uvoz je ne prepiše. Excel je omejen na 5000 vrstic.

`node --test tests/{f-import,import-review-draft,catalog-review-core,customer-register,inbound-planning,issued-document-import,fin-x02-transfer}.test.cjs` 31/31. `scripts/audit-sandbox.cjs` FIN-X02 in F6-01/04/05/06 5/5. Preverjeni so pravice, zaporedna potrditev dveh postavk, ohranitev šifre, prenos izvirnika in obnova iz shranjenih bajtov.

## FIN-X03 · Tuja valuta

`server/receipt-fx.js`, `bank-match.js`, `server.js`, `import-review-draft.js`, `review-core.js`, `v5-inbound-routes.js` in `web/finance-fx.js` ločijo izvirne zneske, potrjen zgodovinski tečaj, knjigovodsko vrednost, dejansko plačilo in provizijo. `web/Finance.html`, `inbound.js` in `finance.js` pokažejo izračun, dokaze ujemanja in ročno potrditev celotnega odliva v EUR. Pozitivna razlika pomeni višje plačilo brez provizije. Podprta je provizija v istem odlivu. Delna plačila in samodejni prevzem tečaja niso vključeni.

Način kotacije v enotah valute za 1 EUR je preverjen pri [Banki Slovenije](https://www.bsi.si/sl/statistika/devizni-tecaji) in [ECB](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html). Datum in vir potrdi uporabnik. Testni tečaj 1,125 ni trditev o tečaju na dan primera. Izračun je namenjen uskladitvi plačila, davčna presoja ostane ločena.

`node --test tests/{fin-x03-fx,fin-f5-bank,f-import,import-review-draft,f-intelligence,review-core,bank-*}.test.cjs` 33/33. `scripts/audit-sandbox.cjs` FIN-X03, FIN-F5 in F6-04 3/3. Za 10,35 USD dobimo 9,20 EUR, odliv 9,29 EUR in razliko 0,09 EUR oziroma 0,05 EUR pri vključeni proviziji 0,04 EUR.

## FIN-X04 · E-računi

Pregled 20. 12. 2026 po [ZIERDED](https://www.uradni-list.si/glasilo-uradni-list-rs/vsebina/2025-01-3032) in [pojasnilu Ministrstva za finance](https://www.gov.si/novice/2025-10-23-drzavni-zbor-sprejel-zakon-o-izmenjavi-elektronskih-racunov-in-drugih-elektronskih-dokumentov/). Za medsebojne domače dobave poslovnih subjektov se zakon začne uporabljati 1. 1. 2028. Za 4. poglavje velja 1. 4. 2027, za vzpostavitev seznama ponudnikov e-poti 1. 10. 2027. Posebne obveznosti za proračunske uporabnike se presojajo ločeno. Zakon predvideva e-SLOG, predpisane evropske sintakse in po predhodnem dogovoru tudi druge mednarodno uveljavljene standarde. [Evropska komisija](https://ec.europa.eu/digital-building-blocks/sites/spaces/DIGITAL/pages/467108934/Required%2Bsyntaxes) med sintaksami EN 16931 navaja UBL 2.1 in CII.

`web/Finance.html` in `finance.js` dodata prenos XML iz seznama računov. `server/server.js` preveri pravice in posnetek izdaje. `ubl-invoice.js` uporabi `upn-qr.js` in izdane zneske. `invoice-analysis.js` preveri strukturo, valute, obvezna polja in vsote, pri označenem profilu tudi postavke in razčlenitev. Podprt je omejen izvoz slovenskih računov v EUR z zaračunanim DDV, brez avansnih odbitkov. Brez pošiljanja, podpisa, izvoza e-SLOG ali celovite validacije XSD in Schematron. Pred uporabo na e-poti je potrebna preverba profila prejemnika.

`node --test tests/{fin-x04-ubl,f-import,fin-x03-fx,fin-f1-pdf-qr,legal-snapshot,finance-numbering,upn-qr}.test.cjs` 42/42, `scripts/audit-sandbox.cjs` FIN-X04, FIN-X03 in F6-04 3/3. Preizkušeni so popust, več stopenj DDV, napačna vsota, podvojeni elementi, dovoljenja in ponovni uvoz XML.

## FIN-X05 · Ciljni artikel in inventura

`web/Finance.html` in `v5.js` v Urejanju materiala in cenika ponudita izbiro cilja ter njegove cene. `server/material-review.js` in `v5-routes.js` preverita izbiro v potrjeni skupini. Prazen vnos ohrani vsoto, nič se zabeleži kot izrecna inventura. `server/material-publication.js` in `server.js` skupaj shranita spremembe in kopijo, ohranita prejšnje ID, povezave in zapis inventurnega popravka. Obnovitev zadnje uskladitve je možna do naslednjih sprememb povezanih podatkov, tudi dnevnikov ali računov. Zgodovinskih količin v dnevnikih ne spreminja.

`node --test tests/{material-*,fin-clean,kb-03-context,f-intelligence,review-core,fin-x05-publication}.test.cjs tests/material-review-unit-conflict.test.js` 32/32. `scripts/audit-sandbox.cjs` FIN-X05 1/1. Drugi artikel je izbran kot cilj, 3 + 4 kos je usklajenih na nič, povrnitev vrne obe izvorni stanji in ID-ja. Preverjeni tudi zavrnjena tuja izbira, omejitve dostopa in zavrnitev zastarele povrnitve. `npm run test:security` 50/50.
