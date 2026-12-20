'use strict';

// Read-only legal review for informative settlements and official payroll.
// Official payslips stay fail-closed until PLA-03 statutory rules and the
// accountant comparison are approved (owner decision, 2026-12-18).
// This module does not calculate statutory compensation, tax, or benefit caps.

const {createRegistry, loadPackForJurisdiction, resolveLegalScope} = require('./registry');
const advisory = require('./advisory');
const jurisdictions = require('./jurisdictions.json');
const siLoaded = loadPackForJurisdiction('SI');
if (!siLoaded.ok || !Array.isArray(siLoaded.rules)) throw new Error('SI jurisdiction pack is not available');
const siPack = siLoaded.rules;
const {inspectBenefits, BENEFIT_FIELDS} = require('../payroll-benefits');

const PAYROLL_ISSUANCE_APPROVED = false;
const PACK_START = '2026-01-01';
const FUTURE_START = '2027-01-01';
const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const BENEFIT_FIELD_SET = new Set(BENEFIT_FIELDS);
const STATUTORY_BENEFITS = new Set(['malica', 'prevoz', 'bonusi', 'stimulacije', 'nadure', 'prazniki', 'odtegljaji']);
const IMMUTABLE_STATUSES = new Set([
  'final',
  'finalized',
  'archived',
  'issued',
  'locked',
  'zaklenjeno',
  'arhivirano',
  'izdano'
]);

const SETTLEMENT_LABEL = 'Informativni interni obračun. To ni uradna plačilna lista.';
const PAYROLL_LABEL = 'Uradna plačilna lista. Izdaja ni dovoljena, dokler računovodja ne potrdi preverjenih plačnih pravil.';
const CLOSED_LABEL = 'Pravni pregled plače ali obračuna ni zaključen. Pregled je obvezen.';
const ISSUE_MESSAGE = 'Uradne plačilne liste ni dovoljeno izdati.';
const IMMUTABLE_MESSAGE = 'Zaklenjenega ali arhiviranega plačnega zapisa ni dovoljeno izdati ali spreminjati.';

const KIND_ALIAS = new Map([
  ['payroll', 'payroll'],
  ['placa', 'payroll'],
  ['place', 'payroll'],
  ['placilna-lista', 'payroll'],
  ['payslip', 'payroll'],
  ['settlement', 'settlement'],
  ['obracun', 'settlement'],
  ['informative', 'settlement'],
  ['people', 'settlement'],
  ['projects', 'settlement']
]);

const ABSENCE_ALIAS = new Map([
  ['leave', 'dopust'],
  ['dopust', 'dopust'],
  ['annual', 'dopust'],
  ['annual-leave', 'dopust'],
  ['letni-dopust', 'dopust'],
  ['sick', 'bolniska'],
  ['bolniska', 'bolniska'],
  ['sick-leave', 'bolniska'],
  ['holiday', 'praznik'],
  ['praznik', 'praznik'],
  ['prazniki', 'praznik'],
  ['collective', 'kolektivni-dopust'],
  ['collective-leave', 'kolektivni-dopust'],
  ['kolektivni', 'kolektivni-dopust'],
  ['kolektivni-dopust', 'kolektivni-dopust'],
  ['kolektivni dopust', 'kolektivni-dopust'],
  ['unpaid', 'neplacana'],
  ['unpaid-leave', 'neplacana'],
  ['neplacana', 'neplacana'],
  ['neplacana-odsotnost', 'neplacana'],
  ['neplacana odsotnost', 'neplacana']
]);

const BENEFIT_ALIAS = new Map([
  ['malica', 'malica'],
  ['meal', 'malica'],
  ['prevoz', 'prevoz'],
  ['transport', 'prevoz'],
  ['bonus', 'bonusi'],
  ['bonusi', 'bonusi'],
  ['stimulacija', 'stimulacije'],
  ['stimulacije', 'stimulacije'],
  ['nadure', 'nadure'],
  ['overtime', 'nadure'],
  ['praznik', 'prazniki'],
  ['prazniki', 'prazniki'],
  ['holiday-pay', 'prazniki'],
  ['odtegljaj', 'odtegljaji'],
  ['odtegljaji', 'odtegljaji'],
  ['deduction', 'odtegljaji'],
  ['deductions', 'odtegljaji']
]);

