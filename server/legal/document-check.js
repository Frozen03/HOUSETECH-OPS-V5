'use strict';

const engine = require('./engine');
const advisory = require('./advisory');
const {loadPackForJurisdiction, resolveLegalScope} = require('./registry');
const siLoaded = loadPackForJurisdiction('SI');
if (!siLoaded.ok || !Array.isArray(siLoaded.rules)) throw new Error('SI jurisdiction pack is not available');
const siPack = siLoaded.rules;

const RULE_VERSION = engine.RULE_VERSION;
const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const DOCUMENT_KINDS = new Set(['invoice', 'advance', 'credit_note', 'proforma']);
const KIND_FROM_TYPE = new Map([
  ['invoice', 'invoice'],
  ['racun', 'invoice'],
  ['advance', 'advance'],
  ['avans', 'advance'],
  ['credit_note', 'credit_note'],
  ['credit', 'credit_note'],
  ['dobropis', 'credit_note'],
  ['proforma', 'proforma'],
  ['predracun', 'proforma']
]);
const REGIME_FROM_ALIAS = new Map([
  ['STANDARD', 'STANDARD'],
  ['standard', 'STANDARD'],
  ['REDUCED_95', 'REDUCED_95'],
  ['reduced_95', 'REDUCED_95'],
  ['REDUCED_5', 'REDUCED_5'],
  ['reduced_5', 'REDUCED_5'],
  ['REVERSE_CHARGE_76A', 'REVERSE_CHARGE_76A'],
  ['reverse', 'REVERSE_CHARGE_76A'],
  ['EXEMPT', 'EXEMPT'],
  ['exempt', 'EXEMPT'],
  ['OUT_OF_SCOPE', 'OUT_OF_SCOPE']
]);
const CONTEXT_KEYS = [
  'partOfConstruction',
  'issuerStatus',
  'paymentReceivedDate',
  'originalDocNumber',
  'originalRuleVersion',
  'customerVatId',
  'issuerVatId',
  'fursStatus',
  'propertyAddress',
  'supplyType',
  'customerCountry',
  'isInvestor',
  'isSubcontractor',
  'permanentResidence',
  'buildingType',
  'areaM2',
  'workType',
  'materialSharePct'
];
const REFERENCE_KEYS = [
  'originalInvoiceNumber',
  'referencedInvoiceNumber',
  'creditNoteFor',
  'originalDocumentId',
  'originalDocNumber'
];
const PAYMENT_REFERENCE_KEYS = ['reference', 'paymentReference', 'sklic', 'upnReference'];
const INTEREST_KEYS = [
  'lateInterestRate',
  'interestRate',
  'interestRateBps',
  'statutoryInterestRate',
  'zamudneObresti',
  'interestCents',
  'lateInterest',
  'interestOverride'
];
const ISSUED_STATUSES = new Set(['osnutek', 'draft', 'predlog']);
const CODE_RULE = new Map([
  ['reduced-5-locked', 'SI-vat-5-locked-2026'],
  ['exempt-94-draft', 'SI-small-business-94-2026'],
  ['unsupported-jurisdiction', 'SI-cross-border-draft-2026'],
  ['customer-country', 'SI-cross-border-draft-2026'],
  ['foreign-jurisdiction', 'SI-cross-border-draft-2026'],
  ['reverse-charge-vat-id', 'SI-reverse-charge-76a-2026'],
  ['reverse-charge-furs-status', 'SI-reverse-charge-76a-2026'],
  ['reverse-charge-property', 'SI-reverse-charge-76a-2026'],
  ['reverse-charge-supply-type', 'SI-reverse-charge-76a-2026'],
  ['reverse-charge-supply-only', 'SI-reverse-charge-76a-2026'],
  ['reverse-charge-advanced-programming', 'SI-reverse-charge-76a-2026'],
  ['reverse-charge-context', 'SI-reverse-charge-76a-2026'],
  ['reverse-charge-vat-billed', 'SI-reverse-charge-76a-2026'],
  ['reverse-charge-issuer-vat-id', 'SI-reverse-charge-76a-2026'],
  ['reduced-95-subcontractor', 'SI-vat-reduced-95-social-2026'],
  ['reduced-95-not-investor', 'SI-vat-reduced-95-social-2026'],
  ['reduced-95-residence', 'SI-vat-reduced-95-social-2026'],
  ['reduced-95-building', 'SI-vat-reduced-95-social-2026'],
  ['reduced-95-area', 'SI-vat-reduced-95-social-2026'],
  ['reduced-95-work-type', 'SI-vat-reduced-95-social-2026'],
  ['reduced-95-supply-only', 'SI-vat-reduced-95-social-2026'],
  ['reduced-95-context', 'SI-vat-reduced-95-social-2026'],
  ['reduced-95-material-share', 'SI-vat-reduced-95-private-2026'],
  ['reduced-95-private-new-build', 'SI-vat-reduced-95-private-2026'],
  ['totals-mismatch', 'SI-rounding-139-2026'],
  ['advance-payment-date', 'SI-advance-33-2026'],
  ['advance-amount-mismatch', 'SI-advance-33-2026'],
  ['advance-payment-after-issue', 'SI-advance-33-2026'],
  ['credit-note-original', 'SI-credit-note-39-2026'],
  ['credit-note-reference', 'SI-credit-note-39-2026'],
  ['out-of-scope-unverified', 'SI-cross-border-draft-2026']
]);
const BLOCKER_TEXT = new Map([
  ['fiscal-verification-required','Izdaja je podprta za neposredno nakazilo na TRR. Za izbrano plačilo preveri davčno potrjevanje.'],
  ['unreviewed-ruleset','Pravila in odločitvena tabela se ne ujemajo s pregledano različico v Git.'],
  ['ambiguous-document','Vrsta ali postavke dokumenta se ne ujemajo s pregledom.'],
  ['tax-profile-conflict','Podatki o dobavi ali DDV statusu se ne ujemajo s profilom.'],
  ['reverse-charge-construction-unconfirmed','Potrdi, da je programiranje del enotne gradbene storitve.'],
  ['reverse-charge-issuer-status','Preveri DDV status izdajatelja.'],
  ['invalid-date', 'Neveljaven datum.'],
  ['unsupported-jurisdiction', 'Nepodprta jurisdikcija.'],
  ['foreign-jurisdiction', 'Nepodprta jurisdikcija.'],
  ['unknown-document-kind', 'Nepodprta vrsta dokumenta.'],
  ['unapproved-rule', 'Pravilo ni odobreno za izdajo.'],
  ['missing-approved-rule', 'Manjka odobreno pravilo.'],
  ['reduced-5-locked', 'Posebna nižja stopnja 5 % ni uporabna za elektroinštalacije HOUSETECH.'],
  ['exempt-94-draft', 'Pravilo o prvem odstavku 94. člena ZDDV-1 je osnutek in ni odobreno za izdajo.'],
  ['advance-payment-date', 'Manjka veljaven datum prejema predplačila.'],
  ['advance-payment-after-issue', 'Datum prejema predplačila je za datumom dokumenta.'],
  ['advance-amount-mismatch', 'Znesek avansa se ne ujema z davčno osnovo ali zneskom z DDV.'],
  ['credit-note-original', 'Manjkata številka in različica izvirnega računa.'],
  ['credit-note-reference', 'Dobropis mora navesti izvirni račun.'],
  ['customer-country', 'Stranka ni v Sloveniji; čezmejna dobava ni odobrena za izdajo.'],
  ['reverse-charge-context', 'Manjka kontekst za obrnjeno davčno obveznost.'],
  ['reverse-charge-vat-id', 'Manjka veljavna slovenska ID za DDV prejemnika.'],
  ['reverse-charge-issuer-vat-id', 'Manjka veljavna slovenska ID za DDV izdajatelja.'],
  ['reverse-charge-furs-status', 'Prejemnik ni potrjen kot redni slovenski davčni zavezanec.'],
  ['reverse-charge-property', 'Manjka naslov nepremičnine.'],
  ['reverse-charge-supply-type', 'Manjka veljavna vrsta dobave za 76.a člen.'],
  ['reverse-charge-supply-only', 'Gola dobava blaga ni vključena v 76.a člen.'],
  ['reverse-charge-advanced-programming', 'Napredno programiranje ni vključeno v 76.a člen.'],
  ['reverse-charge-vat-billed', 'Pri obrnjeni davčni obveznosti po 76.a členu zaračunani DDV ni nič.'],
  ['reduced-95-context', 'Manjka kontekst za nižjo stopnjo 9,5 %.'],
  ['reduced-95-subcontractor', 'Nižja stopnja 9,5 % ni predvidena za podizvajalca.'],
  ['reduced-95-not-investor', 'Dobava ni zaračunana neposredno investitorju.'],
  ['reduced-95-residence', 'Manjka trajno bivanje.'],
  ['reduced-95-building', 'Manjka veljavna vrsta stavbe.'],
  ['reduced-95-area', 'Manjka veljavna površina.'],
  ['reduced-95-work-type', 'Manjka veljavna vrsta del.'],
  ['reduced-95-supply-only', 'Gola dobava blaga ni nižja stopnja 9,5 %.'],
  ['reduced-95-private-new-build', 'Nižja stopnja 9,5 % za zasebno stanovanje ne velja za novogradnjo.'],
  ['reduced-95-material-share', 'Delež materiala presega 50 % vrednosti storitve brez DDV.'],
  ['rate-regime-mismatch', 'Stopnja ne ustreza davčnemu režimu.'],
  ['invalid-rate', 'Neveljavna stopnja.'],
  ['invalid-net', 'Neveljavna davčna osnova.'],
  ['unknown-regime', 'Neznan davčni režim.'],
  ['out-of-scope-unverified', 'Obravnava zunaj sistema DDV ni preverjena.'],
  ['invalid-lines', 'Neveljavne postavke.'],
  ['invalid-query', 'Neveljavno povpraševanje.'],
  ['invalid-payment-reference', 'Sklic SI00 ali SI99 ni veljaven.'],
  ['payment-reference-required', 'Izdan račun ali avans potrebuje veljaven sklic SI00.'],
  ['totals-mismatch', 'Zneski se ne ujemajo z obračunom DDV po 139. členu Pravilnika.'],
  ['monthly-fee-review','Odstrani mesečni pribitek iz opomb ali plačilnih pogojev. Pred obračunom obresti preveri podlago in obdobje.'],
  ['late-interest-unlisted', 'Zamudnih obresti ni mogoče potrditi, ker paket SI-2026 ne vsebuje odobrenega pravila SI-late-interest-2026 (ZPOMK-1).'],
  ['late-interest-override', 'Navedena višina zamudnih obresti ni v odobrenem pravilu paketa SI-2026.'],
  ['company-cannot-issue', 'Interna politika podjetja ne more nadomestiti zakona.'],
  ['conflict', 'Spor med pravili iste ravni.'],
  ['non-eur-currency-unverified', 'Valuta ni EUR. Pretvorba v eure ni preverjena, zato izdaja ni dovoljena.']
]);
const WARNING_TEXT = new Map([
  ['proforma-non-fiscal', 'Predračun ni davčni račun. Fiskalizacija in sklic SI00 nista pogoj za predogled.'],
  ['late-interest-not-listed', 'Rok plačila je naveden. Paket SI-2026 ne določa višine zakonskih zamudnih obresti, zato se obresti ne obračunajo.']
]);

