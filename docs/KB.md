# Strokovna baza in predlogi na beta_vAi

Izhodišče 20. 12. 2026 je `0a512d4fd5de8696243a9c53296f0785ed745203` na `beta_vAi`. Ob začetku je bila `beta_1.0` na `8be686d`. Vsi preizkusi uporabljajo sintetične podatke. Preizkusi v brskalniku uporabljajo začasno lokalno instanco in Chromium iz `@sparticuz/chromium`.

## KB-01

V `server/seeds/knowledge-housetech.json` in `server/knowledge-housetech.js` so strokovni izrazi, enote, faze, odvisnosti in tehnične razlike. Baza razlikuje oznake IP65 in IP67, moči 3,7 in 7,4 kW ter izvedbi UTP in FTP. Splošno ime serije ne določa modela. Pri nepodprtem paru je odgovor neznan. Predlog opozori na manjkajočo dolžino traku ali nejasno pripravo opreme brez samodejnega dodajanja. Vzorci niso potrjen katalog izdelkov ali projektantska presoja. Preverjanje baze ob nalaganju zavrne podvojene pare in neveljavne sklice.

Razširjeni primeri v `tests/kb-01-knowledge.test.cjs` so bili preverjeni z naslednjima ukazoma. Uspelo je 21/21 testov in 1/1 scenarij sandboxa.

```bash
node --test --test-concurrency=2 --test-reporter=tap tests/{kb-0*,intelligence-core,confirmed-learning}.test.cjs
CHROMIUM_PATH="$CHROMIUM_PATH" node --test --test-reporter=tap --test-name-pattern='KB-01' scripts/audit-sandbox.cjs
```
