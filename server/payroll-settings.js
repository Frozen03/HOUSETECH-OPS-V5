'use strict';

// Manager PRO payroll settings: normalization, RBAC, redaction, audit keys, and
// an informative Evidenca preview. This module does not issue payslips, call
// the network, or invent statutory tax, contribution, or benefit-cap formulas.
// Official payslip issuance stays blocked until PLA-03.

const {validDate, journalDay} = require('./journal-date');
const {inspectBenefits} = require('./payroll-benefits');
const payrollReview = require('./legal/payroll-review');

const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const EMPLOYMENT_TYPES = new Set(['full_time', 'part_time', 'student', 'contractor']);
const PAY_MODELS = new Set(['monthly', 'hourly']);
const ACCOUNTANT_ACCESS = new Set(['none', 'read', 'write']);
const EMPLOYEE_TYPES = new Set(['full_time', 'part_time']);
const EMPLOYEE_LEAVE_FLOOR = 20;
const MEAL_HOURS_CAP = 24;

const BUILTIN_DEFAULTS = Object.freeze({
  annualLeaveMinDays: 20,
  weeklyHours: 40,
  mealMinHours: 0,
  mealPerDay: 0,
  kmRate: 0
});

const DEFAULT_KEYS = ['annualLeaveMinDays', 'weeklyHours', 'mealMinHours', 'mealPerDay', 'kmRate'];
const TOP_LEVEL_KEYS = new Set(['permissions', 'defaults', 'members']);
const MEMBER_KEYS = new Set([
  'contract', 'mealMinHours', 'mealPerDay', 'commuteKm', 'kmRate',
  'bonuses', 'overtimeMultiplier', 'holidayMultiplier', 'deductions', 'overtimeMode', 'overtimePremiumPct', 'holidayPremiumPct',
  'hourlyRate', 'monthlySalary', 'type', 'meal', 'transport', 'bonus', 'active', 'name', 'notes'
]);
const CONTRACT_KEYS = new Set([
  'employmentType', 'payModel', 'baseSalary', 'hourlyRate', 'weeklyHours', 'annualLeaveDays', 'effectiveFrom'
]);
const LEGACY_KEEP = ['hourlyRate', 'monthlySalary', 'type', 'meal', 'transport', 'bonus', 'active', 'name', 'notes', 'mealMinHours', 'mealPerDay', 'commuteKm', 'kmRate', 'bonuses', 'overtimeMultiplier', 'holidayMultiplier', 'deductions'];

function isPlain(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isBlockedKey(key) {
  return typeof key !== 'string' || BLOCKED_KEYS.has(key);
}

function ownKeys(value) {
  if (!isPlain(value)) return {ok: false, blocked: false};
  const keys = [];
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(value, key)) continue;
    if (isBlockedKey(key)) return {ok: false, blocked: true};
    keys.push(key);
  }
  return {ok: true, keys};
}

function readOwn(value, key) {
  if (!isPlain(value) || isBlockedKey(key) || !Object.hasOwn(value, key)) return undefined;
  return value[key];
}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function nonNegative(value) {
  return finiteNumber(value) && value >= 0;
}

function cloneValue(value) {
  if (Array.isArray(value)) return value.map(cloneValue);
  if (!isPlain(value)) return value;
  const copy = {};
  const owned = ownKeys(value);
  if (!owned.ok) return {};
  for (const key of owned.keys) copy[key] = cloneValue(value[key]);
  return copy;
}

function sameJson(left, right) {
  return JSON.stringify(canonicalize(left)) === JSON.stringify(canonicalize(right));
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!isPlain(value)) return value;
  const owned = ownKeys(value);
  if (!owned.ok) return {__blocked: true};
  const copy = {};
  const keys = owned.keys.slice().sort();
  for (const key of keys) copy[key] = canonicalize(value[key]);
  return copy;
}

function emptyPayroll() {
  return {
    permissions: {accountant: 'read'},
    defaults: {...BUILTIN_DEFAULTS},
    members: {}
  };
}

function accountantPermission(payroll) {
  const value = readOwn(readOwn(payroll, 'permissions'), 'accountant');
  return ACCOUNTANT_ACCESS.has(value) ? value : (value === undefined ? 'read' : 'none');
}

function roleList(user) {
  const roles = user && Array.isArray(user.roles) ? user.roles : [];
  return roles.filter(role => typeof role === 'string' && role.trim());
}

function isOwner(user) {
  return roleList(user).includes('Owner');
}

function isCeo(user) {
  return roleList(user).includes('CEO');
}

function isOwnerOrCeo(user) {
  return isOwner(user) || isCeo(user);
}

function isAccountant(user) {
  return roleList(user).some(role => role === 'racunovodja' || role === 'računovodja');
}

function governingRole(user) {
  if (isOwner(user)) return 'Owner';
  if (isCeo(user)) return 'CEO';
  if (isAccountant(user)) return 'računovodja';
  const roles = roleList(user);
  return roles.length ? roles[0] : '';
}

