'use strict';
const crypto=require('node:crypto');
const {unitKey}=require('./item-identity');
const validForBilling=report=>!report.workflow||['Potrjeno','Poslano','Sprejeto'].includes(report.status);
function fail(message,status=409){throw Object.assign(Error(message),{status});}
function describe(report,input,{projects,customers,users}){
 const project=projects.find(p=>p.id===report.filters.projectId);
 const selected=report.filters.objectIds||[];
 const site=project?.objects?.find(o=>o.id===selected[0]);
 const person=users[report.filters.email];
 if(report.kind==='projects'){
  if(report.scopeMode==='sites'&&(selected.length!==1||!site))fail('Za obračun objekta izberi en objekt izbranega projekta.',400);
  if(report.scopeMode!=='sites'&&selected.length)fail('Za del projekta izberi obračun objekta.',400);
  if(report.filters.projectId&&!project)fail('Izberi obstoječi projekt.',400);
  const title=site?'Obračun objekta':'Obračun projekta';
  report.title=[title,project?.name||'Vsi projekti',site?.name].filter(Boolean).join(' · ');
  const customer=customers.find(c=>c.id===project?.customerId);
  const matches=customers.filter(c=>c.projectIds?.includes(project?.id));
  const buyer=customer||(matches.length===1?matches[0]:null);
  if(buyer)report.customerId=buyer.id;
  report.recipient=buyer?.name||project?.customerName||project?.name||'Vodstvo';
  if(!input.pziId&&input.pricingMode==='all'&&report.work.some(w=>unitKey(w.uom)==='h')&&report.work.some(w=>w.uom&&unitKey(w.uom)!=='h'))
   report.issues.push('Brez PZI pripravi ločena obračuna za postavke po enoti in delo po urah.');
 }else{
  report.title='Obračun osebe · '+(person?.name||report.filters.email||'Vse osebe');
  report.recipient=person?.name||'Računovodstvo';
 }
 if(typeof input.recipient==='string'&&input.recipient.trim())report.recipient=input.recipient.trim().slice(0,200);
 report.workflow=true;
 return report;
}
function stamp(req){
 const raw=String(req.headers?.['idempotency-key']||req.body.requestId||'').trim();
 if(!raw)return null;
 const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
 return {key:hash([req.user.email,raw]),shape:hash(req.body)};
}
function repeat(records,ticket){
 const prior=ticket&&records.find(r=>r.request?.key===ticket.key);
 if(prior&&prior.request.shape!==ticket.shape)fail('Ista zahteva je že shranjena z drugačnimi podatki.');
 return prior;
}
function hasInvoice(record,docs){
 return docs.some(d=>d.sourceSettlementId===record.id&&d.type==='invoice'&&!/^(storn|preklic)/i.test(d.status||''));
}
function create(records,report,previousId,actor,number,ticket){
 const prior=previousId&&records.find(r=>r.id===previousId);
 if(previousId){
  if(!prior?.workflow||prior.status==='Nadomeščeno'||records.some(r=>r.previousId===previousId))fail('Odpri zadnjo različico obračuna.');
  const scope=r=>JSON.stringify([r.kind,r.scopeMode,r.filters?.projectId,r.filters?.objectIds,r.filters?.email,r.pricingMode]);
  if(scope(prior)!==scope(report))fail('Za drugo vrsto, projekt, objekt, osebo ali način obračuna pripravi samostojen obračun.');
 }
 const id=crypto.randomUUID(),ts=Date.now();
 return {...report,id,number:prior?.number||number,version:(prior?.version||0)+1,rootId:prior?.rootId||id,previousId:prior?.id||'',
  workflow:true,status:'Osnutek',createdBy:actor,createdAt:ts,updatedAt:ts,request:ticket,
  sourceJobIds:[...new Set([...report.work,...report.material].map(r=>r.jobId).filter(Boolean))],
  events:[{action:'create',at:ts,by:actor}]};
}
const transitions={
 confirm:['Osnutek','Potrjeno'],sent:['Potrjeno','Poslano'],accept:['Poslano','Sprejeto'],reject:['Poslano','Zavrnjeno']
};
function change(records,record,body,actor,docs){
 const {version,action}=body;
 if(!record.workflow||record.version!==version)fail('Preveri številko različice in ponovno odpri obračun.');
 if(!Object.hasOwn(transitions,action)||record.status!==transitions[action][0])fail('Ta korak za trenutno stanje obračuna ni dovoljen.');
 if(record.kind==='people'&&action!=='confirm')fail('Obračun osebe je interni dokument.');
 if(records.some(r=>r.rootId===record.rootId&&r.version>record.version&&r.status!=='Osnutek'))fail('Odpri veljavno različico obračuna.');
 if(action==='confirm'&&record.issues?.length)fail('Najprej razreši odprte postavke.');
 if(action==='reject'&&hasInvoice(record,docs))fail('Preveri že pripravljen račun pred zavrnitvijo obračuna.');
 const ts=Date.now(),event={action,at:ts,by:actor,note:String(body.note||'').trim().slice(0,1200)};
 const update=(r,status,e)=>({...r,status,events:[...r.events,e],updatedAt:ts});
 const next=update(record,transitions[action][1],event);
 const rows=records.map(r=>{
  if(record.id===r.id)return next;
  if(action==='confirm'&&r.rootId===record.rootId&&r.version<record.version&&r.status!=='Nadomeščeno'){
   if(hasInvoice(r,docs))fail('Ta različica je povezana z računom. Najprej preveri račun in preostanek.');
   return {...update(r,'Nadomeščeno',{action:'supersede',nextVersion:version,at:ts,by:actor}),supersededBy:record.id};
  }
  return r;
 });
 return {rows,next};
}
function publicRecord(record,director){
 const {request,events,...rest}=record;
 if(!director||!events)return rest;
 const reply=events.findLast(e=>e.action==='accept'||e.action==='reject');
 return {...rest,events,...(reply?{responseNote:reply.note}:{})};
}
module.exports={describe,stamp,repeat,create,change,validForBilling,publicRecord};