const FIELD_KIND = new Map([
  ['meal', 'malica'],
  ['mealPerDay', 'malica'],
  ['mealMinHours', 'malica'],
  ['transport', 'prevoz'],
  ['commuteKm', 'prevoz'],
  ['kmRate', 'prevoz'],
  ['bonus', 'bonusi'],
  ['deductions', 'odtegljaji'],
  ['hourlyRate', 'osnova'],
  ['monthlySalary', 'osnova']
]);

const BLOCKER_TEXT = new Map([
  ['accountant-verification-required', 'Uradna plačilna lista zahteva potrditev računovodje. Izdaja ni dovoljena.'],
  ['unverified-payroll-rules', 'Preverjena zakonska pravila za plače (PLA-03) niso odobrena. Izdaja ni dovoljena.'],
  ['historical-date-unverified', 'Datum je pred 2026-01-01. Paket SI-2026 se ne sme uporabiti za starejša leta. Pregled je obvezen.'],
  ['future-rules-pending', 'Pravila od 2027-01-01 so v pripravi in čakajo potrditev računovodje. Pregled je obvezen.'],
  ['jurisdiction-unapproved', 'Jurisdikcija ni odobrena za plače ali obračune. Pregled je obvezen.'],
  ['invalid-date', 'Neveljaven datum ali obdobje.'],
  ['period-mismatch', 'Obdobje se ne ujema z datumom.'],
  ['missing-kind', 'Manjka vrsta pregleda (plača ali informativni obračun).'],
  ['unknown-kind', 'Nepodprta vrsta pregleda.'],
  ['immutable-record', 'Zaklenjenega ali arhiviranega zapisa ni dovoljeno spreminjati.'],
  ['malformed-absence', 'Zapis odsotnosti ni veljaven.'],
  ['missing-absence-type', 'Manjka vrsta odsotnosti.'],
  ['unknown-absence-type', 'Neznana vrsta odsotnosti.'],
  ['invalid-absence-amount', 'Ure ali dnevi odsotnosti niso veljavno nenegativno število.'],
  ['invalid-absence-range', 'Obdobje odsotnosti ni veljavno ali pa je datum do pred datumom od.'],
  ['statutory-absence-review', 'Bolniška ali drugo zakonsko nadomestilo zahteva pregled. Odstotki niso določeni v odobrenem paketu.'],
  ['malformed-benefit', 'Zapis dodatka ni veljaven.'],
  ['missing-benefit-type', 'Manjka vrsta dodatka.'],
  ['unknown-benefit-type', 'Neznana vrsta dodatka.'],
  ['invalid-benefit-amount', 'Znesek dodatka ali odtegljaja ni veljavno število.'],
  ['non-eur-currency-unverified', 'Valuta ni EUR. Pretvorba v eure ni preverjena, zato izdaja ni dovoljena.']
]);

const WARNING_TEXT = new Map([
  ['statutory-absence-review', 'Bolniška ali drugo zakonsko nadomestilo zahteva pregled. Odstotki niso določeni v odobrenem paketu.'],
  ['benefit-statutory-unverified', 'Zakonska meja in davčna obravnava dodatka nista v odobrenem paketu. Pregled je obvezen.'],
  ['statutory-payroll-unverified', 'Zakonski obračun plače ni preverjen. Ta izpis je samo informativen.']
]);

const registry = createRegistry(siPack, jurisdictions);

function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  const names = Object.getOwnPropertyNames(value);
  for (let i = 0; i < names.length; i++) {
    if (BLOCKED_KEYS.has(names[i])) continue;
    const descriptor = Object.getOwnPropertyDescriptor(value, names[i]);
    if (descriptor && Object.hasOwn(descriptor, 'value')) deepFreeze(descriptor.value);
  }
  return Object.freeze(value);
}

function isPlain(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isBlockedKey(key) {
  return typeof key === 'string' && BLOCKED_KEYS.has(key);
}

function hasOwn(value, key) {
  return isPlain(value) && !isBlockedKey(key) && Object.hasOwn(value, key);
}

function own(value, key) {
  return hasOwn(value, key) ? value[key] : undefined;
}

function fold(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/č/g, 'c')
    .replace(/š/g, 's')
    .replace(/ž/g, 'z')
    .replace(/[_\s]+/g, ' ')
    .trim();
}

function blocker(code) {
  return {code, ruleId: null, message: BLOCKER_TEXT.get(code) || 'Pregled je obvezen.'};
}

