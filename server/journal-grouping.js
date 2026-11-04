const {journalDay}=require('./journal-date');
const {journalFields}=require('./journal-core');
const entries=j=>Array.isArray(j.objectEntries)?j.objectEntries:[{objectId:j.objectId||'',objectName:j.objectName,activity:j.activity||'',materials:j.materials||[]}];
const clock=value=>/^([01]\d|2[0-3]):[0-5]\d$/.test(value||'');
function sameInterval(a,b){
  return !!a.email&&a.email.toLowerCase()===String(b.email||'').toLowerCase()&&a.projectId===b.projectId&&
    !!journalDay(a)&&journalDay(a)===journalDay(b)&&clock(a.timeFrom)&&clock(a.timeTo)&&
    a.timeFrom===b.timeFrom&&a.timeTo===b.timeTo;
}
function stable(value){
  if(Array.isArray(value))return value.map(stable);
  return value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(k=>[k,stable(value[k])])):value;
}
function content(j){
  return JSON.stringify(stable({entries:entries(j).map(e=>({objectId:e.objectId||'',activity:e.activity,materials:e.materials||[]})).sort((a,b)=>a.objectId.localeCompare(b.objectId)),photos:j.photos||[]}));
}
function planAppend(incoming,jobs,projects,protectedIds=new Set()){
  const matches=jobs.filter(j=>sameInterval(incoming,j));
  if(!matches.length)return {action:'create',job:incoming};
  if(matches.length!==1)return {action:'conflict',error:'Za isti termin obstaja več dnevnikov. Pred dodajanjem jih preveri.',ids:matches.map(j=>j.id)};
  const existing=matches[0];
  if(Number(existing.hours)!==Number(incoming.hours))return {action:'conflict',error:'Za isti termin je že shranjen dnevnik z drugačnim številom ur. Uredi obstoječi dnevnik.',ids:[existing.id]};
  const previous=entries(existing),next=entries(incoming);
  const entryContent=e=>JSON.stringify(stable({objectId:e.objectId||'',activity:e.activity,materials:e.materials||[]}));
  const repeated=next.every(e=>previous.some(p=>entryContent(p)===entryContent(e)))&&
    (incoming.photos||[]).every(photo=>(existing.photos||[]).some(p=>JSON.stringify(stable(p))===JSON.stringify(stable(photo))));
  if(content(existing)===content(incoming)||repeated)return {action:'unchanged',job:existing};
  if(existing.financeDocId||protectedIds.has(existing.id))return {action:'conflict',error:'Dnevnik za ta termin je že povezan z obračunom. Preveri obstoječi dnevnik.',ids:[existing.id]};
  if(existing.serviceCatalogId!==incoming.serviceCatalogId||existing.serviceRate!==incoming.serviceRate||existing.serviceVat!==incoming.serviceVat)
    return {action:'conflict',error:'Dnevnik za isti termin ima drugačno ceno dela. Uredi obstoječi dnevnik.',ids:[existing.id]};
  if(next.some(e=>previous.some(p=>(p.objectId||'')===(e.objectId||''))))return {action:'conflict',error:'Za isti objekt in termin že obstaja dnevnik. Delo ali material dopolni z gumbom Uredi.',ids:[existing.id]};
  const fields=journalFields({projectId:existing.projectId,objectEntries:[...previous,...next]},projects,{allowHistoricalProject:true});
  const photos=[...new Map([...(existing.photos||[]),...(incoming.photos||[])].map(p=>[p.url||JSON.stringify(p),p])).values()];
  return {action:'append',previous:existing,job:{...existing,...fields,photos,updatedAt:Date.now(),
    materialDuplicateReviews:[...(existing.materialDuplicateReviews||[]),...(incoming.materialDuplicateReviews||[])],
    journalAppendHistory:[...(existing.journalAppendHistory||[]),{at:Date.now(),by:incoming.email,objectIds:next.map(e=>e.objectId||'')}]}};
}
module.exports={entries,sameInterval,planAppend};
