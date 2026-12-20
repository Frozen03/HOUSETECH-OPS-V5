'use strict';
const QRCode = require('qrcode');
const Segments = require('qrcode/lib/core/segments');

// ZBS UPN QR (tehnični standard, verzija 1.1): 19 data fields plus a 3-digit
// length total. Every field, including the total, ends with LF. Bytes are
// ISO-8859-2 behind ECI 000004, QR version 15, error correction M.
// node-qrcode has no ECI mode, so a leading {mode:'eci'} segment is turned
// into the 4-bit ECI indicator plus the 8-bit assignment before the byte data.
const ECI_MODE = { id: 'ECI', bit: 0b0111, ccBits: [0, 0, 0] };
const originalFromArray = Segments.fromArray;
Segments.fromArray = function fromArrayWithEci(array) {
  const lead = Array.isArray(array) && array[0] && array[0].mode === 'eci';
  const built = originalFromArray(lead ? array.slice(1) : array);
  if (lead) built.unshift(eciSegment(Number(array[0].assignment) || 4));
  return built;
};

function eciSegment(assignment) {
  return {
    mode: ECI_MODE,
    getLength() { return 0; },
    getBitsLength() { return 8; },
    write(bitBuffer) { bitBuffer.put(assignment, 8); }
  };
}

// ISO-8859-2 bytes 0xA0–0xFF. ASCII 0x00–0x7F is unchanged.
const LATIN2 = new Map([
  [0x00A0, 0xA0], [0x0104, 0xA1], [0x02D8, 0xA2], [0x0141, 0xA3], [0x00A4, 0xA4],
  [0x013D, 0xA5], [0x015A, 0xA6], [0x00A7, 0xA7], [0x00A8, 0xA8], [0x0160, 0xA9],
  [0x015E, 0xAA], [0x0164, 0xAB], [0x0179, 0xAC], [0x00AD, 0xAD], [0x017D, 0xAE],
  [0x017B, 0xAF], [0x00B0, 0xB0], [0x0105, 0xB1], [0x02DB, 0xB2], [0x0142, 0xB3],
  [0x00B4, 0xB4], [0x013E, 0xB5], [0x015B, 0xB6], [0x02C7, 0xB7], [0x00B8, 0xB8],
  [0x0161, 0xB9], [0x015F, 0xBA], [0x0165, 0xBB], [0x017A, 0xBC], [0x02DD, 0xBD],
  [0x017E, 0xBE], [0x017C, 0xBF], [0x0154, 0xC0], [0x00C1, 0xC1], [0x00C2, 0xC2],
  [0x0102, 0xC3], [0x00C4, 0xC4], [0x0139, 0xC5], [0x0106, 0xC6], [0x00C7, 0xC7],
  [0x010C, 0xC8], [0x00C9, 0xC9], [0x0118, 0xCA], [0x00CB, 0xCB], [0x011A, 0xCC],
  [0x00CD, 0xCD], [0x00CE, 0xCE], [0x010E, 0xCF], [0x0110, 0xD0], [0x0143, 0xD1],
  [0x0147, 0xD2], [0x00D3, 0xD3], [0x00D4, 0xD4], [0x0150, 0xD5], [0x00D6, 0xD6],
  [0x00D7, 0xD7], [0x0158, 0xD8], [0x016E, 0xD9], [0x00DA, 0xDA], [0x0170, 0xDB],
  [0x00DC, 0xDC], [0x00DD, 0xDD], [0x0162, 0xDE], [0x00DF, 0xDF], [0x0155, 0xE0],
  [0x00E1, 0xE1], [0x00E2, 0xE2], [0x0103, 0xE3], [0x00E4, 0xE4], [0x013A, 0xE5],
  [0x0107, 0xE6], [0x00E7, 0xE7], [0x010D, 0xE8], [0x00E9, 0xE9], [0x0119, 0xEA],
  [0x00EB, 0xEB], [0x011B, 0xEC], [0x00ED, 0xED], [0x00EE, 0xEE], [0x010F, 0xEF],
  [0x0111, 0xF0], [0x0144, 0xF1], [0x0148, 0xF2], [0x00F3, 0xF3], [0x00F4, 0xF4],
  [0x0151, 0xF5], [0x00F6, 0xF6], [0x00F7, 0xF7], [0x0159, 0xF8], [0x016F, 0xF9],
  [0x00FA, 0xFA], [0x0171, 0xFB], [0x00FC, 0xFC], [0x00FD, 0xFD], [0x0163, 0xFE],
  [0x02D9, 0xFF]
]);

