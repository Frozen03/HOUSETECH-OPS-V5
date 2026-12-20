# HOUSETECH OPS / CloudOPS — intelligence continuation on beta_1.0

## FIN · Finance PRO na beta_vAi

[Preverjeni scenariji in omejitve za FIN-F0–F5, FIN-CLEAN in FIN-X01–X05](FIN.md) po F9. Preračun tujih valut zahteva potrjen tečaj in polno plačilo v EUR. Izvoz UBL 2.1 je omejen na opisani obseg, brez pošiljanja po e-poti. Vsak sklop ima svoj commit in ločeno odločitev o objavi.

## 2026-12-20 · Inteligenca aplikacije na beta_vAi

[F0–F9 s F6-01 do F6-06 in poročilom o preizkusih](F-intelligence.md) po KB-03. Uspešnih je 64/64 ciljnih in 50/50 varnostnih preizkusov. Odprti ostajajo zasebne meritve Render, 11 starejših neuspešnih testov Node in dva v lokalnem sandboxu. Globalno iskanje čaka na potrditev zasnove. Spodnji starejši popis je zgodovinski.

## 2026-12-20 · Strokovna baza na beta_vAi

- [x] [KB-01](KB.md) dopolnjene tehnične razlike, izrazi in preverjanje odvisnosti. Lokalni sandbox in ciljni testi uspešni.
- [x] [KB-02](KB.md) identiteta, enote, izvor cen, opozorila o dvojnikih in preizkus ponovnega odprtja osnutka.
- [x] [KB-03](KB.md) skupno lokalno znanje za analize, potrditev v urejevalniku, preklic in preverjanje dveh ločenih namestitev. Preverjanje skupne večnajemniške baze ostaja odprto.

## 2026-12-20 · STAB02 in LEG na beta_vAi

Nadaljevanje od `aee6585` je po izbiri lastnika na veji `beta_vAi`. [Obnova in povrnitev](STAB02.md) ter [pregled LEG-01 do LEG-10](LEG-AUD.md) vključujeta rezultate testov, omejitve in odprte postopke pred produkcijo. Spodnji zapis opisuje predhodno izhodišče.

## F0 — current architecture audit (2026-12-19)

Target branch: `beta_1.0` only. Baseline `2a4c6b1` (FURS streaming and earlier navigation fix); KB-02 follow-up `04e0c96`. The original 54-phase ZIP is a requirements list, not a completion record. Its phase ordering differs from the actual branch history. Do not copy beta_1.1 over newer changes. Never edit main, real records, or production settings.

| Current path / entry | Implementation and gaps | Regression evidence / next work |
| --- | --- | --- |
| `server/knowledge-housetech.js`, `server/seeds/knowledge-housetech.json` | Read-only electrical seed, terminology, units, compatibility and dependency warnings. Seed categories are not a verified product catalog. No per-company knowledge persistence or cross-industry provider. | KB-01 and KB-02 focused tests; KB-03 request-scoped knowledge, no cross-company sharing. |
| `server/item-identity.js`, `server/planned-quote.js` | Deterministic identity and planned-quote parser; explicit alternatives, optional/proposed work excluded from billable lines; missing price remains null. Fuzzy matches no longer receive price automatically; may require additional user review. | KB-02 regression tests. F1/F4 use a shared proposal contract; preserve optional review and original text. |
| `server/material-review.js` and `/finance/v5/materials/review, /apply` | Owner/CEO/Admin material proposal, revision check, selected edits and confirmed merge. Identity conflicts block merge. | Material-review and unit-conflict tests; run application integration tests, check historical journal quantities and rollback. |
| `server/review-core.js` and `server/legal/*` | Existing received/catalog/customer field validators, source-based legal advisory and deterministic arithmetic. Approval is not an AI decision. | Legal-engine, legal-examples, legal-jurisdictions, legal-integration, review-core; keep unsupported jurisdictions fail-closed. |
| `server/v5-routes.js` and `web/document-workflow.js` | /document-plan creates planned proposals; /interpret is a separate parsed-lines + composeQuote path; /journal-analysis, /pzi and settlement conversion still use distinct adapters; /document-photo uses local OCR. /document-prepare and /meeting return AI_UNAVAILABLE; /status provider none. | F1 unify proposal envelope progressively without weakening auth/confirmation. F2/F4 preserve manual editing and validation. |
| `server/v5-documents.js`, `server/v5-inbound-routes.js`, `server/import-core.js`, `server/customer-import.js` | Spreadsheet/PDF extraction, OneDrive batches, duplicate checks and review/apply. Incoming catalog proposals need shared technical identity checks. Existing import and preview logic is not proof of F6 completion. | inbound-planning, document-preparation, upload-policy. Audit file limits, archive safety, OCR, transaction/idempotency and history (F6-01–06); generic filtered PDF ZIP+Excel export not verified. |
| `server/bank-import.js`, `server/settlement-core.js`, `server/settlement-editor.js`, exports | Bank, settlements and PZI have prior improvements. Independent paths still require review; never synthesize payment matches. | F7, FIN-F5, OBR and bank tests; preserve work/financial access restrictions. |
| `server/finance-search.js`, SEARCH-01 | Document search already has a commit; no duplicate indexing engine should be introduced. | Reuse existing search, test permission filtering, update/deletion and bounded memory. |
| `server/customer-register.js`, `server/furs-zip-stream.js` | On-demand FURS streaming patch present; no automatic registry load, transient ZIP and bounded chunks. | Customer-register test, live Render measurement. Avoid startup/background bulk preload. |
| `server/v5-storage.js`, current auth/finance middleware | Existing instance storage and roles; not a fully verified CloudOPS multi-tenant identity system. | Do not accept tenant IDs from request bodies as authorization. Future per-tenant data, cache, jobs, retrieval, model adapter and access tests. |