function accessFor(user, payroll) {
  const permission = accountantPermission(payroll);
  const owner = isOwnerOrCeo(user);
  const accountant = isAccountant(user);
  const canManagePermissions = owner;
  const canWrite = owner || (accountant && permission === 'write');
  const canRead = owner || (accountant && (permission === 'read' || permission === 'write'));
  return {
    canRead,
    canWrite,
    canManagePermissions,
    role: governingRole(user)
  };
}

function directory(users, stored) {
  const defaults=presentDefaults(readOwn(stored,'defaults'));
  const members=readOwn(stored,'members')||{};
  const list = [];
  if (!isPlain(users)) return list;
  for (const email of Object.keys(users)) {
    if (isBlockedKey(email) || !Object.hasOwn(users, email)) continue;
    const user = users[email];
    if (!isPlain(user)) continue;
    const roles = roleList(user);
    list.push({
      email,
      name: typeof user.name === 'string' ? user.name : '',
      role: roles[0] || '',
      suggestedEmployment:suggestedEmployment(user,readOwn(members,email),defaults),
      active: user.disabled !== true
    });
  }
  list.sort((left, right) => left.email < right.email ? -1 : left.email > right.email ? 1 : 0);
  return list;
}

function knownUser(users, email) {
  return typeof email === 'string' && email.length > 0 && !isBlockedKey(email) && isPlain(users) && Object.hasOwn(users, email);
}

function presentDefaults(stored) {
  const source = isPlain(stored) ? stored : {};
  const defaults = {...BUILTIN_DEFAULTS};
  for (const key of DEFAULT_KEYS) {
    const value = readOwn(source, key);
    if (finiteNumber(value)) defaults[key] = value;
  }
  return defaults;
}

function presentEntries(value) {
  if (!Array.isArray(value)) {
    if (finiteNumber(value)) return [value];
    return [];
  }
  const entries = [];
  for (const item of value) {
    if (finiteNumber(item)) {
      entries.push(item);
      continue;
    }
    if (!isPlain(item)) continue;
    const label = readOwn(item, 'label');
    const amount = readOwn(item, 'amount');
    if (typeof label === 'string' && finiteNumber(amount)) entries.push({label, amount});
  }
  return entries;
}

function suggestedEmployment(user, raw, defaults) {
  const roles=roleList(user).map(r=>r.toLowerCase());
  if(roles.some(r=>['student','študent'].includes(r)))return 'student';
  if(roles.some(r=>['sp','s.p.','s. p.'].includes(r)))return 'contractor';
  const hours=readOwn(readOwn(raw,'contract'),'weeklyHours');
  return finiteNumber(hours)&&hours>0&&hours<defaults.weeklyHours?'part_time':'full_time';
}
function deriveContract(raw, defaults, user) {
  const contract = isPlain(readOwn(raw, 'contract')) ? readOwn(raw, 'contract') : {};
  const legacyType = readOwn(raw, 'type');
  const employmentType = readOwn(contract, 'employmentType');
  const payModel = readOwn(contract, 'payModel');
  const resolvedType = EMPLOYMENT_TYPES.has(employmentType) ? employmentType : suggestedEmployment(user,raw,defaults);
  const resolvedPay = PAY_MODELS.has(payModel) ? payModel : (legacyType === 'monthly' ? 'monthly' : 'hourly');
  const baseSalary = finiteNumber(readOwn(contract, 'baseSalary'))
    ? readOwn(contract, 'baseSalary')
    : (finiteNumber(readOwn(raw, 'monthlySalary')) ? readOwn(raw, 'monthlySalary') : 0);
  const hourlyRate = finiteNumber(readOwn(contract, 'hourlyRate'))
    ? readOwn(contract, 'hourlyRate')
    : (finiteNumber(readOwn(raw, 'hourlyRate')) ? readOwn(raw, 'hourlyRate') : 0);
  const weeklyHours = finiteNumber(readOwn(contract, 'weeklyHours')) ? readOwn(contract, 'weeklyHours') : defaults.weeklyHours;
  const explicitLeave = readOwn(contract, 'annualLeaveDays');
  const annualLeaveDays = finiteNumber(explicitLeave)
    ? explicitLeave
    : (EMPLOYEE_TYPES.has(resolvedType) ? Math.max(EMPLOYEE_LEAVE_FLOOR, defaults.annualLeaveMinDays) : 0);
  const effectiveFrom = readOwn(contract, 'effectiveFrom');
  return {
    employmentType: resolvedType,
    payModel: resolvedPay,
    baseSalary,
    hourlyRate,
    weeklyHours,
    annualLeaveDays,
    effectiveFrom: typeof effectiveFrom === 'string' && (effectiveFrom === '' || validDate(effectiveFrom)) ? effectiveFrom : ''
  };
}