function fail(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

function encodeIso88592(text) {
  const bytes = [];
  for (const ch of String(text)) {
    const code = ch.codePointAt(0);
    if (code <= 0x7F) bytes.push(code);
    else if (LATIN2.has(code)) bytes.push(LATIN2.get(code));
  }
  return Buffer.from(bytes);
}

function sanitizeText(value, max) {
  const cleaned = String(value ?? '').replace(/[\u0000-\u001F\u007F\u0080-\u009F]/g, '').trim();
  let out = '';
  for (const ch of cleaned) {
    if (out.length >= max) break;
    const code = ch.codePointAt(0);
    if ((code >= 0x20 && code <= 0x7E) || LATIN2.has(code)) out += ch;
  }
  return out.trim().slice(0, max);
}

function mod97(numeric) {
  let rem = 0;
  for (const ch of numeric) rem = (rem * 10 + (ch.charCodeAt(0) - 48)) % 97;
  return rem;
}

function expandIban(value) {
  let out = '';
  for (const ch of value) out += ch >= 'A' && ch <= 'Z' ? String(ch.charCodeAt(0) - 55) : ch;
  return out;
}

function normalizeIban(value) {
  const iban = String(value ?? '').replace(/[\u0000-\u001F\u007F\u0080-\u009F\s]/g, '').toUpperCase();
  if (!/^SI\d{17}$/.test(iban)) throw fail('INVALID_IBAN');
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  if (mod97(expandIban(rearranged)) !== 1) throw fail('INVALID_IBAN');
  return iban;
}

// ZBS reference rules v1.4. K is the last digit of the marked group.
// Weights start at 2 on the right and increase leftward. Results 10 and 11 become 0.
const SI_MODELS = {
  '00': { min: 1, max: 3, checks: [] },
  '01': { min: 1, max: 3, checks: [[0, 1, 2]] },
  '02': { min: 3, max: 3, checks: [[1], [2]] },
  '03': { min: 3, max: 3, checks: [[0], [1], [2]] },
  '04': { min: 3, max: 3, checks: [[0], [2]] },
  '05': { min: 1, max: 3, checks: [[0]] },
  '06': { min: 2, max: 3, checks: [[1, 2]] },
  '07': { min: 2, max: 3, checks: [[1]] },
  '08': { min: 3, max: 3, checks: [[0, 1], [2]] },
  '09': { min: 1, max: 3, checks: [[0, 1]] },
  '10': { min: 2, max: 3, checks: [[0], [1, 2]] },
  '11': { min: 2, max: 3, checks: [[0], [1]] },
  '12': { min: 1, max: 1, partMax: 13, digitMax: 13, checks: [[0]] },
  '18': { min: 2, max: 3, checks: [[0], [1]] },
  '19': { min: 2, max: 3, checks: [[0], [1]] },
  '21': { min: 2, max: 2, checks: [[0]] },
  '22': { min: 2, max: 2, checks: [[0]] },
  '23': { min: 2, max: 2, checks: [[0], [1]] },
  '28': { min: 2, max: 3, checks: [[0], [1]] },
  '31': { min: 2, max: 2, checks: [[0]] },
  '32': { min: 2, max: 2, checks: [[0]] },
  '38': { min: 2, max: 3, checks: [[0], [1]] },
  '40': { min: 2, max: 3, checks: [[0], [1]] },
  '41': { min: 2, max: 3, checks: [[0], [1]] },
  '48': { min: 2, max: 3, checks: [[0], [1]] },
  '49': { min: 2, max: 3, checks: [[0], [1]] },
  '51': { min: 2, max: 3, checks: [[0], [1]] },
  '55': { min: 1, max: 3, checks: [[0]] },
  '58': { min: 2, max: 3, checks: [[0], [1]] },
  '99': { min: 0, max: 0, checks: [] }
};

function mod11Ok(digits) {
  if (!/^\d{2,}$/.test(digits)) return false;
  const body = digits.slice(0, -1);
  let sum = 0;
  for (let i = 0; i < body.length; i++) sum += Number(body[i]) * (body.length - i + 1);
  let check = 11 - (sum % 11);
  if (check === 10 || check === 11) check = 0;
  return Number(digits[digits.length - 1]) === check;
}

function referenceParts(body, rule) {
  if (rule.max === 0) return body === '' ? [] : null;
  if (!/^\d+(?:-\d+){0,2}$/.test(body)) return null;
  const parts = body.split('-');
  const partMax = rule.partMax || 12;
  const digitMax = rule.digitMax || 20;
  if (parts.length < rule.min || parts.length > rule.max) return null;
  if (parts.some(part => part.length < 1 || part.length > partMax)) return null;
  if (parts.reduce((sum, part) => sum + part.length, 0) > digitMax) return null;
  if (body.length > 22) return null;
  for (let i = 1; i < parts.length; i++) if (parts[i].length > 1 && parts[i].startsWith('0')) return null;
  return parts;
}

function checksPass(parts, groups) {
  for (const indexes of groups) {
    const used = indexes.filter(index => index < parts.length);
    if (!used.length || used[0] !== indexes[0]) continue;
    if (!mod11Ok(used.map(index => parts[index]).join(''))) return false;
  }
  return true;
}

function rfReferenceOk(value) {
  if (!/^RF\d{2}[A-Z0-9]{1,21}$/.test(value) || value.length > 26) return false;
  return mod97(expandIban(value.slice(4) + value.slice(0, 4))) === 1;
}

function isValidReference(value) {
  try { normalizeReference(value); return true; }
  catch { return false; }
}

function normalizeReference(value) {
  const compact = String(value ?? '').replace(/[\u0000-\u001F\u007F\u0080-\u009F\s]/g, '').toUpperCase();
  if (compact.length < 4 || compact.length > 26) throw fail('INVALID_REFERENCE');
  if (compact.startsWith('RF')) {
    if (!rfReferenceOk(compact)) throw fail('INVALID_REFERENCE');
    return compact;
  }
  const model = compact.slice(2, 4);
  const rule = SI_MODELS[model];
  if (!compact.startsWith('SI') || !rule) throw fail('INVALID_REFERENCE');
  const parts = referenceParts(compact.slice(4), rule);
  if (!parts || !checksPass(parts, rule.checks)) throw fail('INVALID_REFERENCE');
  return compact;
}

function normalizePurposeCode(value) {
  if (value == null || String(value).trim() === '') return 'OTHR';
  const code = String(value).replace(/[\u0000-\u001F\u007F\u0080-\u009F]/g, '').trim().toUpperCase();
  if (!/^[A-Z]{4}$/.test(code)) throw fail('INVALID_PURPOSE_CODE');
  return code;
}

function formatDueDate(value) {
  if (value == null || String(value).trim() === '') return '';
  const match = String(value).trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) throw fail('INVALID_DUE_DATE');
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) throw fail('INVALID_DUE_DATE');
  return String(day).padStart(2, '0') + '.' + String(month).padStart(2, '0') + '.' + String(year);
}