Visible Git history includes LEG-01–10, KB-01, FIN-F0–F5, FIN-CLEAN, OBR-01–04, EVI-01–02, MGR-01–04, PLA-02, SEARCH-01 and partial F1. They must be reconciled with acceptance criteria, not rerun merely because the ZIP lists them. Prior isolated audit: 31 tests passed (legal engine, jurisdiction, examples, KB-01, review-core). KB-02: 19 focused tests passed. Full suite and live sandbox verification remain open.

## Continuation and dependencies

- [x] F0 code-path audit and gap inventory.
- [x] KB-02 local sandbox and whole-suite regression comparison recorded in [KB.md](KB.md). Hosted sandbox acceptance remains open.
- [x] KB-03 request-local knowledge and isolation across separate installations. See [KB.md](KB.md) for scope and exclusions.
- [ ] F1 shared proposal contract (partial: local-rules envelope and server-scoped adapters wired for planned quote, material, catalog/import, journal and legacy interpreter; 24 focused tests passed, catalog adapter exercised with a test double; full route/integration suite and real-provider tests remain): adapt planned quote, material, catalog/import, journal, legacy interpreter, PZI, bank and settlement one at a time; no write/confirm side effects in analysis.
- [ ] F2 shared field validation and legal decision integration; do not turn null into zero.
- [ ] F3/F4/F5 common editable review, manual workflow, source evidence, alternatives, material and price catalog.
- [ ] F6-01–06 review existing import/export, file security, extraction, originals, duplicate detection, filtered exports, audit history. Preserve original requirements and phase IDs.
- [ ] AI-01 private self-hosted model worker on separate hardware; authenticated private channel, health/version, bounded concurrency and queue, timeout, cancellation, strict result schema, no external model APIs. Do not start a model on the Render app process. Hardware/model/license/endpoint credentials still need deployment decision; never put secrets in Git.
- [ ] AI-02 shared generic knowledge plus industry packs and company-specific authorized retrieval; no unverified model-specific assumptions; independent quality and price classes.
- [ ] AI-03 optional public-market retrieval by company operating country, currency, tax convention, date, supplier URL, stock and shipping. Use allowed sources; send only generic article search terms to public sources, never customer/project/company confidential data. External data retrieval is not an external model call. No results = unknown, never fabricate a price/link.
- [ ] AI-04 independently rank quality, technical suitability and price (Economy/Standard/Premium); require evidence; uncertainty and alternatives visible.
- [ ] AI-05 deterministic cost/margin/markup/unit/currency calculations; company catalog and confirmed supplier prices first; estimates remain suggestions, never automatically publish catalog or issue financial documents.
- [ ] AI-06 / F8 confirmed corrections with scope, audit, rollback and opt-in learning; do not train on or share company data by default; do not overwrite legal rules or historical records.
- [ ] F7 common review for bank, PZI, journal and settlement analyses.
- [ ] AI-07 / F9 adversarial input/tenant isolation, no model writes, token and memory budgets, Render load measurements, full test suite, sandbox and manual fallback. No claim of production readiness until verified.
- [x] OBR-01, OBR-03, OBR-04 and OBR-X01 verified in the local sandbox. See [settlement checks](OBR.md). OBR-02 was explicitly excluded. Journal reports keep their existing editing rules.
- [ ] Reconcile SEARCH-01, PLA, MGR, EVI, FIN and FIN-CLEAN remaining acceptance tests against original ZIP before marking done. Payroll issuance requires accountant confirmation.

Release rule: one phase-specific commit per verified change; report actual tests and limitations. Separate safe code changes from production data or deployment actions.


## F0–F9 implementation and acceptance checkpoint — 2026-12-19

Implementation commits (all on beta_1.0, main unchanged):
- `1df457e` F0 audit; `560f306` F1 shared read-only analysis adapters; `c2b4b95` alternative modal prefill.
- `9492ec7` F2/F5 shared value validation and safe catalog collision handling.
- `2ad618b` F3/F6 separate import-review workspace, persistent review drafts and bounded ZIP.
- `2e6f2c3` F4/F6/F7/F8 safer proposal pricing, filtered Excel/PDF ZIP exports and reversible user-approved aliases.
- `a58948e` F7/F5/F6 CAMT.053 bank import review, currency-aware payment evidence, local original preview, catalog identity metadata.