function presentMember(raw, defaults, user) {
  const source = isPlain(raw) ? raw : {};
  const contract = deriveContract(source, defaults, user);
  const benefitKeys=['mealMinHours','mealPerDay','kmRate'];
  const benefitOverrides=Object.fromEntries(benefitKeys.map(k=>[k,finiteNumber(readOwn(source,k))&&readOwn(readOwn(source,'inheritBenefits'),k)!==true]));
  const benefit=k=>benefitOverrides[k]?source[k]:EMPLOYEE_TYPES.has(contract.employmentType)?defaults[k]:0;
  const member = {
    contract,
    mealMinHours: benefit('mealMinHours'),
    mealPerDay: benefit('mealPerDay'),
    commuteKm: finiteNumber(readOwn(source, 'commuteKm')) ? readOwn(source, 'commuteKm') : 0,
    kmRate: benefit('kmRate'),
    benefitOverrides,
    overtimeMode: readOwn(source,'overtimeMode')==='time_off'?'time_off':'paid',
    overtimePremiumPct: finiteNumber(readOwn(source,'overtimePremiumPct'))?source.overtimePremiumPct:null,
    holidayPremiumPct: finiteNumber(readOwn(source,'holidayPremiumPct'))?source.holidayPremiumPct:null,
    bonuses: presentEntries(readOwn(source, 'bonuses')),
    overtimeMultiplier: finiteNumber(readOwn(source, 'overtimeMultiplier')) ? readOwn(source, 'overtimeMultiplier') : 0,
    holidayMultiplier: finiteNumber(readOwn(source, 'holidayMultiplier')) ? readOwn(source, 'holidayMultiplier') : 0,
    deductions: presentEntries(readOwn(source, 'deductions')),
    hourlyRate: finiteNumber(readOwn(source, 'hourlyRate')) ? readOwn(source, 'hourlyRate') : contract.hourlyRate,
    monthlySalary: finiteNumber(readOwn(source, 'monthlySalary')) ? readOwn(source, 'monthlySalary') : contract.baseSalary,
    type: readOwn(source, 'type') === 'monthly' || contract.payModel === 'monthly' ? 'monthly' : 'hourly',
    active: readOwn(source, 'active') !== false
  };
  for (const key of ['meal', 'transport', 'bonus']) {
    if (finiteNumber(readOwn(source, key))) member[key] = readOwn(source, key);
  }
  if (typeof readOwn(source, 'name') === 'string') member.name = readOwn(source, 'name');
  if (typeof readOwn(source, 'notes') === 'string') member.notes = readOwn(source, 'notes');
  return member;
}

function present(stored, users={}) {
  const source = isPlain(stored) ? stored : {};
  const defaults = presentDefaults(readOwn(source, 'defaults'));
  const members = {};
  const rawMembers = readOwn(source, 'members');
  const owned = ownKeys(rawMembers);
  if (owned.ok) {
    for (const email of owned.keys) members[email] = presentMember(rawMembers[email], defaults, users[email]);
  }
  return {
    permissions: {accountant: accountantPermission(source)},
    defaults,
    members
  };
}

function redactFinanceSettings(settings, user) {
  const source = isPlain(settings) ? settings : {};
  const payroll = Object.hasOwn(source, 'payroll') ? source.payroll : undefined;
  const allowed = accessFor(user, payroll).canRead;
  const copy = {};
  for (const key of Object.keys(source)) {
    if (!Object.hasOwn(source, key) || isBlockedKey(key)) continue;
    if (key === 'payroll' && !allowed) continue;
    copy[key] = source[key];
  }
  return copy;
}

function samePayroll(incoming, stored) {
  if (incoming === undefined) return stored === undefined;
  return sameJson(incoming, stored === undefined ? undefined : stored);
}

function payrollPayloadDiffers(body, stored) {
  if (!isPlain(body) || !Object.hasOwn(body, 'payroll')) return false;
  return !samePayroll(body.payroll, stored);
}

function fail(status, error, message) {
  return {ok: false, status, error, message: message || ''};
}

function auditEntry({who, when, changedKeys}) {
  const keys = [];
  const source = Array.isArray(changedKeys) ? changedKeys : [];
  for (const key of source) {
    if (typeof key === 'string' && key.length > 0) keys.push(key);
  }
  return {who: typeof who === 'string' ? who : '', when: typeof when === 'string' ? when : '', changedKeys: keys};
}

function changedKeys(before, after, prefix) {
  const left = isPlain(before) ? before : {};
  const right = isPlain(after) ? after : {};
  const ownedLeft = ownKeys(left);
  const ownedRight = ownKeys(right);
  const names = new Set([...(ownedLeft.ok ? ownedLeft.keys : []), ...(ownedRight.ok ? ownedRight.keys : [])]);
  const paths = [];
  for (const key of [...names].sort()) {
    const path = prefix ? prefix + '.' + key : key;
    const leftValue = ownedLeft.ok && Object.hasOwn(left, key) ? left[key] : undefined;
    const rightValue = ownedRight.ok && Object.hasOwn(right, key) ? right[key] : undefined;
    if (isPlain(leftValue) || isPlain(rightValue)) paths.push(...changedKeys(isPlain(leftValue) ? leftValue : {}, isPlain(rightValue) ? rightValue : {}, path));
    else if (!sameJson(leftValue, rightValue)) paths.push(path);
  }
  return paths;
}