function warning(code) {
  return {code, ruleId: null, message: WARNING_TEXT.get(code) || 'Pregled je obvezen.'};
}

function pushCode(list, seen, code, factory) {
  if (seen.has(code)) return;
  seen.add(code);
  list.push(factory(code));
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
    ruleVersion: 'SI-2026'
  });
}

function canonicalDate(value) {
  return typeof value === 'string' && registry.isValidIsoDate(value) ? value : null;
}

function canonicalPeriod(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}$/.test(value)) return null;
  const month = Number(value.slice(5, 7));
  if (month < 1 || month > 12) return null;
  return canonicalDate(value + '-01') ? value : null;
}

function readAmount(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : Number.NaN;
  if (typeof value === 'string') {
    const text = value.trim();
    if (!/^[+-]?\d+(?:[.,]\d+)?$/.test(text)) return Number.NaN;
    const parsed = Number(text.replace(',', '.'));
    return Number.isFinite(parsed) ? parsed : Number.NaN;
  }
  return Number.NaN;
}

function optionalAmount(value) {
  if (value === undefined) return undefined;
  return readAmount(value);
}

function kindOf(source) {
  if (!hasOwn(source, 'kind')) return {kind: null, missing: true, unknown: false};
  const raw = own(source, 'kind');
  if (typeof raw !== 'string' || raw.length === 0 || isBlockedKey(raw)) return {kind: null, missing: false, unknown: true};
  const canonical = KIND_ALIAS.get(fold(raw).replace(/ /g, '-')) || KIND_ALIAS.get(fold(raw));
  if (!canonical) return {kind: null, missing: false, unknown: true};
  return {kind: canonical, missing: false, unknown: false};
}

function jurisdictionOf(source) {
  const tax = hasOwn(source, 'taxJurisdiction') ? own(source, 'taxJurisdiction') : undefined;
  const jur = hasOwn(source, 'jurisdiction') ? own(source, 'jurisdiction') : undefined;
  if (typeof tax === 'string' && typeof jur === 'string' && tax !== jur) return {supported: false, code: null};
  if (typeof tax === 'string') return registry.resolveJurisdiction(tax);
  if (typeof jur === 'string') return registry.resolveJurisdiction(jur);
  const scope = resolveLegalScope({
    companyId: hasOwn(source, 'companyId') ? own(source, 'companyId') : undefined,
    companyProfiles: hasOwn(source, 'companyProfiles') ? own(source, 'companyProfiles') : undefined
  });
  if (typeof scope.taxJurisdiction === 'string') return registry.resolveJurisdiction(scope.taxJurisdiction);
  if (hasOwn(source, 'companyId') || hasOwn(source, 'companyProfiles')) return {supported: false, code: null};
  return registry.resolveJurisdiction('SI');
}

function dateOf(source) {
  const hasDate = hasOwn(source, 'date') && own(source, 'date') !== undefined && own(source, 'date') !== null;
  const hasPeriod = hasOwn(source, 'period') && own(source, 'period') !== undefined && own(source, 'period') !== null;
  if (!hasDate && !hasPeriod) return {date: null, period: null, invalid: true, mismatch: false};
  if (hasDate) {
    const date = canonicalDate(own(source, 'date'));
    if (!date) return {date: null, period: null, invalid: true, mismatch: false};
    if (hasPeriod) {
      const period = canonicalPeriod(own(source, 'period'));
      if (!period || period !== date.slice(0, 7)) return {date: null, period: null, invalid: true, mismatch: true};
      return {date, period, invalid: false, mismatch: false};
    }
    return {date, period: date.slice(0, 7), invalid: false, mismatch: false};
  }
  const period = canonicalPeriod(own(source, 'period'));
  if (!period) return {date: null, period: null, invalid: true, mismatch: false};
  return {date: period + '-01', period, invalid: false, mismatch: false};
}

function isImmutablePayrollRecord(record) {
  if (!isPlain(record)) return false;
  if (own(record, 'archived') === true || own(record, 'finalized') === true || own(record, 'locked') === true || own(record, 'issued') === true || own(record, 'immutable') === true) {
    return true;
  }
  const status = typeof own(record, 'status') === 'string' ? own(record, 'status').trim().toLowerCase() : '';
  if (status && IMMUTABLE_STATUSES.has(status)) return true;
  const archive = own(record, 'pdfArchive');
  return isPlain(archive) && own(archive, 'status') === 'archived';
}

