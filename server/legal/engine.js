'use strict';

const {createRegistry, loadPackForJurisdiction, resolveLegalScope} = require('./registry');
const jurisdictions = require('./jurisdictions.json');
const siLoaded = loadPackForJurisdiction('SI');
if (!siLoaded.ok || !Array.isArray(siLoaded.rules)) throw new Error('SI jurisdiction pack is not available');
const siPack = siLoaded.rules;

const RULE_VERSION = 'SI-2026';
const release=require('./release');
const decisions = deepFreeze(release.table);
const REGIMES = Object.freeze(Object.keys(decisions.ratesBps));
if (decisions.sources.some(id => !siPack.some(row => row.id === id && row.status === 'approved'))) {
  throw new Error('V odločitveni tabeli manjka potrjen vir.');
}
const DOCUMENT_KINDS = Object.freeze(['invoice', 'advance', 'credit_note', 'proforma']);

const REGIME_ALIASES = new Map([
  ['STANDARD', 'STANDARD'],
  ['standard', 'STANDARD'],
  ['REDUCED_95', 'REDUCED_95'],
  ['REDUCED_5', 'REDUCED_5'],
  ['REVERSE_CHARGE_76A', 'REVERSE_CHARGE_76A'],
  ['reverse', 'REVERSE_CHARGE_76A'],
  ['EXEMPT', 'EXEMPT'],
  ['exempt', 'EXEMPT'],
  ['OUT_OF_SCOPE', 'OUT_OF_SCOPE']
]);

const DOCUMENT_KIND_SET = new Set(DOCUMENT_KINDS);
const SUPPLY_TYPES = new Set([
  'install_with_material',
  'basic_programming',
  'advanced_programming',
  'supply_only'
]);
const BUILDING_TYPES = new Set(['flat', 'house']);
const WORK_TYPES = new Set(['new_build', 'renovation']);

const registry = createRegistry(siPack, jurisdictions);

function hasOwn(value, key) {
  return value !== null && typeof value === 'object' && Object.prototype.hasOwnProperty.call(value, key);
}

function own(value, key) {
  return hasOwn(value, key) ? value[key] : undefined;
}