function rejectAmount(value) {
  return !nonNegative(value);
}

function readEntries(value, path, errors) {
  if (value === undefined) return undefined;
  if (nonNegative(value)) return [value];
  if (!Array.isArray(value)) {
    errors.push(path);
    return undefined;
  }
  const entries = [];
  for (let index = 0; index < value.length; index += 1) {
    const item = value[index];
    const itemPath = path + '.' + index;
    if (nonNegative(item)) {
      entries.push(item);
      continue;
    }
    if (!isPlain(item)) {
      errors.push(itemPath);
      continue;
    }
    const owned = ownKeys(item);
    if (!owned.ok) {
      errors.push(itemPath);
      continue;
    }
    for (const key of owned.keys) {
      if (key !== 'label' && key !== 'amount') errors.push(itemPath + '.' + key);
    }
    const label = readOwn(item, 'label');
    const amount = readOwn(item, 'amount');
    if (typeof label !== 'string' || label.length > 120 || rejectAmount(amount)) errors.push(itemPath);
    else entries.push({label, amount});
  }
  return entries;
}

function validateContract(incoming, stored, defaults, errors) {
  const previous = isPlain(stored) ? deriveContract({contract: stored}, defaults) : null;
  const source = incoming === undefined ? (previous || {}) : incoming;
  if (!isPlain(source)) {
    errors.push('contract');
    return null;
  }
  const owned = ownKeys(source);
  if (!owned.ok) {
    errors.push('contract');
    return null;
  }
  if (incoming !== undefined) {
    for (const key of owned.keys) {
      if (!CONTRACT_KEYS.has(key)) errors.push('contract.' + key);
    }
  }
  const employmentType = readOwn(source, 'employmentType') !== undefined ? readOwn(source, 'employmentType') : (previous ? previous.employmentType : 'full_time');
  const payModel = readOwn(source, 'payModel') !== undefined ? readOwn(source, 'payModel') : (previous ? previous.payModel : 'hourly');
  if (!EMPLOYMENT_TYPES.has(employmentType)) errors.push('contract.employmentType');
  if (!PAY_MODELS.has(payModel)) errors.push('contract.payModel');
  const baseSalary = readOwn(source, 'baseSalary') !== undefined ? readOwn(source, 'baseSalary') : (previous ? previous.baseSalary : 0);
  const hourlyRate = readOwn(source, 'hourlyRate') !== undefined ? readOwn(source, 'hourlyRate') : (previous ? previous.hourlyRate : 0);
  const weeklyHours = readOwn(source, 'weeklyHours') !== undefined ? readOwn(source, 'weeklyHours') : (previous ? previous.weeklyHours : defaults.weeklyHours);
  const leaveProvided = readOwn(source, 'annualLeaveDays') !== undefined;
  const annualLeaveDays = leaveProvided ? readOwn(source, 'annualLeaveDays') : (previous ? previous.annualLeaveDays : (EMPLOYEE_TYPES.has(employmentType) ? Math.max(EMPLOYEE_LEAVE_FLOOR, defaults.annualLeaveMinDays) : 0));
  const effectiveRaw = readOwn(source, 'effectiveFrom') !== undefined ? readOwn(source, 'effectiveFrom') : (previous ? previous.effectiveFrom : '');
  if (rejectAmount(baseSalary)) errors.push('contract.baseSalary');
  if (rejectAmount(hourlyRate)) errors.push('contract.hourlyRate');
  if (rejectAmount(weeklyHours)) errors.push('contract.weeklyHours');
  if (rejectAmount(annualLeaveDays)) errors.push('contract.annualLeaveDays');
  if (EMPLOYEE_TYPES.has(employmentType) && finiteNumber(annualLeaveDays) && annualLeaveDays < Math.max(EMPLOYEE_LEAVE_FLOOR, defaults.annualLeaveMinDays)) {
    errors.push('contract.annualLeaveDays');
  }
  if (typeof effectiveRaw !== 'string' || (effectiveRaw !== '' && !validDate(effectiveRaw))) errors.push('contract.effectiveFrom');
  return {
    employmentType: EMPLOYMENT_TYPES.has(employmentType) ? employmentType : 'full_time',
    payModel: PAY_MODELS.has(payModel) ? payModel : 'hourly',
    baseSalary: nonNegative(baseSalary) ? baseSalary : 0,
    hourlyRate: nonNegative(hourlyRate) ? hourlyRate : 0,
    weeklyHours: nonNegative(weeklyHours) ? weeklyHours : defaults.weeklyHours,
    annualLeaveDays: nonNegative(annualLeaveDays) ? annualLeaveDays : 0,
    effectiveFrom: typeof effectiveRaw === 'string' && (effectiveRaw === '' || validDate(effectiveRaw)) ? effectiveRaw : ''
  };
}

