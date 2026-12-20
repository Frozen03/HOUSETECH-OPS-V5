# Obračuni v Finance PRO

Osnova je beta_vAi pri `1115c0d`. Preverjanje poteka v začasni lokalni aplikaciji s sintetičnimi podatki. Starejši obračuni obdržijo številke. Začetni izbor OBR, settlement, FIN-F4, finance-quick-workflows in document-preparation je uspel v 32 od 32 primerov.

## OBR-01 · Odpiranje

V `web/finance.js` in `web/settlements.js` se zapis naloži pred zamenjavo pogleda. Ob napaki ostane seznam odprt, po hitrem preklopu zavihka ima prednost zadnji klik. Seznam prikazuje status in časovni vrstni red obeh vrst obračunov. `web/Finance.html` osveži skripti. `settlement` ostane zavihek in `internal` tip dokumenta.

- `node --test tests/{obr-01-navigation,fin-f4-docflow,finance-quick-workflows}.test.cjs` je uspel 10/10.
- `node --test --test-name-pattern='OBR-01|FIN-F4' scripts/audit-sandbox.cjs` je uspel 3/3 v Chromiumu. Dodan je preizkus počasnega odgovora in napake 404.
