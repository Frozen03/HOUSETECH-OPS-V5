# Obračuni v Finance PRO

Osnova je beta_vAi pri `1115c0d`. Preverjanje poteka v začasni lokalni aplikaciji s sintetičnimi podatki. Starejši obračuni obdržijo številke. Začetni izbor OBR, settlement, FIN-F4, finance-quick-workflows in document-preparation je uspel v 32 od 32 primerov.

## OBR-01 · Odpiranje

V `web/finance.js` in `web/settlements.js` se zapis naloži pred zamenjavo pogleda. Ob napaki ostane seznam odprt, po hitrem preklopu zavihka ima prednost zadnji klik. Seznam prikazuje status in časovni vrstni red obeh vrst obračunov. `web/Finance.html` osveži skripti. `settlement` ostane zavihek in `internal` tip dokumenta.

- `node --test tests/{obr-01-navigation,fin-f4-docflow,finance-quick-workflows}.test.cjs` je uspel 10/10.
- `node --test --test-name-pattern='OBR-01|FIN-F4' scripts/audit-sandbox.cjs` je uspel 3/3 v Chromiumu. Dodan je preizkus počasnega odgovora in napake 404.

## OBR-03 · Predogled in izvoz

Osnova je OBR-01 (`5ebe7dc`). OBR-02 je po odločitvi uporabnika izpuščen. V obstoječem urejevalniku `web/obracun-editor.js` predogled pošlje trenutne vnose v `server/server.js` brez shranjevanja in brez številčenja. PDF in Excel za prenos uporabljata shranjeno različico. `web/Finance.html` osveži skripte. `server/settlement-editor.js` ohrani enoto dela za izpis. `server/settlement-pdf.js`, `web/settlement-pdf.js` in `server/settlement-excel.js` upoštevajo enote in prostor za končno opombo. Excel zaokroži zneske na vrstico.

- `node --test tests/{obr-*,settlement*,fin-f4-docflow,finance-quick-workflows,document-preparation,payroll-unified-settlement,finance-access-roles,finance-numbering}.test.cjs` je uspel 45/45, vključno s `tests/obr-03-consistency.test.cjs`. Preverjene so mešane enote in dolge opombe.
- `node --test --test-name-pattern='OBR-|FIN-F4|PLA-01' scripts/audit-sandbox.cjs` je uspel 5/5 v Chromiumu. Predogled je pokazal nov opis, shranjeni je ostal nespremenjen. Prenesena PDF in Excel sta prikazala enak znesek. Preverjen je tudi poskus prenosa med neshranjenim urejanjem.
- Vizualno preverjeni prva in zadnja stran štiristranskega sintetičnega izpisa po vzorcu OBR-2026-0003. Pregled delovnega zvezka uporablja ExcelJS.

## OBR-04 · Pravice in izbrane postavke za račun

Osnova je OBR-03 (`3088b52`). `server/server.js` in `server/settlement-profiles.js` omejita vsebino glede na vlogo in prejemnika. Računovodstvo privzeto dobi finančni pregled. Pri shranjevanju se interna opomba ohrani. `server/settlement-editor.js` ohrani povezavo plačila z e-pošto osebe. `server/settlement-pdf.js` in `server/settlement-excel.js` izpustita izločena imena in cene. Besedila opisov naj pred deljenjem vedno pregleda uporabnik.

V obstoječem urejevalniku (`web/Finance.html`, `web/finance.js`, `web/obracun-editor.js`) je »Na račun« ločen od »Zaračunljivo«. Nastane osnutek brez številke. Pred izdajo preveri stranko in DDV. Iste vrstice istega obračuna ni mogoče znova vključiti v aktiven račun. Priprava iz dnevnikov ostaja enaka kot pri OBR-01.

- `node --test tests/{obr-*,settlement*,fin-f4-docflow,finance-quick-workflows,document-preparation,payroll-unified-settlement,finance-access-roles,finance-numbering}.test.cjs` je uspel 48/48, tudi `tests/obr-04-limits.test.cjs`.
- `node --test --test-name-pattern='OBR-|FIN-F4|PLA-01' scripts/audit-sandbox.cjs` je uspel 6/6. Od treh vrstic se je prenesla samo izbrana. Ponovni prenos je bil zavrnjen. Računovodstvo ni moglo prebrati ali prepisati interne opombe.