function validateDefaults(incoming, storedDefaults, errors) {
  const base = presentDefaults(storedDefaults);
  if (incoming === undefined) return base;
  if (!isPlain(incoming)) {
    errors.push('defaults');
    return base;
  }
  const owned = ownKeys(incoming);
  if (!owned.ok) {
    errors.push('defaults');
    return base;
  }
  const next = {...base};
  for (const key of owned.keys) {
    if (!DEFAULT_KEYS.includes(key)) {
      errors.push('defaults.' + key);
      continue;
    }
    const value = incoming[key];
    if (rejectAmount(value) || (key === 'mealMinHours' && finiteNumber(value) && value > MEAL_HOURS_CAP)) errors.push('defaults.' + key);
    else next[key] = value;
  }
  if (finiteNumber(next.annualLeaveMinDays) && next.annualLeaveMinDays < 0) errors.push('defaults.annualLeaveMinDays');
  return next;
}

function numericField(source, key, fallback, path, errors, cap) {
  if (!Object.hasOwn(source, key)) return fallback;
  const value = source[key];
  if (rejectAmount(value) || (cap !== undefined && finiteNumber(value) && value > cap)) errors.push(path);
  return nonNegative(value) && !(cap !== undefined && value > cap) ? value : fallback;
}

function validateMember(email, incoming, stored, defaults, errors, user) {
  if (incoming === null) return null;
  if (!isPlain(incoming)) {
    errors.push('members.' + email);
    return stored ? cloneValue(stored) : null;
  }
  const owned = ownKeys(incoming);
  if (!owned.ok) {
    errors.push('members.' + email);
    return null;
  }
  for (const key of owned.keys) {
    if (!MEMBER_KEYS.has(key)) errors.push('members.' + email + '.' + key);
  }
  const previous = isPlain(stored) ? stored : {};
  const baseline = isPlain(stored)?contractBaseline(previous, defaults, user):deriveContract({},defaults,user);
  const contract = Object.hasOwn(incoming, 'contract') || !isPlain(stored)
    ? validateContract(readOwn(incoming, 'contract'), baseline, defaults, errors)
    : (baseline || deriveContract(previous, defaults));
  const member = {};
  if (contract) member.contract = contract;
  member.mealMinHours = numericField(incoming.mealMinHours===null?{}:incoming, 'mealMinHours', finiteNumber(readOwn(previous, 'mealMinHours')) ? readOwn(previous, 'mealMinHours') : defaults.mealMinHours, 'members.' + email + '.mealMinHours', errors, MEAL_HOURS_CAP);
  member.mealPerDay = numericField(incoming.mealPerDay===null?{}:incoming, 'mealPerDay', finiteNumber(readOwn(previous, 'mealPerDay')) ? readOwn(previous, 'mealPerDay') : defaults.mealPerDay, 'members.' + email + '.mealPerDay', errors);
  member.commuteKm = numericField(incoming, 'commuteKm', finiteNumber(readOwn(previous, 'commuteKm')) ? readOwn(previous, 'commuteKm') : 0, 'members.' + email + '.commuteKm', errors);
  member.kmRate = numericField(incoming.kmRate===null?{}:incoming, 'kmRate', finiteNumber(readOwn(previous, 'kmRate')) ? readOwn(previous, 'kmRate') : defaults.kmRate, 'members.' + email + '.kmRate', errors);
  member.inheritBenefits={};
  for(const key of ['mealMinHours','mealPerDay','kmRate']){
    const inherit=Object.hasOwn(incoming,key)?incoming[key]===null:readOwn(readOwn(previous,'inheritBenefits'),key)===true||!finiteNumber(readOwn(previous,key));
    if(inherit){member.inheritBenefits[key]=true;member[key]=EMPLOYEE_TYPES.has(contract?.employmentType)?defaults[key]:0;}
  }
  member.overtimeMultiplier = numericField(incoming, 'overtimeMultiplier', finiteNumber(readOwn(previous, 'overtimeMultiplier')) ? readOwn(previous, 'overtimeMultiplier') : 0, 'members.' + email + '.overtimeMultiplier', errors);
  member.holidayMultiplier = numericField(incoming, 'holidayMultiplier', finiteNumber(readOwn(previous, 'holidayMultiplier')) ? readOwn(previous, 'holidayMultiplier') : 0, 'members.' + email + '.holidayMultiplier', errors);
  const overtimeMode=Object.hasOwn(incoming,'overtimeMode')?incoming.overtimeMode:readOwn(previous,'overtimeMode')||'paid';
  if(!['paid','time_off'].includes(overtimeMode))errors.push('members.'+email+'.overtimeMode');
  else member.overtimeMode=overtimeMode;
  for(const key of ['overtimePremiumPct','holidayPremiumPct']){
    const v=Object.hasOwn(incoming,key)?incoming[key]:readOwn(previous,key);
    if(v!=null&&(!nonNegative(v)||v<=0||v>1000))errors.push('members.'+email+'.'+key);
    else member[key]=v??null;
  }
  if (Object.hasOwn(incoming, 'bonuses')) member.bonuses = readEntries(incoming.bonuses, 'members.' + email + '.bonuses', errors) || [];
  else member.bonuses = presentEntries(readOwn(previous, 'bonuses'));
  if (Object.hasOwn(incoming, 'deductions')) member.deductions = readEntries(incoming.deductions, 'members.' + email + '.deductions', errors) || [];
  else member.deductions = presentEntries(readOwn(previous, 'deductions'));
  const hourlyFallback = contract ? contract.hourlyRate : 0;
  const salaryFallback = contract ? contract.baseSalary : 0;
  member.hourlyRate = numericField(incoming, 'hourlyRate', finiteNumber(readOwn(previous, 'hourlyRate')) ? readOwn(previous, 'hourlyRate') : hourlyFallback, 'members.' + email + '.hourlyRate', errors);
  member.monthlySalary = numericField(incoming, 'monthlySalary', finiteNumber(readOwn(previous, 'monthlySalary')) ? readOwn(previous, 'monthlySalary') : salaryFallback, 'members.' + email + '.monthlySalary', errors);
  const contractIncoming = Object.hasOwn(incoming, 'contract') && isPlain(incoming.contract) ? incoming.contract : null;
  if (contract) {
    if (contractIncoming && Object.hasOwn(contractIncoming, 'hourlyRate')) member.hourlyRate = contract.hourlyRate;
    else if (Object.hasOwn(incoming, 'hourlyRate') && nonNegative(incoming.hourlyRate)) contract.hourlyRate = member.hourlyRate;
    else member.hourlyRate = contract.hourlyRate;
    if (contractIncoming && Object.hasOwn(contractIncoming, 'baseSalary')) member.monthlySalary = contract.baseSalary;
    else if (Object.hasOwn(incoming, 'monthlySalary') && nonNegative(incoming.monthlySalary)) contract.baseSalary = member.monthlySalary;
    else member.monthlySalary = contract.baseSalary;
    if (contractIncoming && Object.hasOwn(contractIncoming, 'payModel')) member.type = contract.payModel === 'monthly' ? 'monthly' : 'hourly';
    else if (Object.hasOwn(incoming, 'type') && (incoming.type === 'monthly' || incoming.type === 'hourly')) {
      member.type = incoming.type;
      contract.payModel = incoming.type;
    } else member.type = contract.payModel === 'monthly' ? 'monthly' : 'hourly';
  } else if (readOwn(previous, 'type') === 'monthly' || readOwn(incoming, 'type') === 'monthly') member.type = 'monthly';
  else member.type = 'hourly';
  if (Object.hasOwn(incoming, 'type') && incoming.type !== 'monthly' && incoming.type !== 'hourly') errors.push('members.' + email + '.type');
  member.active = Object.hasOwn(incoming, 'active') ? incoming.active !== false : readOwn(previous, 'active') !== false;
  if (Object.hasOwn(incoming, 'active') && typeof incoming.active !== 'boolean') errors.push('members.' + email + '.active');
  for (const key of ['meal', 'transport', 'bonus']) {
    if (Object.hasOwn(incoming, key)) {
      if (rejectAmount(incoming[key])) errors.push('members.' + email + '.' + key);
      else member[key] = incoming[key];
    } else if (finiteNumber(readOwn(previous, key))) member[key] = readOwn(previous, key);
  }
  if (Object.hasOwn(incoming, 'name')) {
    if (typeof incoming.name !== 'string' || incoming.name.length > 200) errors.push('members.' + email + '.name');
    else member.name = incoming.name;
  } else if (typeof readOwn(previous, 'name') === 'string') member.name = readOwn(previous, 'name');
  if (Object.hasOwn(incoming, 'notes')) {
    if (typeof incoming.notes !== 'string' || incoming.notes.length > 500) errors.push('members.' + email + '.notes');
    else member.notes = incoming.notes;
  } else if (typeof readOwn(previous, 'notes') === 'string') member.notes = readOwn(previous, 'notes');
  return member;
}