const packById = new Map(siPack.map(entry => [entry.id, entry]));

function isBlockedKey(key) {
  return typeof key === 'string' && BLOCKED_KEYS.has(key);
}

function isPlain(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasOwn(value, key) {
  return isPlain(value) && !isBlockedKey(key) && Object.hasOwn(value, key);
}

function own(value, key) {
  return hasOwn(value, key) ? value[key] : undefined;
}

function isSafeCents(value) {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

function isIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  const names = Object.getOwnPropertyNames(value);
  for (let i = 0; i < names.length; i++) {
    if (isBlockedKey(names[i])) continue;
    const descriptor = Object.getOwnPropertyDescriptor(value, names[i]);
    if (descriptor && Object.hasOwn(descriptor, 'value')) deepFreeze(descriptor.value);
  }
  return Object.freeze(value);
}

function closedAdvisory() {
  return deepFreeze({
    ok: false,
    canIssue: false,
    requiresReview: true,
    source: null,
    sources: [],
    excerpt: '',
    citations: [],
    uncertainty: 'Pravni pregled ni na voljo. Pregled je obvezen.',
    ruleVersion: RULE_VERSION
  });
}

function emptyTotals() {
  return {netCents: 0, vatCents: 0, grossCents: 0, informativeVatCents: 0};
}

function knownRuleId(id) {
  return typeof id === 'string' && packById.has(id) ? id : null;
}

function blocker(code) {
  const mapped = CODE_RULE.get(code);
  return {
    code,
    ruleId: knownRuleId(mapped),
    message: BLOCKER_TEXT.get(code) || 'Pregled je obvezen.'
  };
}

function warning(code) {
  return {
    code,
    ruleId: null,
    message: WARNING_TEXT.get(code) || 'Pregled je obvezen.'
  };
}

function pushCode(list, seen, code) {
  if (seen.has(code)) return;
  seen.add(code);
  list.push(blocker(code));
}

function kindOf(document) {
  const raw = own(document, 'documentKind');
  const fromKind = typeof raw === 'string' ? KIND_FROM_TYPE.get(raw) || (DOCUMENT_KINDS.has(raw) ? raw : null) : null;
  if (fromKind) return fromKind;
  const type = own(document, 'type');
  if (typeof type !== 'string') return null;
  return KIND_FROM_TYPE.get(type.toLowerCase()) || null;
}

function jurisdictionOf(document) {
  const tax = own(document, 'taxJurisdiction');
  const direct = own(document, 'jurisdiction');
  if (typeof tax === 'string' && tax.length > 0 && typeof direct === 'string' && direct.length > 0 && tax !== direct) {
    return {code: null, explicit: true, invalid: true};
  }
  if (typeof tax === 'string' && tax.length > 0 && (typeof direct !== 'string' || direct.length === 0)) {
    if (/^[A-Z]{2}$/.test(tax)) return {code: tax, explicit: true};
    return {code: null, explicit: true, invalid: true};
  }
  const profile = own(document, 'taxProfile');
  const customer = own(document, 'customer');
  const context = own(document, 'context');
  const candidates = [
    direct,
    own(profile, 'country'),
    own(customer, 'country'),
    own(context, 'customerCountry')
  ];
  for (let i = 0; i < candidates.length; i++) {
    const value = candidates[i];
    if (typeof value !== 'string' || value.length === 0) continue;
    if (/^[A-Z]{2}$/.test(value)) return {code: value, explicit: true};
    return {code: null, explicit: true, invalid: true};
  }
  return {code: 'SI', explicit: false};
}

function readProvided(document, options, key) {
  if (isPlain(options) && hasOwn(options, key)) return {present: true, value: own(options, key)};
  if (hasOwn(document, key)) return {present: true, value: own(document, key)};
  return {present: false, value: undefined};
}

function dateOf(document) {
  const value = own(document, 'date');
  return typeof value === 'string' ? value : null;
}

function trimmed(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : '';
}

function referenceNumber(document, context) {
  for (let i = 0; i < REFERENCE_KEYS.length; i++) {
    const value = trimmed(own(document, REFERENCE_KEYS[i]));
    if (value) return value;
  }
  return trimmed(own(context, 'originalDocNumber'));
}

function derivedSi00(document) {
  if (!isPlain(document)) return null;
  if (String(own(document, 'status') || '').toLowerCase() === 'osnutek') return null;
  const number = String(own(document, 'no') || own(document, 'number') || own(document, 'docNo') || '').trim();
  const match = number.match(/^([A-Z]?)(\d+)\/(\d{4})$/);
  if (!match) return null;
  const seq = Number(match[2]);
  const year = Number(match[3]);
  if (!Number.isInteger(seq) || seq < 1 || !Number.isInteger(year)) return null;
  const body = String(seq) + '-' + match[3];
  const type = String(own(document, 'type') || own(document, 'docType') || '').toLowerCase();
  const advance = match[1] === 'A' || (match[1] === '' && (type === 'advance' || type.includes('avan')));
  if (advance) return 'SI00 ' + body + '-2';
  if (match[1] === '') return 'SI00 ' + body;
  return null;
}

function explicitPaymentReference(document) {
  for (let i = 0; i < PAYMENT_REFERENCE_KEYS.length; i++) {
    if (hasOwn(document, PAYMENT_REFERENCE_KEYS[i])) return own(document, PAYMENT_REFERENCE_KEYS[i]);
  }
  return undefined;
}

function paymentReferenceIssue(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 27) return 'invalid-payment-reference';
  if (/[\u0000-\u001F\u007F\u0080-\u009F]/.test(value)) return 'invalid-payment-reference';
  if (/[<>"'`;\\{}$]/.test(value)) return 'invalid-payment-reference';
  if (/\s/.test(value)) {
    const parts = value.split(' ');
    if (parts.length !== 2 || !/^SI\d{2}$/.test(parts[0]) || parts[1].length === 0) return 'invalid-payment-reference';
    return paymentReferenceIssue(parts[0] + parts[1]);
  }
  const compact = value.toUpperCase();
  if (!/^SI\d{2}/.test(compact) || compact !== value) return 'invalid-payment-reference';
  const model = compact.slice(2, 4);
  const body = compact.slice(4);
  if (model === '99') return body === '' ? null : 'invalid-payment-reference';
  if (model !== '00') return 'invalid-payment-reference';
  if (body.length < 1 || body.length > 22) return 'invalid-payment-reference';
  if (!/^\d+(?:-\d+){0,2}$/.test(body)) return 'invalid-payment-reference';
  const groups = body.split('-');
  if (groups.length < 1 || groups.length > 3) return 'invalid-payment-reference';
  let digits = 0;
  for (let i = 0; i < groups.length; i++) {
    if (groups[i].length < 1 || groups[i].length > 12) return 'invalid-payment-reference';
    if (i > 0 && groups[i].length > 1 && groups[i].startsWith('0')) return 'invalid-payment-reference';
    digits += groups[i].length;
  }
  if (digits > 20) return 'invalid-payment-reference';
  return null;
}

function percentToBps(percent) {
  if (percent === 22) return 2200;
  if (percent === 9.5) return 950;
  if (percent === 5) return 500;
  if (percent === 0) return 0;
  if (typeof percent !== 'number' || !Number.isFinite(percent)) return null;
  const bps = Math.round(percent * 100);
  return Number.isSafeInteger(bps) && bps >= 0 && bps <= 10000 ? bps : null;
}

function regimeFromRate(bps, mode) {
  if (mode === 'reverse') return 'REVERSE_CHARGE_76A';
  if (mode === 'exempt') return 'EXEMPT';
  if (bps === 2200) return 'STANDARD';
  if (bps === 950) return 'REDUCED_95';
  if (bps === 500) return 'REDUCED_5';
  if (bps === 0) return 'EXEMPT';
  return null;
}

function lineRegime(item, document) {
  const alias = REGIME_FROM_ALIAS.get(own(item, 'regime'));
  if (alias) return alias;
  const tax = own(item, 'tax');
  const profile = own(document, 'taxProfile');
  const mode = own(tax, 'mode');
  const category = own(item, 'taxCategory');
  const construction = category === 'construction' || category === 'housing-installation';
  const reverse = mode === 'reverse'
    || own(item, 'reverseCharge') === true
    || own(document, 'vatMode') === 'reverse'
    || (construction && own(profile, 'construction76a') === true && own(profile, 'recipientStatus') === 'regular-si');
  if (reverse) return 'REVERSE_CHARGE_76A';
  if (mode === 'exempt' || own(document, 'vatMode') === 'exempt' || own(profile, 'issuerStatus') === 'exempt94-confirmed') {
    return 'EXEMPT';
  }
  const percent = reverse ? undefined : (hasOwn(item, 'vat') ? Number(own(item, 'vat')) : Number(own(tax, 'vat')));
  return regimeFromRate(percentToBps(percent), mode === 'reduced' ? 'reduced' : null);
}

function lineRateBps(item, regime) {
  if (hasOwn(item, 'rateBps') && isSafeCents(own(item, 'rateBps'))) return own(item, 'rateBps');
  const tax = own(item, 'tax');
  if (regime === 'REVERSE_CHARGE_76A') {
    const underlying = hasOwn(tax, 'underlyingRate') ? Number(own(tax, 'underlyingRate'))
      : hasOwn(item, 'underlyingRate') ? Number(own(item, 'underlyingRate'))
      : hasOwn(item, 'vat') ? Number(own(item, 'vat')) : 22;
    return percentToBps(underlying);
  }
  if (regime === 'EXEMPT' || regime === 'OUT_OF_SCOPE') return 0;
  if (regime === 'REDUCED_95') return 950;
  if (regime === 'REDUCED_5') return 500;
  if (regime === 'STANDARD') return 2200;
  const percent = hasOwn(item, 'vat') ? Number(own(item, 'vat')) : Number(own(tax, 'vat'));
  return percentToBps(percent);
}

function lineNetCents(item) {
  if (hasOwn(item, 'netCents') && isSafeCents(own(item, 'netCents')) && !hasOwn(item, 'qty')) return own(item, 'netCents');
  return require('../../web/finance-calc').lineNetCents({
    qty:own(item,'qty'), price:own(item,'price'), discount:own(item,'discount')
  });
}

function billedVatCents(item) {
  if (hasOwn(item, 'vatCents') && isSafeCents(own(item, 'vatCents'))) return own(item, 'vatCents');
  if (hasOwn(item, 'billedVatCents') && isSafeCents(own(item, 'billedVatCents'))) return own(item, 'billedVatCents');
  return null;
}

function engineLines(document) {
  const source = !Array.isArray(own(document,'items')) && Array.isArray(own(document, 'lines')) ? own(document, 'lines') : null;
  const items = source || (Array.isArray(own(document, 'items')) ? own(document, 'items') : null);
  if (!items) {
    if (hasOwn(document, 'netCents') || hasOwn(document, 'regime')) {
      return [{
        regime: REGIME_FROM_ALIAS.get(own(document, 'regime')) || own(document, 'regime'),
        rateBps: own(document, 'rateBps'),
        netCents: own(document, 'netCents'),
        billedVatCents: billedVatCents(document)
      }];
    }
    return [];
  }
  const lines = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!isPlain(item)) {
      lines.push({invalid: true});
      continue;
    }
    if (own(item, 'type') === 'section' || own(own(item, 'tax'), 'mode') === 'section') continue;
    if (source) {
      const regime = REGIME_FROM_ALIAS.get(own(item, 'regime')) || own(item, 'regime');
      lines.push({
        regime,
        rateBps: own(item, 'rateBps'),
        netCents: own(item, 'netCents'),
        billedVatCents: billedVatCents(item)
      });
      continue;
    }
    const regime = lineRegime(item, document);
    lines.push({
      regime,
      rateBps: lineRateBps(item, regime),
      netCents: lineNetCents(item),
      billedVatCents: billedVatCents(item)
    });
  }
  return lines;
}