function absenceList(source) {
  if (hasOwn(source, 'absences')) return {value: own(source, 'absences'), present: true};
  if (hasOwn(source, 'odsotnosti')) return {value: own(source, 'odsotnosti'), present: true};
  if (hasOwn(source, 'leaves')) return {value: own(source, 'leaves'), present: true};
  return {value: [], present: false};
}

function absenceCanonical(row) {
  const collective = typeof own(row, 'collectiveId') === 'string' && own(row, 'collectiveId').trim() !== '';
  if (!hasOwn(row, 'type') || own(row, 'type') === undefined || own(row, 'type') === null || own(row, 'type') === '') {
    return collective ? {canonical: 'kolektivni-dopust'} : {missing: true};
  }
  const raw = own(row, 'type');
  if (typeof raw !== 'string' || isBlockedKey(raw)) return {unknown: true};
  const folded = fold(raw);
  const canonical = ABSENCE_ALIAS.get(folded) || ABSENCE_ALIAS.get(folded.replace(/ /g, '-'));
  if (!canonical) return {unknown: true};
  if (collective && canonical === 'dopust') return {canonical: 'kolektivni-dopust'};
  return {canonical};
}

function reviewAbsences(source, kind, blockers, blockerSeen, warnings, warningSeen) {
  const loaded = absenceList(source);
  const items = [];
  const benefitLeaves = [];
  let sick = false;
  let statutory = false;
  if (loaded.present && !Array.isArray(loaded.value)) {
    pushCode(blockers, blockerSeen, 'malformed-absence', blocker);
    return {count: 0, sick: false, statutory: false, items, benefitLeaves};
  }
  const rows = Array.isArray(loaded.value) ? loaded.value : [];
  const windowFrom = canonicalDate(own(source,'from'));
  const windowTo = canonicalDate(own(source,'to'));
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!isPlain(row)) {
      pushCode(blockers, blockerSeen, 'malformed-absence', blocker);
      continue;
    }
    if (['rejected','cancelled','denied','pending'].includes(own(row,'status'))) continue;
    const typed = absenceCanonical(row);
    let from = canonicalDate(own(row, 'from') || own(row, 'date'));
    const toRaw = hasOwn(row, 'to') && own(row, 'to') !== undefined && own(row, 'to') !== null && own(row, 'to') !== ''
      ? own(row, 'to')
      : (from || own(row, 'from'));
    let to = canonicalDate(toRaw);
    if (from && to && from <= to && windowFrom && windowTo) {
      if (to < windowFrom || from > windowTo) continue;
      if (from < windowFrom) from = windowFrom;
      if (to > windowTo) to = windowTo;
    }
    let rangeOk = true;
    if (!from || !to || to < from) {
      rangeOk = false;
      pushCode(blockers, blockerSeen, 'invalid-absence-range', blocker);
    }
    const hours = hasOwn(row, 'hours') || hasOwn(row, 'ure') ? optionalAmount(hasOwn(row, 'hours') ? own(row, 'hours') : own(row, 'ure')) : undefined;
    const days = hasOwn(row, 'days') || hasOwn(row, 'dnevi') ? optionalAmount(hasOwn(row, 'days') ? own(row, 'days') : own(row, 'dnevi')) : undefined;
    if (hours !== undefined && (!Number.isFinite(hours) || hours < 0)) {
      pushCode(blockers, blockerSeen, 'invalid-absence-amount', blocker);
    }
    if (days !== undefined && (!Number.isFinite(days) || days < 0)) {
      pushCode(blockers, blockerSeen, 'invalid-absence-amount', blocker);
    }
    if (typed.missing) pushCode(blockers, blockerSeen, 'missing-absence-type', blocker);
    if (typed.unknown) pushCode(blockers, blockerSeen, 'unknown-absence-type', blocker);
    const canonical = typed.canonical || null;
    const statutoryCompensation = canonical === 'bolniska' || own(row, 'statutoryCompensation') === true || own(row, 'compensation') === true;
    if (statutoryCompensation) {
      sick = sick || canonical === 'bolniska';
      statutory = true;
      if (kind === 'payroll') pushCode(blockers, blockerSeen, 'statutory-absence-review', blocker);
      else pushCode(warnings, warningSeen, 'statutory-absence-review', warning);
    }
    if (rangeOk && canonical) {
      const email = typeof own(row, 'email') === 'string' ? own(row, 'email') : '';
      const status = typeof own(row, 'status') === 'string' && own(row, 'status') ? own(row, 'status') : 'approved';
      benefitLeaves.push({email, status, from, to: to || from});
    }
    items.push({
      type: typeof own(row, 'type') === 'string' ? own(row, 'type') : null,
      canonical,
      from: from || null,
      to: to || null,
      hours: hours === undefined || !Number.isFinite(hours) ? null : hours,
      days: days === undefined || !Number.isFinite(days) ? null : days,
      statutoryCompensation
    });
  }
  return {count: items.length, sick, statutory, items, benefitLeaves};
}