function contractBaseline(member, defaults, user) {
  if (!isPlain(member)) return null;
  const contract = isPlain(readOwn(member, 'contract')) ? readOwn(member, 'contract') : {};
  const legacyPay = readOwn(member, 'type') === 'monthly' ? 'monthly' : (readOwn(member, 'type') === 'hourly' ? 'hourly' : undefined);
  return deriveContract({
    type: legacyPay,
    hourlyRate: readOwn(member, 'hourlyRate'),
    monthlySalary: readOwn(member, 'monthlySalary'),
    contract: {
      employmentType: readOwn(contract, 'employmentType'),
      payModel: readOwn(contract, 'payModel') !== undefined ? readOwn(contract, 'payModel') : legacyPay,
      baseSalary: readOwn(contract, 'baseSalary') !== undefined ? readOwn(contract, 'baseSalary') : readOwn(member, 'monthlySalary'),
      hourlyRate: readOwn(contract, 'hourlyRate') !== undefined ? readOwn(contract, 'hourlyRate') : readOwn(member, 'hourlyRate'),
      weeklyHours: readOwn(contract, 'weeklyHours'),
      annualLeaveDays: readOwn(contract, 'annualLeaveDays'),
      effectiveFrom: readOwn(contract, 'effectiveFrom')
    }
  }, defaults, user);
}

