# STAB01 · Stabilnost seje in omejitve uvoza

**20. 12. 2026 · beta_vAi** · Izhodišče [fbf8fd6](https://github.com/Frozen03/HOUSETECH-OPS-V5/commit/fbf8fd60894d38b8d809697e7a5f9a3cf936f128) po [AUD02](AUD02.md). Veja beta_1.0 je bila pri 8be686d. Koda je preverjena lokalno. Meritev na gostovanju in uporabniški prevzem ostajata odprta.

## Spremembe in dokazi

| Področje | Izvedba | Preizkus |
|---|---|---|
| Računi in osnutki | Potrjena seja določi ključ po uporabniku in po identifikatorju podjetja, kadar ga strežnik pošlje. Ob preklopu se odprti zavihki osvežijo. Vrnitev na račun obnovi njegov osnutek. Potrjena odjava iz Financ odstrani njegov trenutni lokalni osnutek. | [audit-sandbox.cjs](../scripts/audit-sandbox.cjs) preskusi Owner → CEO → Owner, Evidenco, Finance, Manager, odjavo in obnovitev s piškotkom. [stab01.test.cjs](../tests/stab01.test.cjs) preveri ločene ključe in zastarelo prijavo. |
| Predogled | Stari skupni predogled se odstrani. Shranjeni dokument se prebere po ID s strežnika. Urejevalnik pripravi neposredni predogled iz trenutnega obrazca. | Test preveri odstranitev stare kopije. Za ročni prevzem odpri predogled, zamenjaj račun v drugem zavihku in preveri, da se prejšnji predogled zapre. Pri nedosegljivem ID se drug dokument ne sme prikazati. |
| HTTP 503 | Branje seje in stanja 2FA se ponovi enkrat po 600 ms. Ob ponovni napaki je na voljo ročni ponovni poskus. Pisalnih zahtev ta mehanizem ne ponavlja. | V Chromiumu sta prehodna in vztrajna napaka 503 pri branju seje ohranili prijavo. Ob 503 pri shranjevanju je bila poslana ena zahteva PUT. Po vrnitvi se je lokalna opomba obnovila. |
| 2FA | Stanje in dostop do financ upoštevata isti piškotek ali glavo. Nova prijava odstrani prejšnji finančni piškotek. | Ločena lokalna instanca z vključeno 2FA preveri zavrnitev napačne kode, uspešno potrditev, ponovno branje, drug račun in preklic ob odjavi. Običajni sandbox ima 2FA še vedno izključeno. |
| FURS in AI | Obstoječe pretočno iskanje hrani samo začasen stisnjen arhiv in omejen izbor zadetkov. Poslovni podatki ostanejo brez zunanjih klicev AI. | [customer-register.test.cjs](../tests/customer-register.test.cjs) pokriva tudi preklic, okvaro in čiščenje. [ai-unavailable.test.cjs](../tests/ai-unavailable.test.cjs) preverja onemogočene poti. |
| ZIP | [bounded-zip.js](../server/bounded-zip.js) prebere glave ter razpakira eno datoteko naenkrat. Omejitve so 12 MiB za arhiv, 8 MiB na datoteko, skupaj 24 MiB, 30 vnosov in razmerje 200. Preveri tudi dejansko dolžino, CRC in poti ter ob napaki odstrani začasno mapo. | Preizkušeni so stisnjene in nestisnjene datoteke, podvojena imena, napačna dolžina druge datoteke, prevelik arhiv in previsoko razmerje. |
| PDF | Oba načina analize preverita največ 8 MiB in 50 strani. Omejeni PDF se prebere v pomnilnik, besedilo se obdeluje po straneh, podatki o postavitvi po kosih. Dodatni meji sta milijon znakov in 100.000 elementov besedila pri analizi postavitve. Za PZI ostane strožja omejitev 5 MiB. | Preverjena sta vrstni red dveh strani in zavrnitev prekoračitev. Lokalni paket z veljavnim in 51-stranskim PDF ni pustil novega paketa ali nove kopije izvirnika. |

Stari ključ `ht_finance_draft_v2` nima podatka o lastniku. Aplikacija ga pusti pri miru in ga nikomur samodejno ne prikaže. Pred posodobitvijo shrani pomemben odprt osnutek na strežnik. Ločitev v uporabniškem vmesniku ne šifrira lokalne shrambe. Današnja namestitev uporablja ločen spletni naslov za podjetje. Preizkus dveh podjetij v skupnem okolju ostaja odprt.

## Meritve pomnilnika

Sintetični preizkus na Node.js 24.24.0 vzorči vsakih 10 ms po pripravi vhodnih datotek. Vrednosti v MiB so meritve enega lokalnega zagona. Kratki vrhovi med vzorci so mogoči.

| Scenarij | RSS na začetku | Najvišji vzorec RSS | Zasedena kopica na začetku | Najvišji vzorec kopice |
|---|---:|---:|---:|---:|
| FURS, 100.000 vrstic, zadetek v zadnji | 68,4 | 68,4 | 7,2 | 11,0 |
| ZIP, štiri datoteke po 2 MiB | 63,0 | 71,3 | 7,7 | 9,3 |

Za meritev na Renderjevem sandboxu uporabi različico te veje z vključeno spremenljivko `HT_MEMORY_PROFILE=1`. Zapis `ops_memory` se pojavi ob zagonu, vsakih 30 sekund in ob običajnem izhodu. Vsebuje samo številke v bajtih, oznako in enoto. `peakHeap` je najvišji sekundni vzorec zasedene kopice v intervalu, `peakRss` je vrh procesa od zagona. Primerjaj mirovanje, tri zaporedna iskanja FURS, tri uvoze in mirovanje po obdelavi. Preveri tudi preklop med aplikacijami med uvozom in morebitne 503 v istem času. Po meritvi izključi spremenljivko. Konfiguracija storitve in produkcija sta ostali nespremenjeni.

## Ponovitev

Iz korena projekta z nameščenimi odvisnostmi in Chromiumom za Playwright. Pri zunanjem Chromiumu nastavi `CHROMIUM_PATH`.

```sh
npm ci --no-audit --no-fund
node --test --test-reporter=tap --test-concurrency=2 tests/{stab01,customer-register,bounded-zip,document-export,storage-navigation,sandbox-session-tv,tv-kiosk-client,ai-unavailable,upload-policy,local-pdf-layout,finance-access-roles}.test.cjs
node --test --test-concurrency=2 --test-reporter=tap tests/*.test.cjs tests/*.test.js
node --test --test-reporter=tap scripts/audit-sandbox.cjs
node --expose-gc scripts/profile-stab01.cjs
```

| Zagon | Uspešno | Neuspešno |
|---|---:|---:|
| Ciljni izbor iz glavne zbirke | 32 | 0 |
| Celotna zbirka | 441 | 17 |
| Samostojni scenariji STAB01 | 4 | 0 |
| Vsi samostojni scenariji, vključno s STAB01 | 8 | 3 |

Vseh 17 imen neuspešnih testov je že v izhodišču AUD02. Posodobljeni testni modeli zdaj dosežejo tudi trditve o datumih avansa in lokalnem osnutku obračuna. Te so še odprte. Med ločenimi scenariji ostajajo odprti opozorilo o podvojenih vrsticah F4, gumb za plačilne dokumente PLA-01 in pravica vodje do priprave NFC. Pri vmesnem sočasnem zagonu je en časovni preizkus zaklepa presegel dve sekundi. Končni zagon z dvema sočasnima testnima datotekama je preizkus prestal brez spremembe časovnega praga.