function isPlain(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isSafeCents(value) {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

function isRateBps(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 10000;
}

function pushIssue(issues, code) {
  if (!issues.includes(code)) issues.push(code);
}

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  const names = Object.getOwnPropertyNames(value);
  for (let i = 0; i < names.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, names[i]);
    if (descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value')) deepFreeze(descriptor.value);
  }
  return Object.freeze(value);
}

function toSafeNumber(value) {
  const asNumber = Number(value);
  if (!Number.isSafeInteger(asNumber) || BigInt(asNumber) !== value) {
    throw new TypeError('amount exceeds a safe integer');
  }
  return asNumber;
}

function roundHalfAwayFromZero(numerator, denominator) {
  const negative = numerator < 0n;
  const absolute = negative ? -numerator : numerator;
  const rounded = (absolute + denominator / 2n) / denominator;
  return negative ? -rounded : rounded;
}

function calculateVat(netCents, rateBasisPoints) {
  if (!isSafeCents(netCents)) throw new TypeError('netCents must be a safe integer');
  if (!isRateBps(rateBasisPoints)) throw new TypeError('rateBasisPoints must be an integer from 0 to 10000');
  const net = BigInt(netCents);
  const rate = BigInt(rateBasisPoints);
  const vat = roundHalfAwayFromZero(net * rate, 10000n);
  const gross = net + vat;
  return deepFreeze({
    netCents: toSafeNumber(net),
    rateBasisPoints: toSafeNumber(rate),
    vatCents: toSafeNumber(vat),
    grossCents: toSafeNumber(gross)
  });
}

function calculateGroupedTotals(lines) {
  if (!Array.isArray(lines)) throw new TypeError('lines must be an array');
  const groups = new Map();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!isPlain(line)) throw new TypeError(`line ${i} must be an object`);
    const regime = REGIME_ALIASES.get(own(line, 'regime'));
    if (!regime) throw new TypeError(`line ${i} regime is unknown`);
    const rateBps = own(line, 'rateBps');
    const netCents = own(line, 'netCents');
    if (!isRateBps(rateBps)) throw new TypeError(`line ${i} rateBasisPoints must be an integer from 0 to 10000`);
    if (!isSafeCents(netCents)) throw new TypeError(`line ${i} netCents must be a safe integer`);
    const key = regime + '\0' + String(rateBps);
    let group = groups.get(key);
    if (!group) {
      group = {regime, rateBps, net: 0n};
      groups.set(key, group);
    }
    group.net += BigInt(netCents);
  }

  const ordered = Array.from(groups.values()).sort((left, right) => {
    if (left.regime < right.regime) return -1;
    if (left.regime > right.regime) return 1;
    return left.rateBps - right.rateBps;
  });

  const buckets = [];
  let net = 0n;
  let vat = 0n;
  let gross = 0n;
  let informative = 0n;
  for (let i = 0; i < ordered.length; i++) {
    const group = ordered[i];
    const netCents = toSafeNumber(group.net);
    let vatCents = 0;
    let grossCents = netCents;
    let informativeVatCents = 0;
    if (group.regime === 'REVERSE_CHARGE_76A') {
      informativeVatCents = calculateVat(netCents, group.rateBps).vatCents;
    } else {
      const calculated = calculateVat(netCents, group.rateBps);
      vatCents = calculated.vatCents;
      grossCents = calculated.grossCents;
    }
    net += BigInt(netCents);
    vat += BigInt(vatCents);
    gross += BigInt(grossCents);
    informative += BigInt(informativeVatCents);
    buckets.push({regime: group.regime, rateBps: group.rateBps, netCents, vatCents, grossCents, informativeVatCents});
  }

  return deepFreeze({
    netCents: toSafeNumber(net),
    vatCents: toSafeNumber(vat),
    grossCents: toSafeNumber(gross),
    informativeVatCents: toSafeNumber(informative),
    buckets
  });
}

function rateIssue(regime, rateBps) {
  if (!isRateBps(rateBps)) return 'invalid-rate';
  if (!own(decisions.ratesBps, regime)?.includes(rateBps)) return 'rate-regime-mismatch';
  return null;
}

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function housingDecision(context) {
  const issues = [];
  if (!isPlain(context)) {
    issues.push('reduced-95-context');
    return {issues, topic: null};
  }
  if (own(context, 'isSubcontractor') === true) issues.push('reduced-95-subcontractor');
  if (own(context, 'isInvestor') !== true) issues.push('reduced-95-not-investor');
  if (own(context, 'permanentResidence') !== true) issues.push('reduced-95-residence');
  const buildingType = own(context, 'buildingType');
  if (!BUILDING_TYPES.has(buildingType)) issues.push('reduced-95-building');
  const area = own(context, 'areaM2');
  const areaOk = typeof area === 'number' && Number.isFinite(area) && area > 0;
  if (!areaOk) issues.push('reduced-95-area');
  const workType = own(context, 'workType');
  if (!WORK_TYPES.has(workType)) issues.push('reduced-95-work-type');
  if (own(context, 'supplyType') === 'supply_only') issues.push('reduced-95-supply-only');
  if (issues.length > 0 || !areaOk) return {issues, topic: null};

  const social = area <= decisions.socialAreaM2[buildingType];
  if (social) return {issues, topic: 'vat-reduced-95-social'};
  if (workType !== 'renovation') issues.push('reduced-95-private-new-build');
  const share = own(context, 'materialSharePct');
  if (typeof share !== 'number' || !Number.isFinite(share) || share < 0 || share > decisions.privateRenovationMaxMaterialPct) {
    issues.push('reduced-95-material-share');
  }
  return {issues, topic: 'vat-reduced-95-private'};
}