function applyUpdate({stored, body, users, canManagePermissions}) {
  if (!isPlain(body)) return fail(400, 'INVALID_PAYROLL_SETTINGS', 'Neveljavno telo zahteve.');
  if (Object.hasOwn(body, 'permissions') && canManagePermissions !== true) {
    return fail(403, 'PAYROLL_PERMISSIONS_FORBIDDEN', 'Dovoljenja plač lahko spremenita samo Owner in CEO.');
  }
  const owned = ownKeys(body);
  if (!owned.ok) return fail(400, 'INVALID_PAYROLL_SETTINGS', 'Nedovoljen ključ.');
  for (const key of owned.keys) {
    if (!TOP_LEVEL_KEYS.has(key)) return fail(400, 'INVALID_PAYROLL_SETTINGS', 'Neveljavno polje: ' + key);
  }
  const errors = [];
  const current = isPlain(stored) ? stored : {};
  const defaults = validateDefaults(Object.hasOwn(body, 'defaults') ? body.defaults : undefined, readOwn(current, 'defaults'), errors);
  let accountant = accountantPermission(current);
  if (Object.hasOwn(body, 'permissions')) {
    const permissions = body.permissions;
    const permissionKeys = ownKeys(permissions);
    if (!permissionKeys.ok || !isPlain(permissions)) errors.push('permissions');
    else {
      for (const key of permissionKeys.keys) {
        if (key !== 'accountant') errors.push('permissions.' + key);
      }
      const value = readOwn(permissions, 'accountant');
      if (!ACCOUNTANT_ACCESS.has(value)) errors.push('permissions.accountant');
      else accountant = value;
    }
  }
  const members = {};
  const storedMembers = isPlain(readOwn(current, 'members')) ? readOwn(current, 'members') : {};
  const storedOwned = ownKeys(storedMembers);
  if (storedOwned.ok) {
    for (const email of storedOwned.keys) members[email] = cloneValue(storedMembers[email]);
  }
  if (Object.hasOwn(body, 'members')) {
    const incomingMembers = body.members;
    const memberKeys = ownKeys(incomingMembers);
    if (!memberKeys.ok || !isPlain(incomingMembers)) errors.push('members');
    else {
      for (const email of memberKeys.keys) {
        if (incomingMembers[email] === null) {
          delete members[email];
          continue;
        }
        if (!knownUser(users, email)) {
          errors.push('members.' + email);
          continue;
        }
        const nextMember = validateMember(email, incomingMembers[email], members[email], defaults, errors, users[email]);
        if (nextMember === null) delete members[email];
        else members[email] = nextMember;
      }
    }
  }
  if (errors.length) return fail(400, 'INVALID_PAYROLL_SETTINGS', 'Neveljavno polje: ' + errors[0]);
  const payroll = {
    permissions: {accountant},
    defaults,
    members
  };
  return {ok: true, payroll, changedKeys: changedKeys(present(current), present(payroll))};
}

