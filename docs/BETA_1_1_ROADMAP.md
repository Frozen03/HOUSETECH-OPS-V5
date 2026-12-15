# HOUSETECH OPS — beta_1.1 backlog

Status: open unless explicitly marked partial. This is a development roadmap, not a claim of implemented functionality. Base: beta_1.0. Never modify main or production data. No external AI APIs. Preserve existing records and permissions. Verify actual code and tests before closing each phase.

## Intelligence / imports
- [ ] F0 Audit existing analysis architecture and integrations (partial).
- [ ] F1 Shared Intelligence Engine.
- [ ] F2 Shared validation for every analysis (partial: review-core).
- [ ] F3 Common editable review UI, original vs proposed, field errors, draft persistence, approvals.
- [ ] F4 Automatic document preparation, catalog matching and alternatives.
- [ ] F5 Material/catalog review, duplicate merging, preserve historical journal quantities.
- [ ] F6-01 Import/export panel.
- [ ] F6-02 PDF/ZIP upload, safe extraction, XML/XLSX where supported.
- [ ] F6-03 Document classification, extraction, editable review, scanned PDF handling.
- [ ] F6-04 Preserve original PDF, identifiers, tax regime, duplicate detection, confirmed import.
- [ ] F6-05 Bulk PDF ZIP and Excel export, filters and established filenames.
- [ ] F6-06 Import/export history, permissions, security and tests.
- [ ] F7 Bank XML/PDF/ZIP, PZI and settlement analysis integration.
- [ ] F8 Confirmed corrections and reversible learning.
- [ ] F9 Production regression, security and performance.
- [ ] KB-01 Expand initial HOUSETECH electrical/smart-home knowledge seed (partial).
- [ ] KB-02 Executable decision rules, technical identity, no invented data.
- [ ] KB-03 Integrate knowledge with all analyses; company-specific isolation for future CloudOPS.

## Settlements
- [ ] OBR-01 Verify rename and contextual creation navigation (committed, browser verification outstanding).
- [ ] OBR-02 Finish dedicated editor, editable saved settlements, people/project/object/custom scope, dates, journals, hours, materials, allowances and fixed payments; preserve source records (partial).
- [ ] OBR-03 HOUSETECH PDF based on supplied settlement example, summary and repeating table headers; preview/download, Excel.
- [ ] OBR-04 CEO/accounting/individual/external export profiles, selectable fields and grouping; server-side redaction and authorization; invoice conversion only for billable items.

## Payroll
- [ ] PLA-01 Payroll document list and common New document entry, contextual plus and empty-state button; dedicated editor.
- [ ] PLA-02 Move payroll settings to Manager PRO, retain permissions and compatibility.
- [ ] PLA-03 Verify Slovenian legislation and applicability of collective agreement (initial research only).
- [ ] PLA-04 Deterministic payroll calculations, contributions, income tax, minimum wage, allowances, absences, holiday/winter allowance, effective dates.
- [ ] PLA-05 Payslips, monthly/annual reports, other payment documents, PDF, immutable issued snapshots and corrections.
- [ ] PLA-06 Validate official REK-O/iREK XML and SEPA export specifications.
- [ ] PLA-07 Authorization, personal data protection, accountant comparison and tests. No production issuance until verified.

## Financial and legal knowledge
- [ ] LEG-01 Modular global finance/accounting, EU and national legal knowledge architecture.
- [ ] LEG-02 Collect official Slovenian laws, FURS guidance and specifications.
- [ ] LEG-03 Structured executable rules with sources, effective dates and approval.
- [ ] LEG-04 Verified examples and calculations.
- [ ] LEG-05 Local retrieval and integration with Intelligence Engine, no external AI APIs.
- [ ] LEG-06 VAT, 76.a, reduced rates, invoices, advances, credit notes, rounding, SI00, cross-border, late interest, tax confirmation, archiving.
- [ ] LEG-07 Payroll and settlement integration.
- [ ] LEG-08 Legal updates, versioning and immutable historical calculations.
- [ ] LEG-09 Financial regression tests and compliance review.
- [ ] LEG-10 Country-specific extensibility for CloudOPS; Slovenia first.

## Manager PRO / Evidenca
- [ ] MGR-01 Verify Finance PRO style and full-width admin, user add/edit UI, single Team under Admin.
- [ ] MGR-02 Verify removal of Assign TV and reset-2FA actions as agreed; preserve 2FA only where required, do not weaken server authorization.
- [ ] MGR-03 Payroll settings integration (PLA-02).
- [ ] MGR-04 Legal knowledge management and compliance panel.
- [ ] MGR-05 Director-only vehicle GPS dashboard, provider integration and privacy requirements to be specified.
- [ ] EVI-01 Verify journal Word/Excel exports: per-project material, total hours, per-person hours, project-separated Word tables.
- [ ] EVI-02 Verify team planning modes, free workers, unassigned roles and role-specific project todos; audit existing behavior before changes.

## Existing Finance PRO production readiness
- [ ] FIN-F0 Verify legal rules, VAT rounding, SI00, late charges and tax status checks.
- [ ] FIN-F1 Verify PDF layout, QR, reference and filename.
- [ ] FIN-F2 Verify mandatory fields, payment terms and configurable advance.
- [ ] FIN-F3 Verify advance invoice from proforma and final deduction.
- [ ] FIN-F4 Verify document workflow, draft persistence, contextual navigation and browser rendering.
- [ ] FIN-F5 Bank import and matching (coordinate with F7).
- [ ] FIN-CLEAN Safe production catalog/material cleanup workflow; preserve historical quantities, preview and rollback; never execute deletion without explicit authorization.

## Search
- [ ] SEARCH-01 Full-content document search: line items, descriptions, models, SKU, parties, projects, notes, amounts and extracted PDF text; local synonyms, typo tolerance, ranked snippets, contextual opening, existing filters and server-side authorization; index lifecycle and tests. Preserve existing top search UI.

## Release gate
Each implementation commit must identify phase, tests and remaining limitations. Reconcile this backlog against actual code before implementation; avoid duplicating completed features. No real business data or credentials in Git. Sandbox testing only. No merge to main without explicit approval.
