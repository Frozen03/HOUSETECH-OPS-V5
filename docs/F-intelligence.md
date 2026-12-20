# Inteligenca aplikacije na beta_vAi

## F0 · Pregled 20. 12. 2026

Izhodišče je `ba9c236` po STAB02, LEG in KB. Razpored sledi sklopu Inteligenca aplikacije iz načrta beta 1.0 v3. Stare oznake FIN-F za posamezne poslovne module imajo ločeno zgodovino. Finančne odločitve ostajajo v modulih LEG. Globalno iskanje ostaja ločen načrt.

| Del | Vstop v aplikacijo in klic | Stanje ter preizkus |
|---|---|---|
| F1–F2 | web/v5.js in web/document-workflow.js → /finance/v5/document-plan, /catalog/review, /materials/review in /journal-analysis → server/intelligence-core.js, review-core.js | Šest lokalnih analiz, različne oblike napak. Preveri izvor, prazne zneske, nedovoljene vrstice, popuste in obvezno potrditev v dejanskih poteh. |
| F3–F4 | web/inbound.js → /finance/v5/imports/batches/:id/draft in /apply. web/finance.js, document-items.js in document-workflow.js → /document-plan in /quote-document | Osebni osnutki v inbound-workspace.json. Preveri zavrnitev brez spremembe vira, razlike, obnovo, ročno urejanje, podvojeno kamero, alternative, dnevnik in nedosegljiv AI. |
| F5 | server/material-review.js → /materials/group in /materials/apply, server/server.js | Revizija in predlogi v v5-workspace.json. Preveri predogled, enote, model, zneske in nespremenjene zgodovinske dnevnike. |
| F6-01–03 | web/Finance.html, inbound.js → /finance/v5/imports/workspace, /local, /analyze, /batches/:id/original/:rowId → server/v5-inbound-routes.js, bounded-zip.js, invoice-pdf-layout.js | Paketi in izvirniki že obstajajo. Manjkajo enotna zgodovina s filtri, preverjanje notranjosti XLSX, račun XML in jasen postopek za skene. Preveri pravice, omejitve, tuj račun in neprepoznana polja. |
| F6-04–06 | /imports/apply → issued-document-import.js, server.js in v5-storage.js. /exports/documents in /exports/excel → server/document-export.js in web/document-export.js | Zgoščena vrednost in številka sta na voljo. Ločeni zapisi dokumentov in paketa zahtevajo preverjanje prekinitve in obnove. Primerjaj imena in vsebino obeh izvozov, omejitev 20 PDF ter sled dejanskih dogodkov. |
| F7 | /finance/bank/import in /commit, /finance/work-settlements/preview, /finance/v5/pzi → bank-match.js, server.js in v5-routes.js | Preveri enotne napake, vir, neodločen izid in dokaz za ujemanje. |
| F8 | /finance/v5/learning/aliases in /:id/revoke → knowledge-context.js, v5-workspace.json | KB že uporablja potrjene izraze. Preveri sled popravka, razveljavitev, dve podjetji in nespremenjen DDV. |
| F9 | tests, scripts/audit-sandbox.cjs in /sandbox/version | Primerjaj vse teste, lokalni sandbox, pravice, porabo pomnilnika in dosegljivo različico Render. |

Osnovni vzorec `node --test tests/{intelligence-core,review-core,material-review,import-review-draft,document-export,issued-document-import,bounded-zip}.test.cjs` je uspel 19/19. Ob prevzemu je bilo uspešnih 475/488 v celotni zbirki in 10/12 v lokalnem brskalniku. Uporabljeni so samo sintetični primeri. Natančne datoteke in ukazi po sklopih so v zgodovini `git log --reverse --name-only ba9c236..HEAD`.