function isCalculatedBenefit(record) {
  return Object.hasOwn(record, 'workDays') && (Object.hasOwn(record, 'meal') || Object.hasOwn(record, 'transport'));
}

function isMemberBenefit(record) {
  const keys = Object.keys(record);
  for (let i = 0; i < keys.length; i++) {
    if (BENEFIT_FIELD_SET.has(keys[i]) && Object.hasOwn(record, keys[i])) return true;
  }
  return false;
}

function pushBenefitItem(items, kind, amount, explicit) {
  items.push({
    kind,
    amount,
    requiresReview: explicit === true && STATUTORY_BENEFITS.has(kind) && amount > 0
  });
}

function consumeBenefitRecord(record, items, blockers, blockerSeen) {
  if (!isPlain(record)) {
    pushCode(blockers, blockerSeen, 'malformed-benefit', blocker);
    return false;
  }
  if (isCalculatedBenefit(record)) {
    const meal = readAmount(own(record, 'meal'));
    const transport = readAmount(own(record, 'transport'));
    if (!Number.isFinite(meal) || meal < 0 || !Number.isFinite(transport) || transport < 0) {
      pushCode(blockers, blockerSeen, 'invalid-benefit-amount', blocker);
      return false;
    }
    pushBenefitItem(items, 'malica', meal, true);
    pushBenefitItem(items, 'prevoz', transport, true);
    return true;
  }
  const typeValue = hasOwn(record, 'type') ? own(record, 'type') : (hasOwn(record, 'kind') ? own(record, 'kind') : undefined);
  if (typeValue !== undefined) {
    if (typeof typeValue !== 'string' || isBlockedKey(typeValue)) {
      pushCode(blockers, blockerSeen, 'unknown-benefit-type', blocker);
      return false;
    }
    const canonical = BENEFIT_ALIAS.get(fold(typeValue)) || BENEFIT_ALIAS.get(fold(typeValue).replace(/ /g, '-'));
    if (!canonical) {
      pushCode(blockers, blockerSeen, 'unknown-benefit-type', blocker);
      return false;
    }
    if (!hasOwn(record, 'amount') && !hasOwn(record, 'value')) {
      pushCode(blockers, blockerSeen, 'invalid-benefit-amount', blocker);
      return false;
    }
    const amount = readAmount(hasOwn(record, 'amount') ? own(record, 'amount') : own(record, 'value'));
    if (!Number.isFinite(amount) || amount < 0) {
      pushCode(blockers, blockerSeen, 'invalid-benefit-amount', blocker);
      return false;
    }
    pushBenefitItem(items, canonical, amount, true);
    return true;
  }
  if (isMemberBenefit(record)) {
    const keys = Object.keys(record);
    let valid = true;
    const present = [];
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (isBlockedKey(key) || !Object.hasOwn(record, key) || !BENEFIT_FIELD_SET.has(key)) continue;
      const amount = readAmount(record[key]);
      const hoursCap = key === 'mealMinHours' && Number.isFinite(amount) && amount > 24;
      if (!Number.isFinite(amount) || amount < 0 || hoursCap) {
        valid = false;
        pushCode(blockers, blockerSeen, 'invalid-benefit-amount', blocker);
        continue;
      }
      present.push(key);
    }
    if (!valid) return false;
    for (let i = 0; i < present.length; i++) {
      const key = present[i];
      const kind = FIELD_KIND.get(key);
      if (!kind || kind === 'osnova') continue;
      if (key === 'mealMinHours' || key === 'mealPerDay' || key === 'commuteKm' || key === 'kmRate') continue;
      pushBenefitItem(items, kind, readAmount(record[key]), true);
    }
    return true;
  }
  pushCode(blockers, blockerSeen, 'malformed-benefit', blocker);
  return false;
}

