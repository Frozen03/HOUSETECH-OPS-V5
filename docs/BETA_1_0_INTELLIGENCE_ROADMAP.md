# HOUSETECH OPS / CloudOPS — intelligence continuation on beta_1.0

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
- [ ] KB-02 live sandbox/whole-suite acceptance; implementation committed.
- [ ] KB-03 use scoped knowledge across all analyses; begin with request-local sources and identity checks, validate tenant isolation before multi-tenant rollout.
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
- [ ] Reconcile SEARCH-01, OBR, PLA, MGR, EVI, FIN and FIN-CLEAN remaining acceptance tests against original ZIP before marking done. Payroll issuance requires accountant confirmation.

Release rule: one phase-specific commit per verified change; report actual tests and limitations. Separate safe code changes from production data or deployment actions.
