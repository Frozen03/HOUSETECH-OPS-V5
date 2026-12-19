const MAX_QUERY = 80;
const MAX_TOKENS = 8;
const GROUPS = [
  ['kamera', 'bulletcam', 'domecam', 'turretcam', 'cctv', 'nadzor', 'nvr'],
  ['alarm', 'hub', 'senzor', 'sirena'],
  ['domofon', 'intercom'],
  ['switch', 'router', 'utp', 'mreza'],
  ['kabel', 'vodnik'],
  ['razdelilnik', 'omarica'],
  ['predracun', 'ponudba'],
  ['avans', 'predplacilo'],
  ['dobropis', 'creditnote'],
  ['obracun', 'settlement']
];
const synonymOf = new Map();
for (const group of GROUPS) for (const token of group) synonymOf.set(token, group);

function fold(value) {
  return String(value ?? '')
    .replace(/[ČčĆć]/g, 'c')
    .replace(/[Šš]/g, 's')
    .replace(/[Žž]/g, 'z')
    .replace(/[Đđ]/g, 'd')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}
function tokensOf(value) {
  return fold(value).replace(/[_/]+/g, '').split(/[^a-z0-9]+/).filter(token => token && token.length <= 40).slice(0, 80);
}
function amountForms(number) {
  if (!Number.isFinite(number)) return [];
  const cents = Math.round(Math.abs(number) * 100);
  const euros = (cents / 100).toFixed(2);
  const [whole, fraction] = euros.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return [whole, euros, euros.replace('.', ','), grouped + ',' + fraction, grouped + '.' + fraction];
}
function amountTokens(value) {
  const found = new Set();
  const text = String(value ?? '');
  const pattern = /\d{1,3}(?:[.\s]\d{3})+(?:,\d{2})?|\d+(?:[.,]\d{2})?/g;
  let match;
  while ((match = pattern.exec(text))) {
    const raw = match[0].replace(/\s/g, '');
    let number;
    if (/,\d{2}$/.test(raw)) number = Number(raw.replace(/\./g, '').replace(',', '.'));
    else if (/\.\d{2}$/.test(raw) && raw.split('.').length === 2) number = Number(raw.replace(/,/g, ''));
    else number = Number(raw.replace(/[.,]/g, ''));
    if (Number.isFinite(number)) amountForms(number).forEach(form => tokensOf(form).forEach(token => found.add(token)));
  }
  return [...found];
}
function expand(token) {
  const group = synonymOf.get(token);
  return group ? group : [token];
}
function damerau(left, right, max) {
  if (Math.abs(left.length - right.length) > max || left.length > 32 || right.length > 32) return max + 1;
  const rows = [new Array(right.length + 1), new Array(right.length + 1), new Array(right.length + 1)];
  for (let column = 0; column <= right.length; column += 1) rows[0][column] = column;
  for (let row = 1; row <= left.length; row += 1) {
    const current = rows[row % 3];
    const previous = rows[(row - 1) % 3];
    const before = rows[(row - 2) % 3];
    current[0] = row;
    let best = current[0];
    for (let column = 1; column <= right.length; column += 1) {
      const cost = left[row - 1] === right[column - 1] ? 0 : 1;
      let value = Math.min(previous[column] + 1, current[column - 1] + 1, previous[column - 1] + cost);
      if (row > 1 && column > 1 && left[row - 1] === right[column - 2] && left[row - 2] === right[column - 1]) value = Math.min(value, before[column - 2] + 1);
      current[column] = value;
      if (value < best) best = value;
    }
    if (best > max) return max + 1;
  }
  return rows[left.length % 3][right.length];
}
function tolerance(token) {
  if (token.length >= 7) return 2;
  if (token.length >= 4) return 1;
  return 0;
}
function tokenMatches(queryToken, docTokens) {
  for (const token of expand(queryToken)) if (docTokens.has(token)) return true;
  if(/^[a-z]{3,}$/.test(queryToken)&&[...docTokens].some(t=>t.startsWith(queryToken)))return true;
  const max = /^[a-z]{5,}$/.test(queryToken)?Math.min(1,tolerance(queryToken)):0;
  if (!max) return false;
  for (const token of docTokens) {
    if (damerau(queryToken, token, max) <= max) return true;
  }
  for (const key of synonymOf.keys()) {
    if (damerau(queryToken, key, max) <= max) {
      for (const token of expand(key)) if (docTokens.has(token)) return true;
    }
  }
  return false;
}
function pushField(fields, label, value) {
  const text = String(value ?? '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
  if (text) fields.push({label, text: text.slice(0, 500)});
}
function walkItem(fields, item) {
  if (!item || typeof item !== 'object') return;
  pushField(fields, 'Postavka', item.name || item.desc || item.title);
  pushField(fields, 'Opis', item.description || item.detail);
  pushField(fields, 'Kategorija', item.category);
  pushField(fields, 'SKU', item.sku || item.code || item.artNr);
  for (const alt of item.alternatives || []) walkItem(fields, alt);
}
function collect(record) {
  const fields = [];
  pushField(fields, 'Naziv', record.name);
  pushField(fields, 'Dobavitelj', record.supplier);
  pushField(fields, 'Partner', record.payerPayee);
  pushField(fields, 'Sklic', record.reference||record.paymentReference||record.sklic);
  pushField(fields, 'Namen', record.purpose);
  pushField(fields, 'ID/IBAN', record.iban||record.accountIban);
  pushField(fields, 'Davčna', record.vatId);
  pushField(fields, 'Naslov', record.address);
  pushField(fields, 'Pošta', record.post);
  pushField(fields, 'Kategorija', record.category);
  pushField(fields, 'Enota', record.uom);
  pushField(fields, 'Datum', record.date||record.periodFrom||record.from);
  pushField(fields, 'Številka', record.no || record.number || record.docNo);
  pushField(fields, 'Naslov', record.title || record.subject);
  pushField(fields, 'Opis', record.description || record.header);
  pushField(fields, 'Opombe', record.notes);
  pushField(fields, 'Partner', record.customer?.name || record.partner?.name || record.partner);
  pushField(fields, 'Davčna', record.customer?.vatId || record.customer?.taxId);
  pushField(fields, 'Naslov partnerja', record.customer?.address);
  pushField(fields, 'Projekt', record.project || record.projectName);
  pushField(fields, 'Objekt', record.site || record.object || record.objectName || record.propertyAddress || record.location);
  for (const item of record.items || record.lines || []) walkItem(fields, item);
  for (const row of record.hours || record.work || []) pushField(fields, 'Postavka', row.description || row.desc);
  for (const row of record.materials || record.material || []) pushField(fields, 'Postavka', row.description || row.name);
  for (const row of record.people || []) pushField(fields, 'Partner', row.name);
  for (const row of record.sites || record.projects || []) pushField(fields, 'Objekt', row.name);
  pushField(fields, 'PDF', record.extractedText || record.pdfText || record.ocrText || record.sourceText);
  const amounts = [];
  for (const value of [record.totals?.net, record.totals?.gross, record.totals?.total, record.totalGross, record.total,record.amount,record.activePrice,record.price]) {
    if (Number.isFinite(Number(value))) amounts.push(...amountForms(Number(value)));
  }
  for (const field of fields) amounts.push(...amountTokens(field.text));
  const tokenSet = new Set();
  for (const field of fields) for (const token of tokensOf(field.text)) tokenSet.add(token);
  for (const amount of amounts) for (const token of tokensOf(amount)) tokenSet.add(token);
  return {
    id: String(record.id || ''),
    type: String(record.type || (record.kind ? 'internal' : '')),
    searchKind:record.searchKind||'document',
    targetId:record.targetId||record.id,
    amountValues:new Set([record.totals?.net,record.totals?.gross,record.totals?.total,record.totalGross,record.total,record.amount,record.activePrice,record.price].filter(v=>v!=null&&v!==''&&Number.isFinite(Number(v))).map(v=>Math.round(Number(v)*100))),
    identifiers:[record.no,record.number,record.docNo,record.reference,record.paymentReference,record.vatId,record.customer?.vatId,record.iban,record.accountIban].filter(Boolean).map(v=>fold(v).replace(/[^a-z0-9]/g,'')),
    status: String(record.status || (record.number ? 'Shranjeno' : '')),
    date: String(record.date || record.periodFrom || record.from || '').slice(0, 10),
    docNo: String(record.no || record.number || ''),
    title: String(record.title || record.subject || record.no || record.number || record.name || record.description || record.supplier || 'Dokument'),
    partner: String(record.customer?.name || record.supplier || record.payerPayee || record.partner?.name || record.partner || ''),
    totalGross: Number(record.totals?.gross ?? record.totals?.total ?? record.totalGross ?? record.amount ?? record.activePrice ?? record.price ?? 0) || 0,
    fields,
    tokens: tokenSet
  };
}
function snippet(entry, queryTokens) {
  for (const field of entry.fields) {
    const folded = fold(field.text);
    const hit = queryTokens.some(token => expand(token).some(alt => folded.includes(alt)) || folded.includes(token));
    if (!hit) continue;
    return (field.label + ': ' + field.text).slice(0, 180);
  }
  const first = entry.fields[0];
  return first ? (first.label + ': ' + first.text).slice(0, 180) : entry.title;
}
let index = [];
function rebuild(records) {
  index = (Array.isArray(records) ? records : []).filter(record => record && typeof record === 'object' && record.id).map(collect);
}
function parseQuery(raw) {
  const text = String(raw ?? '');
  if (!text.trim()) {
    const error = new Error('Vpiši iskalni niz.');
    error.status = 400;
    throw error;
  }
  if (text.length > MAX_QUERY) {
    const error = new Error('Iskalni niz je predolg.');
    error.status = 400;
    throw error;
  }
  // Keep invoice codes intact; decimals use an exact cents comparison.
  const tokens=[...new Set(fold(text).match(/[a-z0-9]+(?:[.,/_-][a-z0-9]+)*/g)||[])];
  if (!tokens.length) return [];
  if (tokens.length > MAX_TOKENS) {
    const error = new Error('Preveč iskalnih besed.');
    error.status = 400;
    throw error;
  }
  return tokens;
}
function termScore(term,row){
 const compact=term.replace(/[^a-z0-9]/g,'');
 if(row.identifiers.some(v=>v===compact))return 12;
 // A typed partial number or code is a prefix match only; never use typo tolerance for amounts/IDs.
 if(/\d/.test(term)){
  if(/^\d+(?:[.,]\d{2})$/.test(term)||/^\d{1,3}(?:\.\d{3})+,\d{2}$/.test(term)){
   const value=term.includes(',')?Number(term.replace(/\./g,'').replace(',','.')):Number(term);
   return row.amountValues.has(Math.round(value*100))?12:0;
  }
  if(/^\d+$/.test(term)&&row.amountValues.has(Number(term)*100))return 8;
  if(compact.length>=3&&row.identifiers.some(v=>v.startsWith(compact)))return 6;
  if(row.tokens.has(compact)||row.tokens.has(term))return 4;
  if(row.fields.some(f=>fold(f.text).includes(term)))return 3;
  return 0;
 }
 if(row.tokens.has(term))return 8;
 if([...row.tokens].some(v=>v.startsWith(term)&&term.length>=3))return 5;
 return tokenMatches(term,row.tokens)?2:0;
}
function search(raw, filters) {
  const tokens = parseQuery(raw);
  if (!tokens.length) return {query: [], total: 0, results: []};
  const source = filters && typeof filters === 'object' ? filters : {};
  let rows = index.slice();
  const type = String(source.type || source.docType || '').trim().toLowerCase();
  const status = String(source.status || '').trim().toLowerCase();
  const dateFrom = String(source.dateFrom || '');
  const dateTo = String(source.dateTo || '');
  const kind=String(source.kind||'');if(kind)rows=rows.filter(row=>row.searchKind===kind);
  if (type) rows = rows.filter(row => row.type.toLowerCase() === type);
  if (status) rows = rows.filter(row => row.status.toLowerCase() === status);
  if (dateFrom) rows = rows.filter(row => row.date && row.date >= dateFrom);
  if (dateTo) rows = rows.filter(row => row.date && row.date <= dateTo);
  const matched = [];
  for (const row of rows) {
    const scores=tokens.map(token=>termScore(token,row));if(scores.some(n=>!n))continue;
    let score=scores.reduce((a,b)=>a+b,0);if(row.fields.some(f=>fold(f.text).includes(fold(raw).trim())))score+=8;
    matched.push({
      id: row.id,
      kind:row.searchKind,targetId:row.targetId,
      type: row.type,
      docNo: row.docNo,
      title: row.title,
      partner: row.partner,
      totalGross: row.totalGross,
      snippet: snippet(row, tokens),
      link: '#doc=' + encodeURIComponent(row.id.replace(/[^A-Za-z0-9_-]/g, '')),
      score
    });
  }
  matched.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, 'sl'));
  const limit = Math.min(50, Math.max(1, Number(source.limit) || 20));
  return {query: tokens, total: matched.length, results: matched.slice(0, limit)};
}
module.exports = {rebuild, search, fold, tokensOf};