function reviewBenefits(source, blockers, blockerSeen, warnings, warningSeen, benefitLeaves) {
  const items = [];
  let calculated = null;
  const raw = hasOwn(source, 'benefits') ? own(source, 'benefits')
    : (hasOwn(source, 'dodatki') ? own(source, 'dodatki') : undefined);
  if (raw !== undefined) {
    const rows = Array.isArray(raw) ? raw : [raw];
    for (let i = 0; i < rows.length; i++) consumeBenefitRecord(rows[i], items, blockers, blockerSeen);
  }
  if (hasOwn(source, 'member')) {
    const member = own(source, 'member');
    if (!isPlain(member)) pushCode(blockers, blockerSeen, 'malformed-benefit', blocker);
    else consumeBenefitRecord(member, items, blockers, blockerSeen);
    const jobs = hasOwn(source, 'jobs') ? own(source, 'jobs') : undefined;
    if (jobs !== undefined && !Array.isArray(jobs)) pushCode(blockers, blockerSeen, 'malformed-benefit', blocker);
    if (isPlain(member) && Array.isArray(jobs)) {
      const email = typeof own(source, 'email') === 'string' ? own(source, 'email') : '';
      const inspected = inspectBenefits(member, jobs, {leaves: benefitLeaves, email});
      if (!inspected.ok || !inspected.calculated) pushCode(blockers, blockerSeen, 'invalid-benefit-amount', blocker);
      else {
        const meal = readAmount(inspected.calculated.meal);
        const transport = readAmount(inspected.calculated.transport);
        if (!Number.isFinite(meal) || meal < 0 || !Number.isFinite(transport) || transport < 0) {
          pushCode(blockers, blockerSeen, 'invalid-benefit-amount', blocker);
        } else {
          calculated = {
            meal,
            transport,
            workDays: inspected.calculated.workDays,
            mealDays: inspected.calculated.mealDays,
            totalKm: inspected.calculated.totalKm,
            total: inspected.calculated.total
          };
          if (!raw) {
            pushBenefitItem(items, 'malica', meal, true);
            pushBenefitItem(items, 'prevoz', transport, true);
          }
        }
      }
    }
  }
  let statutoryBenefit = false;
  for (let i = 0; i < items.length; i++) {
    if (items[i].requiresReview && items[i].amount > 0) statutoryBenefit = true;
  }
  if (statutoryBenefit) pushCode(warnings, warningSeen, 'benefit-statutory-unverified', warning);
  return {count: items.length, requiresStatutoryReview: statutoryBenefit, items, calculated};
}

function loadAdvisory(kind, jurisdiction, date, scopeInput) {
  const advisoryKind = kind === 'payroll' || kind === 'settlement' ? kind : 'payroll';
  const code = jurisdiction && typeof jurisdiction.code === 'string' && jurisdiction.code ? jurisdiction.code : 'XX';
  const options = {jurisdiction: code, date: date || ''};
  if (scopeInput && hasOwn(scopeInput, 'currency')) options.currency = own(scopeInput, 'currency');
  if (scopeInput && hasOwn(scopeInput, 'language')) options.language = own(scopeInput, 'language');
  if (scopeInput && hasOwn(scopeInput, 'companyId')) options.companyId = own(scopeInput, 'companyId');
  if (scopeInput && hasOwn(scopeInput, 'companyProfiles')) options.companyProfiles = own(scopeInput, 'companyProfiles');
  try {
    return advisory.legalContext(advisoryKind, options);
  } catch {
    return closedAdvisory();
  }
}

