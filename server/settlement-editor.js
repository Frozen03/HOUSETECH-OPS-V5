const MODES = {
  people: 'people', ljudi: 'people',
  project: 'project', projects: 'project', projekti: 'project', projektov: 'project',
  site: 'site', sites: 'site', object: 'site', objects: 'site', objekti: 'site', objektov: 'site',
  custom: 'custom', 'po meri': 'custom', 'po-meri': 'custom', pomeri: 'custom'
};
const TITLES = {people: 'Obračun ljudi', project: 'Obračun projektov', site: 'Obračun objektov', custom: 'Obračun po meri'};

function round(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}
function dateOk(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const [year, month, day] = String(value).split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}
function money(value, label) {
  if (value === '' || value == null) throw new Error('Manjka vrednost: ' + label);
  const number = Number(String(value).replace(',', '.'));
  if (!Number.isFinite(number) || number < 0) throw new Error('Neveljavna vrednost: ' + label);
  return number;
}
function normalizeMode(value) {
  const key = String(value || '').trim().toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(MODES, key)) throw new Error('Izberi način obračuna: ljudje, projekti, objekti ali po meri.');
  return MODES[key];
}
function named(list, withProject) {
  if (!Array.isArray(list)) return [];
  return list.map(item => {
    if (typeof item === 'string') return {id: '', name: item};
    const row = {id: String(item?.id || item?.email || ''), name: String(item?.name || '')};
    if (withProject) row.projectId = String(item?.projectId || '');
    return row;
  }).filter(item => item.name || item.id);
}
function hoursRow(row, index) {
  const hours = money(row.hours ?? row.ure ?? row.qty, 'ure');
  const purchaseUnit = money(row.purchaseUnit ?? row.purchasePrice ?? row.nabavnaCena, 'nabavna cena ure');
  const saleUnit = money(row.saleUnit ?? row.salePrice ?? row.prodajnaCena, 'prodajna cena ure');
  return {
    id: String(row.id || 'ure-' + (index + 1)),
    sourceJobId: row.sourceJobId ? String(row.sourceJobId) : '',
    person: String(row.person || row.oseba || ''),
    personEmail: String(row.personEmail || row.email || ''),
    project: String(row.project || row.projekt || ''),
    projectId: String(row.projectId || ''),
    site: String(row.site || row.object || row.objekt || ''),
    siteId: String(row.siteId || row.objectId || ''),
    date: String(row.date || ''),
    description: String(row.description || row.opis || ''),
    billable: row.billable === true,
    selected: row.selected === true,
    hours,
    uom: String(row.uom || 'h'),
    purchaseUnit,
    purchaseTotal: round(hours * purchaseUnit),
    saleUnit,
    saleTotal: round(hours * saleUnit)
  };
}
function materialRow(row, index) {
  const qty = money(row.qty ?? row.kolicina, 'količina materiala');
  const purchaseUnit = money(row.purchaseUnit ?? row.purchasePrice ?? row.nabavnaCena, 'nabavna cena materiala');
  const saleUnit = money(row.saleUnit ?? row.salePrice ?? row.prodajnaCena, 'prodajna cena materiala');
  return {
    id: String(row.id || 'mat-' + (index + 1)),
    sourceJobId: row.sourceJobId ? String(row.sourceJobId) : '',
    description: String(row.description || row.name || row.naziv || ''),
    person: String(row.person || ''),
    personEmail: String(row.personEmail || row.email || ''),
    project: String(row.project || ''),
    site: String(row.site || row.object || ''),
    date: String(row.date || ''),
    billable: row.billable === true,
    selected: row.selected === true,
    qty,
    uom: String(row.uom || 'kos'),
    purchaseUnit,
    purchaseTotal: round(qty * purchaseUnit),
    saleUnit,
    saleTotal: round(qty * saleUnit)
  };
}
function paymentRow(row, index, label) {
  return {
    id: String(row.id || label + '-' + (index + 1)),
    personEmail: String(row.personEmail || row.email || ''),
    person: String(row.person || row.oseba || ''),
    description: String(row.description || row.opis || ''),
    amount: money(row.amount ?? row.value ?? row.znesek, label)
  };
}
function list(value, alternate) {
  if (Array.isArray(value)) return value;
  if (Array.isArray(alternate)) return alternate;
  return [];
}
function compile(input) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const mode = normalizeMode(source.mode || source.kind);
  const periodFrom = String(source.periodFrom || source.from || '');
  const periodTo = String(source.periodTo || source.to || '');
  if (!dateOk(periodFrom) || !dateOk(periodTo) || periodFrom > periodTo) throw new Error('Izberi veljavno obdobje od-do.');
  const hours = list(source.hours, source.ure).map(hoursRow);
  const materials = list(source.materials, source.material).map(materialRow);
  const additions = list(source.additions, source.dodatki).map((row, index) => ({
    ...paymentRow(row, index, 'dodatek'),
    kind: String(row.kind || row.tip || 'dodatek').toLowerCase() === 'odbitek' ? 'odbitek' : 'dodatek'
  }));
  const fixedPayments = list(source.fixedPayments, source.fiksna).map((row, index) => paymentRow(row, index, 'fiksno plačilo'));
  const hoursPurchase = round(hours.reduce((sum, row) => sum + row.purchaseTotal, 0));
  const hoursSale = round(hours.reduce((sum, row) => sum + row.saleTotal, 0));
  const materialPurchase = round(materials.reduce((sum, row) => sum + row.purchaseTotal, 0));
  const materialSale = round(materials.reduce((sum, row) => sum + row.saleTotal, 0));
  const additionsTotal = round(additions.reduce((sum, row) => sum + (row.kind === 'odbitek' ? -row.amount : row.amount), 0));
  const fixedTotal = round(fixedPayments.reduce((sum, row) => sum + row.amount, 0));
  const purchaseTotal = round(hoursPurchase + materialPurchase);
  const saleTotal = round(hoursSale + materialSale);
  return {
    mode,
    periodFrom,
    periodTo,
    people: named(source.people),
    projects: named(source.projects),
    sites: named(source.sites, true),
    hours,
    materials,
    additions,
    fixedPayments,
    notes: String(source.notes || ''),
    title: String(source.title || TITLES[mode]),
    totals: {
      hoursPurchase,
      hoursSale,
      materialPurchase,
      materialSale,
      additions: additionsTotal,
      fixedPayments: fixedTotal,
      purchaseTotal,
      saleTotal,
      margin: round(saleTotal - purchaseTotal)
    }
  };
}
function isLocked(record) {
  if (!record || typeof record !== 'object') return false;
  const status = String(record.status || '').toLowerCase();
  return record.issued === true || record.archived === true || record.immutable === true || ['izdano', 'arhivirano', 'archived', 'issued'].includes(status) || record.pdfArchive?.status === 'archived';
}
function snapshot(jobs, input) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const periodFrom = String(source.periodFrom || source.from || '');
  const periodTo = String(source.periodTo || source.to || '');
  const mode = String(source.mode || source.kind || '').trim().toLowerCase();
  const hours = [];
  const materials = [];
  for (const job of Array.isArray(jobs) ? jobs : []) {
    const date = String(job.dateISO || '');
    if (periodFrom && date && (date < periodFrom || date > periodTo)) continue;
    if (['project', 'projects', 'projekti', 'projektov'].includes(mode) && source.projectId && String(job.projectId) !== String(source.projectId)) continue;
    if (['site', 'sites', 'object', 'objects', 'objekti', 'objektov'].includes(mode) && source.siteId && String(job.objectId || '') !== String(source.siteId)) continue;
    if (['people', 'ljudi'].includes(mode) && source.email && String(job.email || '') !== String(source.email)) continue;
    hours.push({
      sourceJobId: String(job.id || ''),
      person: String(job.employee || ''),
      personEmail: String(job.email || ''),
      project: String(job.projectName || ''),
      projectId: String(job.projectId || ''),
      site: String(job.objectName || ''),
      siteId: String(job.objectId || ''),
      date,
      description: String(job.activity || ''),
      hours: job.hours,
      purchaseUnit: job.purchaseRate != null ? job.purchaseRate : (job.nabavnaCena != null ? job.nabavnaCena : 0),
      saleUnit: job.saleRate != null ? job.saleRate : (job.prodajnaCena != null ? job.prodajnaCena : 0)
    });
    const nested = Array.isArray(job.objectEntries) ? job.objectEntries.flatMap(entry => Array.isArray(entry.materials) ? entry.materials : []) : [];
    const rows = nested.length ? nested : (Array.isArray(job.materials) ? job.materials : []);
    for (const item of rows) {
      materials.push({
        sourceJobId: String(job.id || ''),
        description: String(item.name || ''),
        qty: item.qty,
        uom: String(item.uom || 'kos'),
        purchaseUnit: item.purchasePrice != null ? item.purchasePrice : (item.nabavnaCena != null ? item.nabavnaCena : 0),
        saleUnit: item.salePrice != null ? item.salePrice : (item.prodajnaCena != null ? item.prodajnaCena : 0)
      });
    }
  }
  return {...source, hours, materials};
}
module.exports = {compile, snapshot, isLocked, normalizeMode};