function amountCents(amount) {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0 || amount > 999999999.99) throw fail('INVALID_AMOUNT');
  const cents = Math.round(amount * 100);
  if (!Number.isSafeInteger(cents) || cents < 0 || cents > 99999999999) throw fail('INVALID_AMOUNT');
  return String(cents).padStart(11, '0');
}

function buildPayload(input) {
  const source = input || {};
  const fields = [
    'UPNQR',
    '',
    '',
    '',
    '',
    sanitizeText(source.payerName, 33),
    sanitizeText(source.payerAddress, 33),
    sanitizeText(source.payerCity, 33),
    amountCents(source.amount),
    '',
    '',
    normalizePurposeCode(source.purposeCode),
    sanitizeText(source.purpose, 42),
    formatDueDate(source.dueDate),
    normalizeIban(source.payeeIban),
    normalizeReference(source.reference),
    sanitizeText(source.payeeName, 33),
    sanitizeText(source.payeeAddress, 33),
    sanitizeText(source.payeeCity, 33)
  ];
  const counted = fields.map(field => field + '\n').join('');
  const byteLength = encodeIso88592(counted).length;
  if (byteLength !== counted.length || byteLength > 999) throw fail('PAYLOAD_TOO_LONG');
  const payload = counted + String(byteLength).padStart(3, '0') + '\n';
  if (payload.length > 411 || encodeIso88592(payload).length !== payload.length) throw fail('PAYLOAD_TOO_LONG');
  return payload;
}

const QR_OPTIONS = { errorCorrectionLevel: 'M', version: 15, margin: 4 };

function qrSegments(payload) {
  return [
    { mode: 'eci', assignment: 4 },
    { data: encodeIso88592(payload), mode: 'byte' }
  ];
}

function qrMatrix(payload) {
  const QRCode = require('qrcode');
  const symbol = QRCode.create(qrSegments(payload), QR_OPTIONS);
  const size = symbol.modules.size;
  const grid = [];
  for (let row = 0; row < size; row++) {
    const line = [];
    for (let col = 0; col < size; col++) line.push(Boolean(symbol.modules.get(row, col)));
    grid.push(line);
  }
  return grid;
}

async function buildUpnQr(input) {
  const payload = buildPayload(input);
  const segments = qrSegments(payload);
  const pngDataUrl = await QRCode.toDataURL(segments, QR_OPTIONS);
  const svg = await QRCode.toString(segments, { ...QR_OPTIONS, type: 'svg' });
  return { payload, pngDataUrl, svg };
}

function advanceDoc(doc, prefix) {
  if (prefix === 'A') return true;
  const type = String(doc.type || doc.docType || '').toLowerCase();
  return prefix === '' && (type === 'advance' || type.includes('avan'));
}

// B1 stores 001/2026 for an issued invoice and A001/2026 for an advance.
// The SI00 reference drops the series letter and leading zeros. Advance keeps a -2 suffix.
function si00Reference(doc) {
  if (!doc || typeof doc !== 'object') return null;
  if (String(doc.status || '').toLowerCase() === 'osnutek') return null;
  const number = String(doc.no || doc.number || doc.docNo || '').trim();
  const match = number.match(/^([A-Z]?)(\d+)\/(\d{4})$/);
  if (!match) return null;
  const seq = Number(match[2]);
  const year = Number(match[3]);
  if (!Number.isInteger(seq) || seq < 1 || !Number.isInteger(year)) return null;
  const body = String(seq) + '-' + match[3];
  if (advanceDoc(doc, match[1])) return 'SI00 ' + body + '-2';
  if (match[1] === '') return 'SI00 ' + body;
  return null;
}

module.exports = { normalizeIban, buildUpnQr, si00Reference, encodeIso88592, isValidReference, qrSegments, QR_OPTIONS, qrMatrix };