function copyContext(document) {
  const context = {};
  const source = own(document, 'context');
  for (let i = 0; i < CONTEXT_KEYS.length; i++) {
    const key = CONTEXT_KEYS[i];
    if (hasOwn(source, key)) context[key] = own(source, key);
    else if (hasOwn(document, key)) context[key] = own(document, key);
  }
  const customer = own(document, 'customer');
  const profile = own(document, 'taxProfile');
  if (hasOwn(profile, 'issuerStatus')) context.issuerStatus = own(profile, 'issuerStatus');
  if (!hasOwn(context, 'customerVatId')) {
    const vatId = trimmed(own(customer, 'vatId') || own(customer, 'vat') || own(document, 'customerVatId'));
    if (vatId) context.customerVatId = vatId.replace(/\s/g, '').toUpperCase();
  }
  if (!hasOwn(context, 'customerCountry')) {
    const country = own(customer, 'country') || own(profile, 'country');
    if (typeof country === 'string' && /^[A-Z]{2}$/.test(country)) context.customerCountry = country;
  }
  if (!hasOwn(context, 'fursStatus') && own(profile, 'recipientStatus') === 'regular-si') context.fursStatus = 'regular-si';
  if (!hasOwn(context, 'propertyAddress')) {
    const address = trimmed(own(document, 'propertyAddress'));
    if (address) context.propertyAddress = address;
  }
  if (!hasOwn(context, 'supplyType')) {
    const raw = own(document, 'supplyType') || own(profile, 'supplyType');
    const supply = raw === 'construction' ? 'install_with_material' : raw === 'goods' ? 'supply_only' : raw;
    if (typeof supply === 'string' && supply) context.supplyType = supply;
  }
  if (!hasOwn(context, 'paymentReceivedDate')) {
    const paid = own(document, 'paidDate') || own(document, 'paymentReceivedDate');
    if (typeof paid === 'string') context.paymentReceivedDate = paid;
  }
  return context;
}

