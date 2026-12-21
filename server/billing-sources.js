'use strict';
const {workFromJournal, amount} = require('./v5-core');
const {nameKey, unitKey} = require('./item-identity');
const {assertOwner} = require('./knowledge-context');

const text = value => String(value ?? '').trim();
function number(value) {
  const n = amount(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

// A confirmed project row constrains every import path for the same source.
// Do not add quantities from reports that repeat the same journal operation.
function approvedByJob(work) {
  const {validForBilling}=require('./work-flow');
  const index=new Map();
  for(const report of work||[]){
    if(report.kind!=='projects'||!report.workflow||!validForBilling(report))continue;
    assertOwner(report);
    for(const row of [...(report.work||[]),...(report.material||[])]){
      assertOwner(row);
      if(!row.jobId||!row.key||row.billable===false||row.internalOnly||row.ownership==='own')continue;
      const id=text(row.jobId);
      if(!index.has(id))index.set(id,{rows:new Map(),bundles:new Set()});
      const {rows,bundles}=index.get(id);
      const old=rows.get(row.key);
      if(row.includesInstallation)bundles.add(text(row.objectId));
      if(old&&(old.qty!==row.qty||old.price!==row.price||unitKey(old.uom)!==unitKey(row.uom)||
        old.projectId!==row.projectId||!!old.includesInstallation!==!!row.includesInstallation)){
        rows.set(row.key,{conflict:true});
      }else if(!old)rows.set(row.key,row);
    }
  }
  return index;
}

function applyApproval(line,approval,job,operation){
  if(!approval)return line;
  const row=approval.rows.get(line.key);
  const review=reason=>({...line,qty:0,review:reason});
  if(row?.conflict)return review('Preveri različne potrditve iste izvedbe.');
  if(approval.bundles.has(line.objectId)&&!row?.includesInstallation&&
     (line.kind==='material'||unitKey(line.uom)==='h')){
    return review('Interna poraba in ure so že vključene v dobavo in montažo.');
  }
  if(!row)return line;
  if(row.projectId!==job.projectId||text(row.objectId)!==line.objectId||!(row.qty>0)||!row.uom||
     !Number.isFinite(row.price)||row.price<0){
    return review('Preveri projekt, objekt in potrjeno postavko izvedbe.');
  }
  // An implicit fallback to journal hours is not evidence of an hourly unit.
  // Restore a confirmed manual unit only at the very same unquantified clause.
  const inferred=operation&&!operation.uom&&operation.qty==null&&
    nameKey(operation.description)===nameKey(row.description);
  if(!inferred&&line.uom&&unitKey(line.uom)!==unitKey(row.uom)){
    return review('Merska enota dnevnika in potrjenega obračuna se ne ujema.');
  }
  const cap=inferred&&unitKey(row.uom)!=='h'?null:line.qty;
  return {...line,uom:row.uom,price:row.price,qty:Math.min(row.qty,cap??row.qty)};
}

// Keep the keys used by settlement-core.buildSettlement. In particular its
// first operation has no ":0", and materials keep their original array index.
function linesForJob(j, catalog = [], approval) {
  const jobId = text(j?.id);
  if (!jobId) return [];
  const operations = workFromJournal(j, catalog);
  const from = number(j.fromMin), to = number(j.toMin);
  const hours = number(j.hours ?? j.durationHours ??
    (from != null && to != null ? (to - from) / 60 : null));
  if (!operations.length && hours > 0) {
    operations.push({objectId:j.objectId, description:j.serviceName || 'Delo'});
  }
  const counts = new Map();
  const lines = operations.map(op => {
    const objectId = text(op.objectId);
    const index = counts.get(objectId) || 0;
    counts.set(objectId, index + 1);
    const key = 'work:' + jobId + ':' + objectId + (index ? ':' + index : '');
    // Hours belong to the whole journal. Never add a second hourly row or
    // silently allocate the same hours to several operations.
    const fallback = operations.length === 1 && op.qty == null && hours > 0 &&
      (!op.uom || unitKey(op.uom) === 'h');
    const uom = fallback ? 'h' : op.uom || null;
    const hourly = unitKey(uom) === 'h';
    const qty = fallback ? hours : number(op.qty);
    const price = hourly ? number(j.serviceRate) ?? number(op.price) ??
      number(catalog.find(item => item.defaultWorkRate)?.activePrice) : number(op.price);
    return applyApproval({key, jobId, kind:'work', description:op.description, uom, qty, price, objectId},approval,j,op);
  });

  // A contradictory free-text breakdown must be checked before transfer.
  // A zero limit is intentional here. A missing limit can be filled manually.
  const timed = lines.filter(line => unitKey(line.uom) === 'h');
  if (hours != null && timed.reduce((sum, line) => sum + line.qty, 0) > hours + 1e-8) {
    for (const line of timed) line.qty = 0;
  }

  const flat = Array.isArray(j.materials) ? j.materials : [];
  const entries = j.objectEntries?.length ? j.objectEntries : [{objectId:j.objectId, materials:flat}];
  for (const entry of entries) {
    const objectId = text(entry.objectId);
    (entry.materials || []).forEach((m, index) => {
      if (m.ownership === 'own' || m.internalOnly || m.billable === false) return;
      const description = text(m.name || m.materialName);
      const qty = number(m.qty ?? m.quantity);
      if (!description || !(qty > 0)) return;
      const key = 'material:' + jobId + ':' + objectId + ':' + index;
      const uom = text(m.uom || m.unit) || null;
      // Older object rows sometimes have the price only on the flattened copy.
      // Repeated names with different prices cannot be disambiguated by name.
      let price = number(m.price);
      if (price == null && entry.materials !== flat) {
        const matches = flat.filter(p => p.ownership !== 'own' && !p.internalOnly && p.billable !== false &&
          p.objectId === objectId && p.name === m.name &&
          p.uom === m.uom && (!m.id || !p.id || p.id === m.id));
        if (matches.length === 1) {
          assertOwner(matches[0]);
          price = number(matches[0].price);
        }
      }
      lines.push(applyApproval({key, jobId, kind:'material', description, uom, qty, price, objectId},approval,j));
    });
  }
  return lines;
}

// Old documents may have only a job reference. Never pick the first matching
// row, match on amounts, or let a renamed line override its explicit key.
function resolveLine(lines, row) {
  if (!row || !Array.isArray(lines)) return null;
  const ids = new Set([row.jobId, row.sourceJobId,
    ...(Array.isArray(row.sourceJobIds) ? row.sourceJobIds : [])].map(text).filter(Boolean));
  if (ids.size > 1) return null;
  const key = text(row.sourceLineKey);
  const legacy = /^(work|material):/.test(row.key) ? row.key : '';
  if (key && legacy && key !== legacy) return null;
  if (!key && !legacy && !ids.size) return null;
  const ref = text(row.refKind || row.kind).toLowerCase();
  const kind = ref === 'material' ? 'material' :
    ['work','service','storitve'].includes(ref) ? 'work' : '';
  const objectId = text(row.objectId || row.sourceObjectId || row.siteId);
  const uom = unitKey(row.uom);
  let candidates = lines.filter(line =>
    (!ids.size || ids.has(line.jobId)) &&
    (!(key || legacy) || line.key === (key || legacy)) &&
    (!kind || line.kind === kind) &&
    (!objectId || line.objectId === objectId) &&
    (!uom || !line.uom || unitKey(line.uom) === uom));
  if (candidates.length > 1 && !key && !legacy) {
    const label = nameKey(row.desc || row.description);
    candidates = candidates.filter(line => {
      const name = nameKey(line.description);
      return name && (label === name || label.startsWith(name + ' / '));
    });
  }
  return candidates.length === 1 ? candidates[0] : null;
}

module.exports = {linesForJob, resolveLine, approvedByJob};
