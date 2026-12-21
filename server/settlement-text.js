'use strict';

// A whitelist of JSON keys is not sufficient. Older journals also contain pasted
// names, rates and internal remarks inside descriptions, section and site names.
const clean = value => typeof value === 'string'
  ? value.normalize('NFKC').replace(/[\p{Cf}\p{Cc}]/gu,' ').replace(/\s+/g,' ').trim() : '';
const norm = value => clean(value).toLocaleLowerCase('sl');
const tokens = value => norm(value).match(/[\p{L}\p{M}\d]+/gu) || [];
const privateRates = /(?:nabav|marž|plačil|plač[aeo]\b|izplač|strošk|strošek|pavšal|purchase|salary)/iu;
const privateTerms = /(?:intern[aoie]\b|zaupno|zasebn|skrivno|confidential|opomb|note\b)/iu;
const financial = /(?:€|\bEUR\b|\bcen[aeio]\b|urna postavka|prodajn)/iu;

function outputText(record, options, visibility) {
  const personal = options.profile === 'individual';
  const restricted = personal || options.profile === 'external';
  const hideNames = restricted || !visibility.peopleNames;
  const names = new Set(), phrases = new Set(), prices = new Set();
  const hidePhrase = value => {
    const phrase = norm(value);
    if (phrase) phrases.add(phrase);
  };
  function hidePrice(value) {
    if (value == null || value === '' || !Number.isFinite(Number(value))) return;
    const n = Math.abs(Number(value));
    if (n) prices.add(n);
  }
  function hidePerson(name) {
    for (const word of tokens(name)) if ((word.length >= 2 || word === norm(name)) && /\p{L}/u.test(word)) names.add(word);
  }
  function rowData(row) {
    if (hideNames) {
      hidePerson(row.person || row.name);
      if (row.ownership === 'own') hidePerson(row.ownerName);
    }
    if (restricted) {
      for (const key of ['purchaseUnit','purchasePrice','purchaseTotal','nabavnaCena','cost','hourlyRate']) hidePrice(row[key]);
      for (const key of ['internalNote','internalNotes','privateNote','sourceTextPrivate']) hidePhrase(row[key]);
    }
    if (!visibility.prices) {
      for (const key of ['saleUnit','saleTotal','price','value','amount']) hidePrice(row[key]);
    }
  }
  if (hideNames) for (const row of options.people || []) hidePerson(row.name);
  for (const key of ['hours','work','materials','material','adjustments','additions','fixedPayments','people','byPerson']) {
    if (!Array.isArray(record[key])) continue;
    for (const row of record[key]) {
      rowData(row);
      if (restricted && ['adjustments','additions','fixedPayments'].includes(key) &&
          !(personal && options.person?.email && norm(row.personEmail || row.email) === norm(options.person.email))) {
        hidePhrase(row.description);
        hidePrice(row.amount ?? row.value);
      }
    }
  }
  if (!visibility.notes) hidePhrase(record.notes);
  if (restricted) {
    hidePhrase(record.internalNotes);
    hidePhrase(record.privateNote);
  }
  function filter(value, fallback = '', explicitName = false, explicitNote = false) {
    const text = clean(value);
    if (!text) return '';
    // A suspect label is omitted as a whole; replacing only a number can
    // change the meaning of a technical designation.
    if ((restricted || hideNames) && /@/.test(text)) return fallback;
    if (restricted && (privateRates.test(text) || (!explicitNote && privateTerms.test(text)))) return fallback;
    if (!visibility.prices && financial.test(text)) return fallback;
    if (!explicitName && hideNames && tokens(text).some(word=>names.has(word))) return fallback;
    const normalized = norm(text);
    for (const phrase of phrases) if (normalized.includes(phrase)) return fallback;
    for (const number of normalized.match(/\d+[.,]\d+/g) || []) {
      if (prices.has(Number(number.replace(',','.')))) return fallback;
    }
    return text;
  }
  return filter;
}
module.exports = {outputText,clean};