function reverseIssues(context) {
  const issues = [];
  if (!isPlain(context)) return ['reverse-charge-context'];
  const vatId = own(context, 'customerVatId');
  if (typeof vatId !== 'string' || !/^SI\d{8}$/.test(vatId)) issues.push('reverse-charge-vat-id');
  if (own(context, 'fursStatus') !== 'regular-si') issues.push('reverse-charge-furs-status');
  if (!nonEmpty(own(context, 'propertyAddress'))) issues.push('reverse-charge-property');
  const supply = own(context, 'supplyType');
  if (!SUPPLY_TYPES.has(supply)) issues.push('reverse-charge-supply-type');
  if (supply === 'supply_only') issues.push('reverse-charge-supply-only');
  if (supply === 'advanced_programming') issues.push('reverse-charge-advanced-programming');
  if (supply === 'basic_programming' && own(context, 'partOfConstruction') !== true)
    issues.push('reverse-charge-construction-unconfirmed');
  if (hasOwn(context, 'issuerStatus') && own(context, 'issuerStatus') !== 'regular-si')
    issues.push('reverse-charge-issuer-status');
  return issues;
}

function sourcesOf(record) {
  if (!record) return [];
  const urls = [];
  if (typeof record.sourceUrl === 'string') urls.push(record.sourceUrl);
  if (typeof record.guidanceUrl === 'string') urls.push(record.guidanceUrl);
  return urls;
}

function decision(fields) {
  const issues = fields.issues || [];
  const canIssue = fields.canIssue === true && issues.length === 0;
  return deepFreeze({
    ok: canIssue,
    canIssue,
    requiresReview: !canIssue,
    jurisdiction: fields.jurisdiction === undefined ? null : fields.jurisdiction,
    date: fields.date === undefined ? null : fields.date,
    documentKind: fields.documentKind === undefined ? null : fields.documentKind,
    regime: fields.regime === undefined ? null : fields.regime,
    rateBps: fields.rateBps === undefined ? null : fields.rateBps,
    netCents: fields.netCents === undefined ? null : fields.netCents,
    vatCents: fields.vatCents === undefined ? 0 : fields.vatCents,
    grossCents: fields.grossCents === undefined ? null : fields.grossCents,
    informativeVatCents: fields.informativeVatCents === undefined ? 0 : fields.informativeVatCents,
    clauseText: fields.clauseText || '',
    ruleId: fields.ruleId === undefined ? null : fields.ruleId,
    ruleVersion: RULE_VERSION,
    sources: fields.sources || [],
    issues,
    buckets: fields.buckets || []
  });
}

function evaluateCharge(regimeRaw, rateBps, netCents, context, jurisdiction, taxPoint) {
  const issues = [];
  const regime = typeof regimeRaw === 'string' ? REGIME_ALIASES.get(regimeRaw) || null : null;
  if (!regime) pushIssue(issues, 'unknown-regime');
  if (!isSafeCents(netCents)) pushIssue(issues, 'invalid-net');
  const mismatch = regime ? rateIssue(regime, rateBps) : (isRateBps(rateBps) ? null : 'invalid-rate');
  if (mismatch) pushIssue(issues, mismatch);

  let topic = null;
  const rateOk = !issues.includes('rate-regime-mismatch') && !issues.includes('invalid-rate') && !issues.includes('unknown-regime');
  if (regime === 'REDUCED_95' && rateOk) {
    const housing = housingDecision(context);
    housing.issues.forEach(code => pushIssue(issues, code));
    topic = housing.topic;
  } else if (regime === 'REVERSE_CHARGE_76A' && rateOk) {
    reverseIssues(context).forEach(code => pushIssue(issues, code));
    if (rateBps === 950) {
      const housing = housingDecision(context);
      housing.issues.forEach(code => pushIssue(issues, code));
      if (housing.topic && !registry.resolve({jurisdiction, topic: housing.topic, date: taxPoint}).canIssue)
        pushIssue(issues, 'missing-approved-rule');
    }
    topic = 'vat-reverse-charge-76a';
  } else if (regime === 'REDUCED_5') {
    pushIssue(issues, 'reduced-5-locked');
    if (rateOk) topic = 'vat-reduced-5';
  } else if (regime === 'STANDARD' && rateOk) {
    topic = 'vat-standard';
  } else if (regime === 'EXEMPT' && rateOk) {
    topic = 'vat-exempt-94';
  } else if (regime === 'OUT_OF_SCOPE' && rateOk) {
    pushIssue(issues, 'out-of-scope-unverified');
  }

  let rule = null;
  if (topic && registry.isValidIsoDate(taxPoint)) {
    rule = registry.resolve({jurisdiction, topic, date: taxPoint});
    if (rule.canIssue !== true) rule.issues.forEach(code => pushIssue(issues, code));
    if (rule.records.length === 1 && rule.records[0].priority === 'COMPANY') pushIssue(issues, 'company-cannot-issue');
  }

  const record = rule && rule.records.length === 1 ? rule.records[0] : null;
  const mathReady = Boolean(regime) && isSafeCents(netCents) && rateOk;
  return {
    regime,
    rateBps: isRateBps(rateBps) ? rateBps : null,
    netCents: isSafeCents(netCents) ? netCents : null,
    issues,
    mathReady,
    clauseText: record && typeof record.clauseText === 'string' ? record.clauseText : '',
    ruleId: record ? record.id : null,
    sources: sourcesOf(record)
  };
}