function issuerVatId(document) {
  const profile = own(document, 'taxProfile');
  const settings = own(document, 'settingsSnapshot') || own(document, 'settings');
  const candidates = [
    own(document, 'issuerVatId'),
    own(document, 'companyVat'),
    own(profile, 'issuerVatId'),
    own(profile, 'companyVat'),
    own(settings, 'companyVat'),
    own(settings, 'vatId')
  ];
  for (let i = 0; i < candidates.length; i++) {
    if (candidates[i] !== undefined && candidates[i] !== null && String(candidates[i]).trim() !== '') {
      return String(candidates[i]).replace(/\s/g, '').toUpperCase();
    }
  }
  return null;
}

// Screen explicit monthly late charges. Normal discount/deposit percentages remain valid.
function monthlyCharge(text) {
  if(typeof text!=='string')return false;
  return /\{latePercent\}/i.test(text) || text.split(/[!?\n]|[.](?!\d)/).some(sentence =>
    /(?:zamud|obrest|zapadl)/i.test(sentence) &&
    /(?:\d+(?:[,.]\d+)?\s*%\s*(?:na\s+mesec|mesečno|\/\s*mesec)|mesečn\w*[^%]{0,60}\d+(?:[,.]\d+)?\s*%)/i.test(sentence));
}
function interestPresent(document) {
  const settings=own(document,'settingsSnapshot');
  if(monthlyCharge(own(document,'notes'))||monthlyCharge(own(settings,'pdfPaymentTerm')))return true;
  const bag = own(document, 'interest');
  for (let i = 0; i < INTEREST_KEYS.length; i++) {
    if (hasOwn(document, INTEREST_KEYS[i]) || hasOwn(bag, INTEREST_KEYS[i])) return true;
  }
  return false;
}