function eachDate(from, to, visit) {
  const cursor = new Date(from + 'T00:00:00Z');
  const end = new Date(to + 'T00:00:00Z');
  while (cursor <= end) {
    visit(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
}

function overlapDays(row, from, to) {
  const start = typeof row.from === 'string' ? row.from : '';
  const finish = typeof row.to === 'string' && row.to ? row.to : start;
  if (!validDate(start) || !validDate(finish) || finish < start) return [];
  const clippedFrom = start > from ? start : from;
  const clippedTo = finish < to ? finish : to;
  if (clippedFrom > clippedTo) return [];
  const days = [];
  eachDate(clippedFrom, clippedTo, day => days.push(day));
  return days;
}

function absenceRows(leaves, from, to, type) {
  const rows = [];
  const source = Array.isArray(leaves) ? leaves : [];
  for (const row of source) {
    if (!isPlain(row) || row.type !== type || row.status !== 'approved') continue;
    const days = overlapDays(row, from, to);
    if (!days.length) continue;
    rows.push({
      id: typeof row.id === 'string' ? row.id : '',
      email: typeof row.email === 'string' ? row.email : '',
      type,
      status: 'approved',
      from: days[0],
      to: days[days.length - 1],
      days: days.length
    });
  }
  return rows;
}

function hoursFor(jobs, from, to) {
  const byEmail = new Map();
  const source = Array.isArray(jobs) ? jobs : [];
  for (const job of source) {
    if (!isPlain(job) || typeof job.email !== 'string' || isBlockedKey(job.email)) continue;
    const date = journalDay(job);
    const hours = typeof job.hours === 'number' ? job.hours : Number(job.hours);
    if (!date || date < from || date > to || !Number.isFinite(hours) || hours <= 0) continue;
    if (!byEmail.has(job.email)) byEmail.set(job.email, []);
    byEmail.get(job.email).push({
      jobId: typeof job.id === 'string' ? job.id : '',
      date,
      hours
    });
  }
  return byEmail;
}

function sumByDate(entries) {
  const totals = new Map();
  for (const entry of entries) totals.set(entry.date, (totals.get(entry.date) || 0) + entry.hours);
  return [...totals.entries()].sort((left, right) => left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0).map(([date, hours]) => ({date, hours}));
}

function benefitMember(member) {
  const pick = value => finiteNumber(value) ? value : 0;
  return {
    mealMinHours: pick(member.mealMinHours),
    mealPerDay: pick(member.mealPerDay),
    commuteKm: pick(member.commuteKm),
    kmRate: pick(member.kmRate)
  };
}

function jobsForBenefits(entries) {
  return entries.map(entry => ({email: '', dateISO: entry.date, hours: entry.hours}));
}

function parseRange(from, to) {
  if (typeof from !== 'string' || typeof to !== 'string' || !validDate(from) || !validDate(to) || from > to) {
    return {ok: false, message: 'Neveljavno obdobje.'};
  }
  return {ok: true, from, to};
}

function displayName(users, email, fallback) {
  if (knownUser(users, email) && typeof users[email].name === 'string') return users[email].name;
  return typeof fallback === 'string' && fallback ? fallback : email;
}

function buildPreview({from, to, jobs, leaves, payroll, users}) {
  const range = parseRange(from, to);
  if (!range.ok) {
    const error = new Error(range.message);
    error.status = 400;
    throw error;
  }
  const view = present(payroll, users);
  const hourMap = hoursFor(jobs, range.from, range.to);
  const leaveRows = absenceRows(leaves, range.from, range.to, 'leave');
  const sickRows = absenceRows(leaves, range.from, range.to, 'sick');
  const emails = new Set([...Object.keys(view.members), ...hourMap.keys()]);
  for (const row of leaveRows) if (row.email) emails.add(row.email);
  for (const row of sickRows) if (row.email) emails.add(row.email);
  const employees = [];
  const reviewBenefits = [];
  const reviewAbsences = [];
  for (const email of [...emails].filter(email => typeof email === 'string' && !isBlockedKey(email)).sort()) {
    const member = view.members[email] || presentMember({}, view.defaults, users[email]);
    const entries = (hourMap.get(email) || []).slice().sort((left, right) => left.date < right.date ? -1 : left.date > right.date ? 1 : 0);
    const byDate = sumByDate(entries);
    const leave = leaveRows.filter(row => row.email === email);
    const sick = sickRows.filter(row => row.email === email);
    const approved = [...leave, ...sick].map(row => ({email, status: 'approved', from: row.from, to: row.to, type: row.type}));
    const inspected = inspectBenefits(benefitMember(member), jobsForBenefits(entries), {leaves: approved, email});
    const benefits = inspected.ok ? inspected.calculated : null;
    if (benefits) reviewBenefits.push(benefits);
    for (const row of leave) reviewAbsences.push({type: 'leave', email, status: 'approved', from: row.from, to: row.to, days: row.days});
    for (const row of sick) reviewAbsences.push({type: 'sick', email, status: 'approved', from: row.from, to: row.to, days: row.days});
    employees.push({
      email,
      name: displayName(users, email, ''),
      active: member.active!==false&&(knownUser(users,email)?users[email].disabled!==true:true),
      inPayroll: Object.hasOwn(view.members, email),
      contract: member.contract,
      allowances: {
        mealMinHours: member.mealMinHours,
        mealPerDay: member.mealPerDay,
        commuteKm: member.commuteKm,
        kmRate: member.kmRate,
        bonuses: member.bonuses,
        overtimeMode:member.overtimeMode, overtimePremiumPct:member.overtimePremiumPct, holidayPremiumPct:member.holidayPremiumPct,
        overtimeMultiplier: member.overtimeMultiplier,
        holidayMultiplier: member.holidayMultiplier
      },
      deductions: member.deductions,
      hours: {
        total: byDate.reduce((sum, day) => sum + day.hours, 0),
        byDate,
        entries
      },
      leave: {approvedDays: leave.reduce((sum, row) => sum + row.days, 0), entries: leave},
      sick: {approvedDays: sick.reduce((sum, row) => sum + row.days, 0), entries: sick},
      benefits
    });
  }
  const legalReview = payrollReview.reviewPayroll({
    kind: 'settlement',
    jurisdiction: 'SI',
    date: range.from,
    absences: reviewAbsences,
    benefits: reviewBenefits
  });
  return {
    from: range.from,
    to: range.to,
    official: false,
    informativeOnly: true,
    legalLabel: legalReview.legalLabel || payrollReview.SETTLEMENT_LABEL,
    legalReview,
    employees
  };
}

module.exports = {
  BLOCKED_KEYS,
  BUILTIN_DEFAULTS,
  EMPLOYEE_LEAVE_FLOOR,
  present,
  presentMember,
  suggestedEmployment,
  accessFor,
  directory,
  redactFinanceSettings,
  samePayroll,
  payrollPayloadDiffers,
  applyUpdate,
  changedKeys,
  auditEntry,
  parseRange,
  buildPreview
};
