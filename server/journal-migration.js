const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { journalFields } = require('./journal-core');

function parseJobs(raw) {
  const text = raw.replace(/^\uFEFF/, '').trim();
  let parsed, recovered = false;
  try { parsed = JSON.parse(text); }
  catch (originalError) {
    // Recognize the supplied terminal copy only; never discard arbitrary broken JSON.
    const copy = text.match(/^(\{[\s\S]*\])\s*render@[^\r\n]*:\S*\$\s*$/);
    if (!copy) throw new Error('jobs.json ni veljaven JSON: ' + originalError.message);
    parsed = JSON.parse('[' + copy[1]);
    recovered = true;
  }
  if (!Array.isArray(parsed)) throw new Error('jobs.json mora vsebovati seznam.');
  const ids = new Set();
  for (const j of parsed) {
    if (!j || typeof j.id !== 'string' || ids.has(j.id) || !Number.isFinite(Number(j.ts)) || !Number.isFinite(Number(j.hours)))
      throw new Error('jobs.json vsebuje neveljaven ali podvojen zapis.');
    ids.add(j.id);
  }
  return { jobs: parsed, recovered };
}

const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Ljubljana', year:'numeric', month:'2-digit', day:'2-digit' });
const totalHours = jobs => Math.round(jobs.reduce((s,j) => s + Number(j.hours || 0), 0) * 100) / 100;
function mergeLegacyJobs(jobs, projects, protectedIds = new Set()) {
  const buckets = new Map(), replacements = new Map(), removed = new Set(), groups = [], skipped = [];
  for (const j of jobs) {
    if (Array.isArray(j.objectEntries) || !j.objectId || !j.email || !j.projectId || !j.activity?.trim() || Number(j.hours) <= 0 ||
        !/^\d{2}:\d{2}$/.test(j.timeFrom || '') || !/^\d{2}:\d{2}$/.test(j.timeTo || '')) continue;
    const key = JSON.stringify([j.email,j.projectId,dayFormat.format(new Date(Number(j.ts))),j.timeFrom,j.timeTo,Number(j.hours)]);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(j);
  }
  for (const group of buckets.values()) {
    if (group.length < 2) continue;
    const ids = group.map(j => j.id);
    let reason = '';
    if (group.some(j => j.financeDocId || protectedIds.has(j.id))) reason = 'Povezano s finančnim dokumentom';
    else if (new Set(group.map(j => j.objectId)).size !== group.length) reason = 'Ponovljen isti objekt';
    else if (Math.max(...group.map(j => Number(j.ts))) - Math.min(...group.map(j => Number(j.ts))) > 2000) reason = 'Vpisi niso nastali skupaj';
    else if (new Set(group.map(j => JSON.stringify([j.serviceCatalogId,j.serviceRate,j.serviceVat]))).size > 1) reason = 'Različne cene dela';
    if (reason) { skipped.push({ ids, reason }); continue; }
    const first = group[0];
    const fields = journalFields({ projectId:first.projectId, objectEntries:group.map(j => ({
      objectId:j.objectId, objectName:j.objectName, activity:j.activity, materials:j.materials || []
    })) }, projects, { allowHistoricalProject:true });
    const photos = [...new Map(group.flatMap(j => j.photos || []).map(p => [p.url || JSON.stringify(p), p])).values()];
    replacements.set(first.id, { ...first, ...fields, photos, mergedJobIds:ids, journalMigrationVersion:1 });
    group.slice(1).forEach(j => removed.add(j.id));
    groups.push({ id:first.id, sourceIds:ids, employee:first.employee || first.email, email:first.email,
      projectId:first.projectId, date:dayFormat.format(new Date(Number(first.ts))),
      hoursBefore:totalHours(group), hoursAfter:Number(first.hours) });
  }
  const result = jobs.filter(j => !removed.has(j.id)).map(j => replacements.get(j.id) || j);
  return { jobs:result, report:{ version:1, recordsBefore:jobs.length, recordsAfter:result.length,
    hoursBefore:totalHours(jobs), hoursAfter:totalHours(result), groups, skipped } };
}

function loadAndMigrateJobs(file, projects, { apply = true } = {}) {
  if (!fs.existsSync(file)) return { jobs:[], report:{ groups:[], skipped:[] }, changed:false };
  const raw = fs.readFileSync(file, 'utf8');
  const parsed = parseJobs(raw);
  const docsFile = path.join(path.dirname(file), 'finance_docs.json');
  // Refuse migration if finance references cannot be checked.
  const docs = fs.existsSync(docsFile) ? JSON.parse(fs.readFileSync(docsFile,'utf8').replace(/^\uFEFF/,'')) : [];
  const protectedIds = new Set(docs.flatMap(d => d.sourceJobIds || []));
  const result = mergeLegacyJobs(parsed.jobs, projects, protectedIds);
  result.changed = parsed.recovered || result.report.groups.length > 0;
  result.report.recoveredTerminalCopy = parsed.recovered;
  if (apply && result.changed) {
    const backupDir = path.join(path.dirname(file), 'backups', 'journal-project-v1');
    fs.mkdirSync(backupDir, { recursive:true });
    const stamp = new Date().toISOString().replace(/[:.]/g,'-') + '-' + crypto.randomBytes(4).toString('hex');
    const backup = path.join(backupDir, stamp + '-jobs.json');
    fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL);
    result.report.backup = backup;
    // Write report before the data; the original copy always remains recoverable.
    fs.writeFileSync(path.join(backupDir, stamp + '-report.json'), JSON.stringify(result.report,null,2), { flag:'wx' });
    const temporary = file + '.' + stamp + '.tmp';
    try {
      fs.writeFileSync(temporary, JSON.stringify(result.jobs,null,2) + '\n', { flag:'wx' });
      fs.renameSync(temporary,file);
    } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
  }
  return result;
}
module.exports = { parseJobs, mergeLegacyJobs, loadAndMigrateJobs };