| Phase | Implemented | Acceptance still outstanding |
|---|---|---|
| F0 | Architecture audit and gap inventory. | Keep audit up-to-date as future phases change. |
| F1 | Read-only local-rules envelope and adapters for plan, material, catalog, journal and interpreter. | Unified contract for all bank/PZI/settlement/received review results and full route integration. |
| F2 | Missing versus explicit zero, scalar numeric checks, catalog publication validation, PZI and document draft checks, bank confirmation validation. Existing legal engine kept separate. | Full route suite, integration of every material/customer/settlement UI and legal source context. |
| F3 | Dedicated import panel, selection, editable original-backed review drafts, explicit save/confirm, save when switching batches, actor/time on applied rows. | Unified review UX across all other analyses, recovery when requests or process terminate mid-analysis, live check. |
| F4 | Existing automatic/manual document builder preserved; planned quote and legacy matching avoid unrelated prices and units. Alternatives prefill without forcing manual re-entry. | Live manual-correction and reference-scenario regression across full document builder. |
| F5 | Conservative catalog groups and publication collision guard, SKU/brand/model/GTIN import and preservation; existing material merge and historical-journal tests retained. | Integration test against actual existing catalog, full journal quantity and price round-trip. |
| F6-01–06 | Import/export panel, local PDF and PDF/CSV ZIP, separate OneDrive/Excel customer workflow, bounded archives, hash and invoice-key deduplication, source PDF download, filtered issued-document Excel and PDF ZIP, audit and draft review. | Incoming e-invoice XML, generic local Excel document import, local OCR of scanned PDF, verified tax-regime extraction, durable binary retention across ephemeral Render restart (use existing OneDrive or persistent disk), interruption/transaction integration and live export checks. |
| F7 | CAMT.053 XML, ZIP bank statements, existing CSV/XLS/XLSX; aggregate/unbooked/ambiguous inputs rejected, explicit commit, amount+currency+reference/number matching; PZI confirmation and settlement draft response validation. | Reliable bank-specific PDF layout parsing (no format samples; PDF imports give a clear unsupported message), full shared review UI and PZI/settlement/bank integration tests. |
| F8 | Instance-scoped explicit catalog aliases with source, actor, time, identity snapshot, revocation; current catalog prices only; no legal changes. | Cross-analysis use and multi-tenant CloudOPS isolation; separate per-tenant model/data design. |
| F9 | Local syntax checks, focused unit/regression runs and live sandbox navigation smoke test. | Latest deployment not visible on Render; rerun complete CI, authenticated sandbox functionality, adversarial and tenant tests, memory/concurrency measurements before release. |

### F9 verification evidence

- `node --test tests/{bank-camt,bounded-zip,catalog-review-core,confirmed-learning,document-export,import-review-draft,intelligence-core,kb-01-knowledge,kb-02-identity,material-review,review-core,alternative-catalog-selection}.test.cjs` — 37 passed / 0 failed.
- `node --test tests/*.test.cjs` in the fetched source subset — 48 passed, 11 blocked/failed at missing dependencies or unfetched modules (express, jsonwebtoken, XLSX, jsPDF, PGlite, team-planner); do not treat as a full repository CI pass.
- `npm ci --offline --ignore-scripts --no-audit --no-fund` — ENOTCACHED, package installation unavailable in this environment.
- `node --check` passed on modified server and browser JavaScript. Bank integration fixture updated for mandatory explicit confirmation, but integration must be executed in the deployed/CI environment.
- Live sandbox: Render initially displayed its cold-start loading page, then sandbox login opened. Test CEO selection reached Evidenca and Finance PRO. No production or sandbox business records modified. The rendered Finance page did **not** show the new Import/Export menu and used unversioned inbound.js and finance.js assets; the latest beta_1.0 code was therefore not verified as deployed.
- GitHub branch file hash verified at `a58948e`; combined commit statuses returned no checks. Confirm latest deployment before testing the features.

### Deployment acceptance checklist

1. Deploy current `beta_1.0` to sandbox only; check exact commit, startup and logs. Do not deploy main.
2. Run full npm suite and security/integration checks on installed dependencies. Verify no real records are used in automated tests.
3. Switch accounts repeatedly and switch between Evidenca, Finance PRO and Manager PRO; cold/warm timing, 503s, RAM and heap should be observed. Do not load a model in the web process.
4. Exercise planned offer, alternative selection, missing price, PZI and settlement preview with synthetic data; verify historical prices and quantities unchanged.
5. Exercise a synthetic PDF, ZIP, CSV, CAMT.053 XML, draft reopen and duplicate retry, invalid archive, currency mismatch and filtered PDF/Excel files; verify authorization and persistent source copies.
6. Confirm and revoke a synthetic alias; verify only future draft proposals change. Review the outstanding phase gaps above; no phase may be marked completely accepted merely because its commit exists.