function evaluateTaxRule(input) {
  const query = isPlain(input) ? input : {};
  const jurisdiction = own(query, 'jurisdiction');
  const date = own(query, 'date');
  const jurisdictionCode = typeof jurisdiction === 'string' ? jurisdiction : null;
  const dateValue = typeof date === 'string' ? date : null;
  const documentKind = hasOwn(query, 'documentKind') ? own(query, 'documentKind') : 'invoice';
  const context = hasOwn(query, 'context') ? own(query, 'context') : {};
  const shell = {
    jurisdiction: jurisdictionCode,
    date: dateValue,
    documentKind: DOCUMENT_KIND_SET.has(documentKind) ? documentKind : null
  };

  if (!registry.isValidIsoDate(dateValue)) return decision(Object.assign({}, shell, {issues: ['invalid-date']}));
  const scopeInput = {};
  if (typeof jurisdictionCode === 'string') scopeInput.jurisdiction = jurisdictionCode;
  if (hasOwn(query, 'taxJurisdiction')) scopeInput.taxJurisdiction = own(query, 'taxJurisdiction');
  if (hasOwn(query, 'currency')) scopeInput.currency = own(query, 'currency');
  if (hasOwn(query, 'language')) scopeInput.language = own(query, 'language');
  if (hasOwn(query, 'companyId')) scopeInput.companyId = own(query, 'companyId');
  if (hasOwn(query, 'companyProfiles')) scopeInput.companyProfiles = own(query, 'companyProfiles');
  const scope = resolveLegalScope(scopeInput);
  if (!scope.supported || scope.jurisdiction !== jurisdictionCode) {
    return decision(Object.assign({}, shell, {issues: ['unsupported-jurisdiction']}));
  }
  if (!DOCUMENT_KIND_SET.has(documentKind)) {
    return decision(Object.assign({}, shell, {issues: ['unknown-document-kind']}));
  }

  const documentIssues = [];
  if (scope.blockers.includes('invalid-language')) pushIssue(documentIssues, 'invalid-language');
  if (!release.current.matchesPin) pushIssue(documentIssues, 'unreviewed-ruleset');
  if (scope.blockers.indexOf('non-eur-currency-unverified') !== -1) pushIssue(documentIssues, 'non-eur-currency-unverified');
  if (isPlain(context) && hasOwn(context, 'customerCountry') && own(context, 'customerCountry') !== 'SI') {
    pushIssue(documentIssues, 'customer-country');
  }
  let taxPoint = dateValue;
  if (documentKind === 'advance') {
    const paid = isPlain(context) ? own(context, 'paymentReceivedDate') : undefined;
    if (!registry.isValidIsoDate(paid)) pushIssue(documentIssues, 'advance-payment-date');
    else {
      taxPoint = paid;
      if (paid > dateValue) pushIssue(documentIssues, 'advance-payment-after-issue');
    }
  }
  if (documentKind === 'credit_note') {
    const number = isPlain(context) ? own(context, 'originalDocNumber') : undefined;
    const version = isPlain(context) ? own(context, 'originalRuleVersion') : undefined;
    if (!nonEmpty(number) || version !== RULE_VERSION) pushIssue(documentIssues, 'credit-note-original');
  }

  // Both the issue date and the tax point must be covered by this ruleset.
  for (const point of new Set([dateValue, taxPoint])) {
    if (point < decisions.validFrom || point > decisions.validUntil || jurisdictionCode !== decisions.jurisdiction) {
      const result = registry.resolve({jurisdiction: jurisdictionCode, topic: 'vat-standard', date: point});
      pushIssue(documentIssues, result.issues[0] || 'missing-approved-rule');
    }
  }
  const lineMode = hasOwn(query, 'lines');
  const charges = [];
  if (lineMode) {
    const lines = own(query, 'lines');
    if (!Array.isArray(lines) || lines.length === 0) {
      return decision(Object.assign({}, shell, {issues: documentIssues.concat(['invalid-lines'])}));
    }
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!isPlain(line)) {
        charges.push({
          regime: null,
          rateBps: null,
          netCents: null,
          issues: ['invalid-lines'],
          mathReady: false,
          clauseText: '',
          ruleId: null,
          sources: []
        });
        continue;
      }
      charges.push(evaluateCharge(
        own(line, 'regime'),
        own(line, 'rateBps'),
        own(line, 'netCents'),
        context,
        jurisdictionCode,
        taxPoint
      ));
    }
  } else {
    charges.push(evaluateCharge(
      own(query, 'regime'),
      own(query, 'rateBps'),
      own(query, 'netCents'),
      context,
      jurisdictionCode,
      taxPoint
    ));
  }

  const issues = documentIssues.slice();
  charges.forEach(charge => charge.issues.forEach(code => pushIssue(issues, code)));

  let totals = null;
  if (charges.every(charge => charge.mathReady)) {
    try {
      totals = calculateGroupedTotals(charges.map(charge => ({
        regime: charge.regime,
        rateBps: charge.rateBps,
        netCents: charge.netCents
      })));
    } catch {
      pushIssue(issues, 'invalid-lines');
    }
  }

  const regimes = [];
  const rates = [];
  const clauses = [];
  const ids = [];
  const sources = [];
  const seenSources = new Set();
  charges.forEach(charge => {
    if (charge.regime && regimes.indexOf(charge.regime) === -1) regimes.push(charge.regime);
    if (charge.rateBps !== null && rates.indexOf(charge.rateBps) === -1) rates.push(charge.rateBps);
    if (charge.clauseText && clauses.indexOf(charge.clauseText) === -1) clauses.push(charge.clauseText);
    if (charge.ruleId && ids.indexOf(charge.ruleId) === -1) ids.push(charge.ruleId);
    charge.sources.forEach(url => {
      if (!seenSources.has(url)) {
        seenSources.add(url);
        sources.push(url);
      }
    });
  });
  ids.sort();

  const canIssue = issues.length === 0 && charges.length > 0 && charges.every(charge => charge.issues.length === 0);
  return decision({
    canIssue,
    jurisdiction: jurisdictionCode,
    date: dateValue,
    documentKind,
    regime: regimes.length === 1 ? regimes[0] : null,
    rateBps: rates.length === 1 ? rates[0] : null,
    netCents: totals ? totals.netCents : null,
    vatCents: totals ? totals.vatCents : 0,
    grossCents: totals ? totals.grossCents : null,
    informativeVatCents: totals ? totals.informativeVatCents : 0,
    clauseText: clauses.join('\n'),
    ruleId: ids.length === 0 ? null : ids.join(','),
    sources,
    issues,
    buckets: totals ? totals.buckets : []
  });
}

function review(input) {
  return evaluateTaxRule(input);
}

module.exports = {
  RULE_VERSION,
  REGIMES,
  DOCUMENT_KINDS,
  calculateVat,
  calculateGroupedTotals,
  evaluateTaxRule,
  review
};