function dueDatePresent(document) {
  return trimmed(own(document, 'dueDate')) !== '';
}

function lateInterestRule() {
  for (let i = 0; i < siPack.length; i++) {
    const entry = siPack[i];
    if (!entry || typeof entry !== 'object') continue;
    if (entry.id === 'SI-late-interest-2026') return entry;
    if (entry.status === 'approved' && typeof entry.article === 'string' && entry.article.includes('ZPOMZO-1')) return entry;
  }
  return null;
}

function ruleInForce(id, date) {
  const entry = packById.get(id);
  if (!entry || entry.status !== 'approved' || !isIsoDate(date)) return false;
  if (date < entry.validFrom) return false;
  if (typeof entry.validUntil === 'string' && date > entry.validUntil) return false;
  return true;
}

function copyClause(id) {
  const entry = packById.get(id);
  if (!entry || typeof entry.clauseText !== 'string' || entry.clauseText === '') return null;
  const clause = {
    ruleId: entry.id,
    article: entry.article,
    clauseText: entry.clauseText,
    sourceUrl: entry.sourceUrl,
    status: entry.status
  };
  if (typeof entry.guidanceUrl === 'string') clause.guidanceUrl = entry.guidanceUrl;
  return clause;
}

function eurosToCents(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const cents = Math.round(value * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

function readCents(source, centKey, euroKey) {
  if (!isPlain(source)) return undefined;
  if (hasOwn(source, centKey)) {
    const value = own(source, centKey);
    return isSafeCents(value) ? value : null;
  }
  if (hasOwn(source, euroKey)) return eurosToCents(own(source, euroKey));
  return undefined;
}

function totalsMismatch(source, computed) {
  if (!isPlain(source) || !computed) return false;
  const pairs = [
    ['netCents', 'net'],
    ['vatCents', 'vat'],
    ['grossCents', 'gross']
  ];
  for (let i = 0; i < pairs.length; i++) {
    const actual = readCents(source, pairs[i][0], pairs[i][1]);
    if (actual === undefined) continue;
    if (actual === null || actual !== computed[pairs[i][0]]) return true;
  }
  const informative = readCents(source, 'informativeVatCents', 'informativeVat');
  const reverse = readCents(source, 'reverseChargeVatCents', 'reverseChargeVat');
  const stated = informative !== undefined ? informative : reverse;
  if (stated !== undefined && (stated === null || stated !== computed.informativeVatCents)) return true;
  const buckets = Array.isArray(own(source, 'buckets')) ? own(source, 'buckets')
    : Array.isArray(own(source, 'totalsByRate')) ? own(source, 'totalsByRate') : null;
  if (!buckets && Array.isArray(own(source,'vatBreakdown'))) {
    const groups = source.vatBreakdown.map(row => {
      const rateBps=percentToBps(own(row,'rate'));
      const regime=own(row,'reverseCharge')===true?'REVERSE_CHARGE_76A':regimeFromRate(rateBps);
      return {...row,rateBps,regime};
    });
    return totalsMismatch({buckets:groups}, computed);
  }
  if (!buckets) return false;
  if (buckets.length !== computed.buckets.length) return true;
  const expectedByKey = new Map();
  for (let i = 0; i < computed.buckets.length; i++) {
    const expected = computed.buckets[i];
    expectedByKey.set(expected.regime + ':' + String(expected.rateBps), expected);
  }
  const seenKeys = new Set();
  for (let i = 0; i < buckets.length; i++) {
    const row = buckets[i];
    if (!isPlain(row)) return true;
    const key = String(own(row, 'regime')) + ':' + String(own(row, 'rateBps'));
    if (seenKeys.has(key) || !expectedByKey.has(key)) return true;
    seenKeys.add(key);
    const expected = expectedByKey.get(key);
    if (readCents(row, 'netCents', 'net') !== expected.netCents) return true;
    if (readCents(row, 'vatCents', 'vat') !== expected.vatCents) return true;
    if (readCents(row, 'grossCents', 'gross') !== expected.grossCents) return true;
    const info = readCents(row, 'informativeVatCents', 'informativeVat');
    if (info !== undefined && info !== expected.informativeVatCents) return true;
  }
  return false;
}

function advisoryKind(documentKind, lines, jurisdiction) {
  if (jurisdiction && jurisdiction !== 'SI') return 'cross_border';
  const regimes = new Set(lines.map(line => line.regime));
  if (regimes.has('EXEMPT')) return 'exempt';
  if (regimes.has('REDUCED_5')) return 'reduced_5';
  if (regimes.has('REVERSE_CHARGE_76A')) return 'reverse_charge';
  if (regimes.has('REDUCED_95')) return 'reduced_95';
  if (documentKind === 'advance' || documentKind === 'credit_note' || documentKind === 'proforma') return documentKind;
  return 'invoice';
}

function statusIssued(document) {
  const status = typeof own(document, 'status') === 'string' ? own(document, 'status').toLowerCase() : '';
  return status !== '' && !ISSUED_STATUSES.has(status);
}

function officialNumber(document) {
  const number = String(own(document, 'no') || own(document, 'number') || own(document, 'docNo') || '').trim();
  return /^[A-Z]?\d+\/\d{4}$/.test(number);
}

function isImmutableDocument(document) {
  if (!isPlain(document)) return false;
  const archive = own(document, 'pdfArchive');
  if (isPlain(archive) && own(archive, 'status') === 'archived') return true;
  if (own(document, 'archived') === true) return true;
  if (!statusIssued(document) || !officialNumber(document)) return false;
  const kind = kindOf(document);
  return kind === 'invoice' || kind === 'credit_note' || kind === 'advance';
}

function advanceAmountCents(document) {
  if (hasOwn(document, 'advanceAmountCents')) {
    const value = own(document, 'advanceAmountCents');
    return isSafeCents(value) ? value : null;
  }
  if (hasOwn(document, 'advanceAmount')) return eurosToCents(own(document, 'advanceAmount'));
  return undefined;
}

function checkDocument(document, options) {
  const purpose = isPlain(options) && (own(options, 'purpose') === 'issue' || own(options, 'purpose') === 'finance-issue' || own(options, 'purpose') === 'pdf')
    ? own(options, 'purpose') : 'preview';
  const requireReference = isPlain(options) && own(options, 'requirePaymentReference') === true;
  const blockers = [];
  const warnings = [];
  const seen = new Set();
  const input = isPlain(document) ? document : {};
  const detected = jurisdictionOf(input);
  const company = readProvided(input, options, 'companyId');
  const currency = readProvided(input, options, 'currency');
  const language = readProvided(input, options, 'language');
  const profiles = readProvided(input, options, 'companyProfiles');
  const optionTax = readProvided(input, options, 'taxJurisdiction');
  const optionJurisdiction = readProvided(input, options, 'jurisdiction');
  const scopeInput = {};
  if (optionTax.present) scopeInput.taxJurisdiction = optionTax.value;
  else if (hasOwn(input, 'taxJurisdiction')) scopeInput.taxJurisdiction = own(input, 'taxJurisdiction');
  if (optionJurisdiction.present) scopeInput.jurisdiction = optionJurisdiction.value;
  else if (detected.invalid) scopeInput.jurisdiction = 'XX';
  else if (detected.explicit && detected.code) scopeInput.jurisdiction = detected.code;
  else if (!company.present && !profiles.present) scopeInput.jurisdiction = 'SI';
  if (company.present) scopeInput.companyId = company.value;
  if (profiles.present) scopeInput.companyProfiles = profiles.value;
  if (currency.present) scopeInput.currency = currency.value;
  if (language.present) scopeInput.language = language.value;
  const scope = resolveLegalScope(scopeInput);
  const jurisdictionCode = !detected.invalid && typeof scope.jurisdiction === 'string' && /^[A-Z]{2}$/.test(scope.jurisdiction)
    ? scope.jurisdiction
    : scope.supported?detected.code:scope.taxJurisdiction;
  const date = dateOf(input);
  const documentKind = kindOf(input);

  if (detected.invalid || (jurisdictionCode && jurisdictionCode !== 'SI') || scope.supported !== true) {
    pushCode(blockers, seen, 'foreign-jurisdiction');
    pushCode(blockers, seen, 'unsupported-jurisdiction');
  }
  if (scope.blockers.indexOf('non-eur-currency-unverified') !== -1) {
    pushCode(blockers, seen, 'non-eur-currency-unverified');
  }
  if (!isIsoDate(date)) pushCode(blockers, seen, 'invalid-date');
  if (!documentKind) pushCode(blockers, seen, 'unknown-document-kind');

  const context = copyContext(input);
  const profile = own(input,'taxProfile');
  const customer = own(input,'customer');
  if (hasOwn(input,'type') && hasOwn(input,'documentKind') && kindOf({type:input.type}) !== documentKind ||
      Array.isArray(input.items) && hasOwn(input,'lines')) pushCode(blockers,seen,'ambiguous-document');
  if (['invoice','advance','credit_note'].includes(documentKind)) {
    const methods = [own(input,'payMethod'),own(input,'paymentMethod'),own(input,'paymentType')];
    if (methods.some(method => method != null && !['TRR','BANK','BANK_TRANSFER','SEPA','UPN'].includes(String(method).trim().toUpperCase())))
      pushCode(blockers,seen,'fiscal-verification-required');
  }
  if ([own(profile,'country'),own(customer,'country'),own(context,'customerCountry')].some(country=>country && country!=='SI'))
    pushCode(blockers,seen,'customer-country');
  if (documentKind === 'credit_note') {
    const number = referenceNumber(input, context);
    if (!number) pushCode(blockers, seen, 'credit-note-reference');
    else context.originalDocNumber = number;
    if (!trimmed(context.originalRuleVersion)) context.originalRuleVersion = RULE_VERSION;
  }

  const lines = engineLines(input);
  const prepared = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line.invalid || !REGIME_FROM_ALIAS.has(line.regime) && !['STANDARD', 'REDUCED_95', 'REDUCED_5', 'REVERSE_CHARGE_76A', 'EXEMPT', 'OUT_OF_SCOPE'].includes(line.regime)) {
      prepared.push({regime: line && line.regime, rateBps: line && line.rateBps, netCents: line && line.netCents, invalid: true});
      continue;
    }
    const regime = REGIME_FROM_ALIAS.get(line.regime) || line.regime;
    prepared.push({regime, rateBps: line.rateBps, netCents: line.netCents, billedVatCents: line.billedVatCents});
    if (regime === 'EXEMPT') pushCode(blockers, seen, 'exempt-94-draft');
    if (regime === 'REDUCED_5') pushCode(blockers, seen, 'reduced-5-locked');
    if (regime === 'REVERSE_CHARGE_76A' && isSafeCents(line.billedVatCents) && line.billedVatCents !== 0) {
      pushCode(blockers, seen, 'reverse-charge-vat-billed');
    }
  }

  const usable = prepared.filter(line => line && !line.invalid);
  let evaluated = null;
  if (usable.length > 0 && documentKind && isIsoDate(date)) {
    try {
      const engineQuery = {
        jurisdiction: jurisdictionCode || 'XX',
        date,
        documentKind,
        lines: usable.map(line => ({regime: line.regime, rateBps: line.rateBps, netCents: line.netCents})),
        context
      };
      if (currency.present) engineQuery.currency = currency.value;
      if (language.present) engineQuery.language = language.value;
      if (company.present) engineQuery.companyId = company.value;
      if (profiles.present) engineQuery.companyProfiles = profiles.value;
      evaluated = engine.evaluateTaxRule(engineQuery);
    } catch {
      evaluated = null;
    }
  }
  const engineIssues = evaluated && Array.isArray(evaluated.issues) ? evaluated.issues : [];
  for (let i = 0; i < engineIssues.length; i++) {
    if (typeof engineIssues[i] === 'string') pushCode(blockers, seen, engineIssues[i]);
  }
  if (usable.length === 0 || prepared.some(line => line.invalid)) pushCode(blockers, seen, 'invalid-lines');

  const computed = evaluated && Array.isArray(evaluated.buckets) && isSafeCents(evaluated.netCents) ? {
    netCents: evaluated.netCents,
    vatCents: evaluated.vatCents,
    grossCents: evaluated.grossCents,
    informativeVatCents: evaluated.informativeVatCents,
    buckets: evaluated.buckets.map(bucket => ({
      regime: bucket.regime,
      rateBps: bucket.rateBps,
      netCents: bucket.netCents,
      vatCents: bucket.vatCents,
      grossCents: bucket.grossCents,
      informativeVatCents: bucket.informativeVatCents
    }))
  } : null;

  if (prepared.some(line => line.regime === 'REVERSE_CHARGE_76A')) {
    if ((own(profile,'recipientStatus') && profile.recipientStatus !== 'regular-si') ||
        (own(customer,'vatId') && trimmed(customer.vatId).replace(/\s/g,'').toUpperCase() !== context.customerVatId) ||
        (own(profile,'supplyType') === 'goods')) pushCode(blockers,seen,'tax-profile-conflict');
    const issuer = issuerVatId(input);
    if (issuer !== null && !/^SI\d{8}$/.test(issuer)) pushCode(blockers, seen, 'reverse-charge-issuer-vat-id');
    if (computed && computed.buckets.some(row=>row.regime==='REVERSE_CHARGE_76A' && row.vatCents!==0)) pushCode(blockers, seen, 'reverse-charge-vat-billed');
    const statedVat = readCents(own(input, 'totals'), 'vatCents', 'vat');
    if (statedVat !== undefined && statedVat !== 0 && prepared.every(line => line.regime === 'REVERSE_CHARGE_76A')) {
      pushCode(blockers, seen, 'reverse-charge-vat-billed');
    }
  }

  if (prepared.some(line => line.rateBps===950) && ['goods','service'].includes(own(profile,'supplyType')))
    pushCode(blockers,seen,'tax-profile-conflict');
  if (documentKind === 'advance' && input.paidDate && input.paidDate!==context.paymentReceivedDate)
    pushCode(blockers,seen,'advance-payment-date');
  if (documentKind === 'advance' && isIsoDate(date) && isIsoDate(context.paymentReceivedDate) && context.paymentReceivedDate > date) {
    pushCode(blockers, seen, 'advance-payment-after-issue');
  }
  if (documentKind === 'advance' && computed) {
    const amount = advanceAmountCents(input);
    if (amount !== undefined) {
      const mode = own(input, 'advanceAmountMode') === 'net' ? 'netCents' : 'grossCents';
      if (amount === null || amount !== computed[mode]) pushCode(blockers, seen, 'advance-amount-mismatch');
    }
  }

  const statedReference = explicitPaymentReference(input);
  if (statedReference !== undefined) {
    const refs=PAYMENT_REFERENCE_KEYS.filter(key=>hasOwn(input,key)).map(key=>input[key]);
    const conflict=refs.some(ref=>paymentReferenceIssue(ref)!==null||ref.replace(' ','')!==String(statedReference).replace(' ',''));
    const issue = conflict?'invalid-payment-reference':paymentReferenceIssue(statedReference);
    if (issue) pushCode(blockers, seen, issue);
  } else if ((requireReference || (purpose === 'issue' && statusIssued(input))) && (documentKind === 'invoice' || documentKind === 'advance')) {
    const derived = derivedSi00(input);
    if (!derived || paymentReferenceIssue(derived)) pushCode(blockers, seen, 'payment-reference-required');
  }

  if (computed) {
    if (totalsMismatch(own(input, 'previewTotals'), computed) || totalsMismatch(own(input, 'pdfTotals'), computed)) {
      pushCode(blockers, seen, 'totals-mismatch');
    }
    const compareStored = purpose !== 'preview' || hasOwn(input, 'totals');
    if (compareStored && totalsMismatch(own(input, 'totals'), computed)) pushCode(blockers, seen, 'totals-mismatch');
  }

  if (interestPresent(input)) {
    const rule = lateInterestRule();
    if(monthlyCharge(own(input,'notes'))||monthlyCharge(own(own(input,'settingsSnapshot'),'pdfPaymentTerm')))pushCode(blockers,seen,'monthly-fee-review');
    else if (!rule || rule.status !== 'approved') pushCode(blockers, seen, 'late-interest-unlisted');
    else pushCode(blockers, seen, 'late-interest-override');
  } else if (dueDatePresent(input)) warnings.push(warning('late-interest-not-listed'));

  if (documentKind === 'proforma') warnings.push(warning('proforma-non-fiscal'));

  const clauseIds = new Set();
  if (evaluated && typeof evaluated.ruleId === 'string') {
    evaluated.ruleId.split(',').forEach(id => {
      if (knownRuleId(id)) clauseIds.add(id);
    });
  }
  blockers.forEach(item => {
    if (item.ruleId) clauseIds.add(item.ruleId);
  });
  if (jurisdictionCode==='SI' && documentKind!=='proforma' && computed && ruleInForce('SI-invoice-fields-82-2026',date)) clauseIds.add('SI-invoice-fields-82-2026');
  if (jurisdictionCode==='SI' && prepared.some(line=>line.regime==='REVERSE_CHARGE_76A'&&line.rateBps===950)) {
    const limit=require('./decisions-si.json').socialAreaM2[context.buildingType];
    const housingRule=limit&&context.areaM2<=limit?'SI-vat-reduced-95-social-2026':'SI-vat-reduced-95-private-2026';
    if(ruleInForce(housingRule,date))clauseIds.add(housingRule);
  }
  if (computed && ruleInForce('SI-rounding-139-2026', date)) clauseIds.add('SI-rounding-139-2026');
  if (documentKind === 'advance' && ruleInForce('SI-advance-33-2026', date)) clauseIds.add('SI-advance-33-2026');
  if (documentKind === 'credit_note' && ruleInForce('SI-credit-note-39-2026', date)) clauseIds.add('SI-credit-note-39-2026');

  let legalAdvisory;
  try {
    const advisoryOptions = {
      jurisdiction: jurisdictionCode || 'XX',
      date,
      context
    };
    if (currency.present) advisoryOptions.currency = currency.value;
    if (language.present) advisoryOptions.language = language.value;
    if (company.present) advisoryOptions.companyId = company.value;
    if (profiles.present) advisoryOptions.companyProfiles = profiles.value;
    legalAdvisory = advisory.legalContext(advisoryKind(documentKind, prepared, jurisdictionCode), advisoryOptions);
  } catch {
    legalAdvisory = closedAdvisory();
  }
  if (legalAdvisory && Array.isArray(legalAdvisory.citations)) {
    legalAdvisory.citations.forEach(item => {
      const id = knownRuleId(own(item, 'ruleId'));
      if (id) clauseIds.add(id);
    });
  }

  if(!scope.supported||jurisdictionCode!=='SI')clauseIds.clear();
  const legalClauses = Array.from(clauseIds).sort().map(copyClause).filter(Boolean);
  const legalText = legalClauses.map(clause => clause.clauseText).join('\n');
  const totals = computed ? {
    netCents: computed.netCents,
    vatCents: computed.vatCents,
    grossCents: computed.grossCents,
    informativeVatCents: computed.informativeVatCents
  } : emptyTotals();
  const canIssue = blockers.length === 0 && evaluated && evaluated.canIssue === true && legalAdvisory && legalAdvisory.canIssue === true;
  const result = {
    ok: canIssue === true,
    canIssue: canIssue === true,
    requiresReview: canIssue !== true,
    jurisdiction: jurisdictionCode,
    date: isIsoDate(date) ? date : null,
    documentKind,
    blockers,
    warnings,
    legalText,
    legalClauses,
    totalsByRate: computed ? computed.buckets : [],
    totals,
    advisory: legalAdvisory || closedAdvisory()
  };
  if (company.present) result.companyId = scope.companyId;
  if (currency.present) result.currency = scope.currency;
  if (language.present) result.language = scope.language;
  return deepFreeze(result);
}

function refusal(code, result) {
  const error = new Error(code);
  error.code = code;
  error.result = result;
  return error;
}

function assertDocumentCanIssue(document, options) {
  const purposeOptions = {purpose: 'issue'};
  if (isPlain(options) && own(options, 'requirePaymentReference') === true) purposeOptions.requirePaymentReference = true;
  const result = checkDocument(document, purposeOptions);
  if (isImmutableDocument(document)) throw refusal('immutable-document', result);
  if (result.canIssue !== true || result.blockers.length > 0) throw refusal('document-blocked', result);
  return result;
}

function financeIssueGate(document) {
  const kind=kindOf(document);
  const check=checkDocument(document,{purpose:'finance-issue',requirePaymentReference:kind==='invoice'||kind==='advance'});
  return check.canIssue===true ? null : check;
}

module.exports = {
  checkDocument,
  assertDocumentCanIssue,
  isImmutableDocument,
  financeIssueGate,monthlyCharge
};