function reviewPayroll(input) {
  const source = isPlain(input) ? input : {};
  const selected = kindOf(source);
  const when = dateOf(source);
  const jurisdiction = jurisdictionOf(source);
  const companyProvided = hasOwn(source, 'companyId');
  const currencyProvided = hasOwn(source, 'currency');
  const languageProvided = hasOwn(source, 'language');
  const scopeInput = {};
  if (companyProvided) scopeInput.companyId = own(source, 'companyId');
  if (jurisdiction && typeof jurisdiction.code === 'string' && jurisdiction.code) scopeInput.jurisdiction = jurisdiction.code;
  if (currencyProvided) scopeInput.currency = own(source, 'currency');
  if (languageProvided) scopeInput.language = own(source, 'language');
  if (hasOwn(source, 'companyProfiles')) scopeInput.companyProfiles = own(source, 'companyProfiles');
  const scope = resolveLegalScope(scopeInput);
  const blockers = [];
  const warnings = [];
  const blockerSeen = new Set();
  const warningSeen = new Set();
  const kind = selected.kind;
  const approvedPayrollRules = kind === 'payroll' && when.date && jurisdiction && jurisdiction.supported === true && jurisdiction.code === 'SI'
    ? registry.activeRules({jurisdiction: 'SI', topic: 'payroll', date: when.date})
    : [];
  if (kind === 'payroll' && (PAYROLL_ISSUANCE_APPROVED !== true || approvedPayrollRules.length === 0)) {
    pushCode(blockers, blockerSeen, 'unverified-payroll-rules', blocker);
    pushCode(blockers, blockerSeen, 'accountant-verification-required', blocker);
  }
  if (selected.missing) pushCode(blockers, blockerSeen, 'missing-kind', blocker);
  else if (selected.unknown) pushCode(blockers, blockerSeen, 'unknown-kind', blocker);
  const rangeFrom = hasOwn(source,'from') ? canonicalDate(own(source,'from')) : when.date;
  const rangeTo = hasOwn(source,'to') ? canonicalDate(own(source,'to')) : when.date;
  if (!rangeFrom || !rangeTo || rangeTo < rangeFrom) {
    if (!when.mismatch) pushCode(blockers, blockerSeen, 'invalid-date', blocker);
  } else {
    if (when.date && when.date !== rangeFrom) pushCode(blockers, blockerSeen, 'period-mismatch', blocker);
    if (rangeFrom < PACK_START) pushCode(blockers, blockerSeen, 'historical-date-unverified', blocker);
    if (rangeTo >= FUTURE_START) pushCode(blockers, blockerSeen, 'future-rules-pending', blocker);
  }
  if (when.mismatch) pushCode(blockers, blockerSeen, 'period-mismatch', blocker);
  else if (when.invalid) pushCode(blockers, blockerSeen, 'invalid-date', blocker);
  if (!jurisdiction || jurisdiction.supported !== true || jurisdiction.code !== 'SI' || scope.supported !== true || scope.jurisdiction !== 'SI') {
    pushCode(blockers, blockerSeen, 'jurisdiction-unapproved', blocker);
  }
  if(scope.blockers.includes('invalid-language'))pushCode(blockers,blockerSeen,'jurisdiction-unapproved',blocker);
  if (scope.blockers.indexOf('non-eur-currency-unverified') !== -1) {
    pushCode(blockers, blockerSeen, 'non-eur-currency-unverified', blocker);
  }
  if (when.date && when.date < PACK_START) pushCode(blockers, blockerSeen, 'historical-date-unverified', blocker);
  if (when.date && when.date >= FUTURE_START) pushCode(blockers, blockerSeen, 'future-rules-pending', blocker);

  const immutable = isImmutablePayrollRecord(source) || isImmutablePayrollRecord(own(source, 'record'));
  if (immutable) pushCode(blockers, blockerSeen, 'immutable-record', blocker);

  const absences = reviewAbsences(source, kind, blockers, blockerSeen, warnings, warningSeen);
  const benefits = reviewBenefits(source, blockers, blockerSeen, warnings, warningSeen, absences.benefitLeaves);
  if (kind === 'settlement') pushCode(warnings, warningSeen, 'statutory-payroll-unverified', warning);

  const official = kind === 'payroll';
  const informativeOnly = kind === 'settlement';
  const settlementAllowed = kind === 'settlement' && blockers.length === 0;
  const references = [];
  if (scope.supported && scope.jurisdiction==='SI' && rangeFrom>=PACK_START && rangeTo<FUTURE_START &&
      rangeFrom<=rangeTo && !when.mismatch && !when.invalid && jurisdiction?.code==='SI') {
    for (const topic of ['payroll-slip','payroll-report',...(absences.count?['payroll-absence']:[])]) {
      const hits=advisory.searchOfficialSources({jurisdiction:'SI',date:when.date,topic,limit:1});
      if (hits[0]?.ruleId) references.push(hits[0]);
    }
  }
  const legalAdvisory = references.length ? {
    ...closedAdvisory(), source:references[0].source, sources:references.map(r=>r.source),
    citations:references, excerpt:references[0].excerpt,
    uncertainty:official ? ISSUE_MESSAGE : 'Zakonski obračun plače zahteva potrditev računovodje.'
  } : loadAdvisory(kind, jurisdiction, when.date, source);
  return deepFreeze({
    ok: settlementAllowed,
    canIssue: settlementAllowed,
    requiresReview: official || !settlementAllowed || warnings.length > 0,
    kind,
    official,
    informativeOnly,
    jurisdiction: jurisdiction && typeof jurisdiction.code === 'string' ? jurisdiction.code : null,
    taxJurisdiction: scope.taxJurisdiction,
    companyId: companyProvided ? scope.companyId : null,
    currency: currencyProvided ? scope.currency : null,
    language: languageProvided ? scope.language : null,
    date: when.date,
    period: when.period,
    legalLabel: official ? PAYROLL_LABEL : (informativeOnly ? SETTLEMENT_LABEL : CLOSED_LABEL),
    blockers,
    warnings,
    absenceSummary: {
      count: absences.count,
      sick: absences.sick,
      statutory: absences.statutory,
      items: absences.items
    },
    benefitsSummary: {
      count: benefits.count,
      requiresStatutoryReview: benefits.requiresStatutoryReview,
      items: benefits.items,
      calculated: benefits.calculated
    },
    advisory: legalAdvisory || closedAdvisory()
  });
}

function isReviewResult(value) {
  return isPlain(value)
    && hasOwn(value, 'legalLabel')
    && hasOwn(value, 'blockers')
    && hasOwn(value, 'canIssue')
    && hasOwn(value, 'kind')
    && hasOwn(value, 'official');
}

function refusal(code, result) {
  const error = new Error(code);
  error.code = code;
  error.result = result;
  return error;
}

function copyOwn(value) {
  const copy = {};
  if (!isPlain(value)) return copy;
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (isBlockedKey(key) || !Object.hasOwn(value, key)) continue;
    copy[key] = value[key];
  }
  return copy;
}

function assertPayrollCanIssue(reviewResult) {
  if (!isReviewResult(reviewResult) && isImmutablePayrollRecord(reviewResult)) {
    throw refusal('immutable-payroll', reviewPayroll(reviewResult));
  }
  const nested = isPlain(reviewResult) ? own(reviewResult, 'record') : undefined;
  if (!isReviewResult(reviewResult) && isImmutablePayrollRecord(nested)) {
    throw refusal('immutable-payroll', reviewPayroll(reviewResult));
  }
  const result = isReviewResult(reviewResult) ? reviewResult : reviewPayroll(reviewResult);
  if (result.kind === 'payroll' || result.official === true || result.canIssue !== true) {
    throw refusal('payroll-blocked', result);
  }
  return result;
}

function payrollIssueDecision(body) {
  const source = copyOwn(body);
  source.kind = 'payroll';
  const review = reviewPayroll(source);
  const record = isPlain(body) && isPlain(own(body, 'record')) ? own(body, 'record') : body;
  if (isImmutablePayrollRecord(record) || isImmutablePayrollRecord(body)) {
    return {
      status: 400,
      body: {
        error: 'LEGAL_BLOCKED',
        code: 'immutable-payroll',
        message: IMMUTABLE_MESSAGE,
        payrollReview: review
      }
    };
  }
  try {
    assertPayrollCanIssue(review);
  } catch (error) {
    return {
      status: 400,
      body: {
        error: 'LEGAL_BLOCKED',
        code: error && error.code ? error.code : 'payroll-blocked',
        message: ISSUE_MESSAGE,
        payrollReview: error && error.result ? error.result : review
      }
    };
  }
  return {
    status: 400,
    body: {
      error: 'LEGAL_BLOCKED',
      code: 'payroll-blocked',
      message: ISSUE_MESSAGE,
      payrollReview: review
    }
  };
}

module.exports = {
  reviewPayroll,
  assertPayrollCanIssue,
  isImmutablePayrollRecord,
  payrollIssueDecision,
  SETTLEMENT_LABEL,
  PAYROLL_LABEL,
  ISSUE_MESSAGE,
  IMMUTABLE_MESSAGE,
  PAYROLL_ISSUANCE_APPROVED
};
