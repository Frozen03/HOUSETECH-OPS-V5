const crypto=require('crypto');
const norm=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/č/g,'c').replace(/š/g,'s').replace(/ž/g,'z').replace(/[^a-z0-9]+/g,' ').trim();
const unit=s=>({kom:'kos',pcs:'kos',KOS:'kos',ura:'h',ure:'h',m2:'m²',m3:'m³'}[s]||String(s||'kos').toLowerCase());
const amount=v=>v==null||typeof v==='string'&&!v.trim()?null:typeof v==='number'?v:typeof v==='string'&&/^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(v.trim())?Number(v.replace(',','.')):NaN;
function matchCatalog(text,items,kind,uom){
 const identity=require('./item-identity'),requested={name:text,uom},matches=items.filter(i=>{
  if(kind&&i.kind!==kind&&!(kind==='STORITVE'&&['DELO','MERITVE','PROGRAMIRANJE','PREVOZ'].includes(i.kind)))return false;
  const evidence=identity.compare(requested,i);
  return evidence.exactName&&!evidence.conflicts.length&&!evidence.unverified.some(k=>k!=='kind'&&(k!=='unit'||Boolean(uom)));
 });
 return matches.length===1?{item:matches[0],score:1}:null;
}
function workFromJournal(job,catalog){
 const entries=job.objectEntries?.length?job.objectEntries:[{objectId:job.objectId||'',activity:job.activity,materials:job.materials||[]}];const rows=[];
 for(const entry of entries){
  // Split individual clauses. Unit-anchored quantities never consume fi60/5x2.5 dimensions.
  const clauses=String(entry.activity||'').split(/\n|;|,(?!\d)|\.(?=\s+[A-ZČŠŽ])/).map(x=>x.trim()).filter(Boolean);
  for(let i=0;i<clauses.length;i++){
   const text=clauses[i],explicit=text.match(/\b(\d+(?:[.,]\d+)?)\s*(kos|kom|kpl|m²|m2|m³|m3|m|h|ur|x)\b/i);
   const material=entry.materials?.filter(m=>norm(text).includes('doz')&&norm(m.name).includes('doz')||norm(text).includes('vticnic')&&norm(m.name).includes('vticnic'))||[];
   const inferred=!explicit&&material.length===1?amount(material[0].qty):null;
   const qty=explicit?amount(explicit[1]):inferred,match=matchCatalog(explicit?text.replace(explicit[0],'').trim():text,catalog,'STORITVE',explicit&&explicit[2].toLowerCase()!=='x'?explicit[2]:undefined);
   rows.push({id:crypto.randomUUID(),key:`work:${job.id}:${entry.objectId||''}:${i}`,jobId:job.id,objectId:entry.objectId||'',description:text,
    qty,uom:explicit&&explicit[2].toLowerCase()!=='x'?unit(explicit[2]):match?.item.uom||'kos',price:match?.item.activePrice??null,
    catalogId:match?.item.id||'',source:explicit?'iz opisa':inferred!=null?'predlog iz porabe materiala':'količina manjka',
    confirmed:false,needsReview:true,qtyEvidence:explicit?explicit[0]:inferred!=null?material[0].name:''});
  }
 }return rows;
}
function cleanItems(items){
 if(!Array.isArray(items)||items.length>2000)throw new Error('Neveljaven seznam postavk.');
 return items.map(i=>{const qty=amount(i.qty),price=amount(i.price);if(qty!=null&&(!Number.isFinite(qty)||qty<0)||price!=null&&(!Number.isFinite(price)||price<0))throw new Error('Neveljavna količina ali cena.');
  return {id:crypto.randomUUID(),description:String(i.description||i.name||'').slice(0,10000),detail:String(i.detail||'').slice(0,20000),qty,price,uom:unit(i.uom),kind:['MATERIAL','STORITVE'].includes(i.kind)?i.kind:'MATERIAL',objectId:String(i.objectId||''),catalogId:String(i.catalogId||''),taxCategory:['goods','service','construction','housing-installation'].includes(i.taxCategory)?i.taxCategory:(i.kind==='STORITVE'?'service':'goods'),confirmed:false,source:String(i.source||'predlog')};});
}
function parsedLines(text,catalog=[]){
 return cleanItems(String(text).split(/\r?\n/).map(l=>l.trim()).filter(Boolean).map(line=>{
  const a=line.match(/^\s*(\d+(?:[.,]\d+)?)\s*(kos|kom|kpl|m²|m2|m³|m3|m|h)\s+(.+)$/i),b=line.match(/^(.+?)\s+(\d+(?:[.,]\d+)?)\s*(kos|kom|kpl|m²|m2|m³|m3|m|h)\b/i);
  const description=a?a[3]:b?b[1]:line,kind=/monta|vezav|vrtan|program|merit|izvedb|priklop/i.test(description)?'STORITVE':'MATERIAL',match=matchCatalog(description,catalog,kind,a?a[2]:b?b[3]:undefined);
  return {description,qty:a?a[1]:b?b[2]:null,uom:a?a[2]:b?b[3]:match?.item.uom||'kos',price:match?.item.activePrice??null,catalogId:match?.item.id,kind,source:'uvoženo besedilo'};
 }));
}
function composeQuote(rows,{includeLabour,recipes=[],catalog=[]}){
 if(typeof includeLabour!=='boolean')throw new Error('Izberi, ali ponudba vključuje izvedbo.');
 const result=rows.filter(r=>includeLabour||r.kind!=='STORITVE').map(r=>({...r})),questions=[],requirements=new Map();
 for(const row of rows){
  const recipe=recipes.find(r=>r.confirmed===true&&r.catalogId===row.catalogId);if(!recipe)continue;
  for(const part of recipe.parts||[]){const item=catalog.find(c=>c.id===part.catalogId);if(!item||!includeLabour&&item.kind!=='MATERIAL')continue;
   const current=row.qty==null?null:row.qty*Number(part.perUnit),previous=requirements.get(item.id)||0;
   const required=current==null||requirements.has(item.id)&&requirements.get(item.id)==null?null:previous+current;requirements.set(item.id,required);
   const existing=result.filter(r=>r.catalogId===item.id);
   const known=existing.reduce((sum,r)=>sum+(Number(r.qty)||0),0);
   const missing=required==null?null:Math.max(0,required-known);
   if(missing===0)continue;
   if(existing.length&&missing==null){questions.push('Preveri količino spremljevalnega materiala: '+item.name);continue;}
   result.push({id:crypto.randomUUID(),description:item.name,kind:item.kind==='MATERIAL'?'MATERIAL':'STORITVE',qty:missing,uom:item.uom,price:item.activePrice,catalogId:item.id,confirmed:false,source:'potrjena sestava: '+row.description});}
 }
 if(!recipes.length)questions.push('Sestave potrebnega materiala še niso potrjene. Preglej povezovalni, pritrdilni in drobni material.');
 if(result.some(r=>r.qty==null))questions.push('Dopolni manjkajoče količine.');if(result.some(r=>r.price==null))questions.push('Dopolni manjkajoče cene.');
 return {items:result,questions,includeLabour};
}
function taxForLine(item,profile){
 const company=require('./legal/company').current;
 if(company&&(company.taxJurisdiction!=='SI'||company.currency!=='EUR'))return {vat:null,mode:'review',reason:'Podjetje nima potrjenega davčnega paketa.'};
 const supply=profile?.supplyType;
 // A selected overall supply classifies unclassified lines; individually classified
 // lines remain authoritative for genuinely mixed supplies.
 if(!['goods','service','construction','housing-installation'].includes(item.taxCategory)&&['goods','service','construction'].includes(supply)){
  item={...item,taxCategory:supply==='construction'&&profile.housingReducedConfirmed?'housing-installation':supply};
 }
 const {issuerStatus,recipientStatus,country='SI',construction76a=false,housingReducedConfirmed=false}=profile||{};
 if(country!=='SI')return {vat:null,mode:'review',reason:'Čezmejna dobava potrebuje pregled kraja obdavčitve in vrste dobave.'};
 if(issuerStatus==='exempt94-confirmed')return {vat:0,mode:'exempt',reason:'Oprostitev po 94. členu ZDDV-1; potrjen status izdajatelja.'};
 if(issuerStatus!=='regular-si')return {vat:null,mode:'review',reason:'Potrdi DDV status izdajatelja.'};
 if(item.taxCategory==='housing-installation'&&!housingReducedConfirmed)return {vat:null,mode:'review',reason:'Potrdi pogoje za stanovanjsko izvedbo ali izberi običajno dobavo.'};
 if(['construction','housing-installation'].includes(item.taxCategory)&&(!recipientStatus||recipientStatus==='unverified'))return {vat:null,mode:'review',reason:'Preveri DDV status prejemnika gradbene/inštalacijske dobave.'};
 if(['construction','housing-installation'].includes(item.taxCategory)&&recipientStatus==='regular-si'&&!construction76a)return {vat:null,mode:'review',reason:'Pri gradbeni dobavi rednemu SI zavezancu preveri pogoje 76.a člena.'};
 if(['construction','housing-installation'].includes(item.taxCategory)&&construction76a){
  if(recipientStatus==='regular-si')return {vat:0,underlyingRate:housingReducedConfirmed?9.5:22,mode:'reverse',reason:'Obrnjena davčna obveznost po 76.a členu ZDDV-1; oba udeleženca redno identificirana v Sloveniji.'};
  if(!recipientStatus)return {vat:null,mode:'review',reason:'Za 76.a člen manjka preverjen status prejemnika; sama SI številka ni dovolj.'};
 }
 if(item.taxCategory==='housing-installation')return housingReducedConfirmed?{vat:9.5,mode:'reduced',reason:'Potrjeni pogoji za nižjo stopnjo pri stanovanjski izvedbi.'}:{vat:null,mode:'review',reason:'Potrdi pogoje za stanovanjsko izvedbo ali izberi običajno dobavo.'};
 if(!['goods','service','construction'].includes(item.taxCategory))return {vat:null,mode:'review',reason:'Izberi vrsto dobave za postavko.'};
 return {vat:22,mode:'standard',reason:'DDV obračunan po splošni stopnji v skladu z 41. členom ZDDV-1.'};
}
function evaluateTax(items,profile){return items.map(i=>{
 if(i.type==='section')return {...i,tax:{vat:0,mode:'section'}};
 const supply=profile?.supplyType;
 const category=['goods','service','construction','housing-installation'].includes(i.taxCategory)?i.taxCategory:
  ['goods','service','construction'].includes(supply)?(supply==='construction'&&profile.housingReducedConfirmed?'housing-installation':supply):i.taxCategory;
 const row={...i,taxCategory:category};return {...row,tax:taxForLine(row,profile)};
});}
// Only explicitly selected advanceDocIds are applied; no automatic selection.
function applyAdvances(doc,documents){
 const raw=(Array.isArray(doc.advanceDocIds)?doc.advanceDocIds:[]).map(id=>String(id||'')).filter(Boolean);
 if(raw.length!==new Set(raw).size)throw new Error('Isti avans je na računu naveden dvakrat.');
 const items=(doc.items||[]).filter(i=>!i.advanceDeduction),ids=raw;
 if(ids.length&&doc.type!=='invoice')throw new Error('Avanse je mogoče odšteti samo na končnem računu.');
 const available=new Map();for(const row of items){if(row.type==='section')continue;const rate=Number(row.vat)+':'+Number(row.tax?.underlyingRate??row.vat),net=(require('../web/finance-calc').lineNetCents(row)??NaN)/100;available.set(rate,(available.get(rate)||0)+net);}
 for(const id of ids){
  const advance=(documents||[]).find(d=>String(d.id)===id);
  if(!advance||advance.type!=='advance'||!['plačano','paid','poravnano'].includes(String(advance.status||'').toLowerCase())||advance.customer?.id!==doc.customer?.id||advance.projectId!==doc.projectId)throw new Error('Izbrani avans ni plačan ali ne pripada isti stranki in projektu.');
  if((documents||[]).some(d=>d.id!==doc.id&&d.type==='invoice'&&!/^storn/i.test(d.status||'')&&(d.advanceDocIds||[]).map(String).includes(id)))throw new Error('Avans je že vključen v drug račun ali osnutek.');
  const groups=new Map();for(const row of advance.items||[]){if(row.type==='section'||row.advanceDeduction)continue;const rate=Number(row.vat)+':'+Number(row.tax?.underlyingRate??row.vat),net=(require('../web/finance-calc').lineNetCents(row)??NaN)/100;if(!Number.isFinite(net)||net<0)throw new Error('Avans ima neveljavne postavke.');groups.set(rate,(groups.get(rate)||0)+net);}
  for(const [rate,value]of groups){const [vat,underlyingRate]=rate.split(':').map(Number);const net=Math.round(value*100)/100;if(net>(available.get(rate)||0)+0.005)throw new Error('Avans presega osnovo računa pri isti stopnji DDV; potreben je pregled delne porabe avansa.');available.set(rate,(available.get(rate)||0)-net);
   items.push({id:crypto.randomUUID(),desc:'Odšteti plačani avans '+(advance.no||advance.id),description:'Odšteti plačani avans '+(advance.no||advance.id),qty:1,uom:'kpl',price:-net,discount:0,vat,advanceDeduction:true,sourceAdvanceDocId:id,sourceAdvanceDocNo:advance.no||'',sourceAdvancePaidDate:advance.paidDate||'',sourceOfferId:advance.sourceOfferId||'',sourceOfferNo:advance.sourceOfferNo||'',taxCategory:'advance',reverseCharge:vat===0&&underlyingRate>0,tax:{vat,underlyingRate,mode:vat===0&&underlyingRate>0?'reverse':'advance',reason:'Odšteti že plačani avans '+(advance.no||advance.id)+(advance.paidDate?' ('+advance.paidDate+')':'')}});
  }
 }return {...doc,items,advanceDocIds:ids};
}
function taxClause(items){
 const reasons=[...new Set(items.map(i=>i.tax?.reason).filter(Boolean))],reverse=new Map();
 for(const i of items){const rate=Number(i.tax?.underlyingRate);if(Number(i.vat)===0&&rate>0){const net=(require('../web/finance-calc').lineNetCents(i)??NaN)/100;reverse.set(rate,(reverse.get(rate)||0)+net);}}
 for(const [rate,base]of reverse)reasons.push(`Osnova DDV pri prejemniku (${rate} %): ${base.toFixed(2)} EUR. DDV pri prejemniku: ${(Math.round(base*rate)/100).toFixed(2)} EUR.`);
 return reasons.join('\n');
}
function distance(a,b){if(!a||!b||![a.lat,a.lng,b.lat,b.lng].every(Number.isFinite))return null;const rad=n=>n*Math.PI/180,dlat=rad(b.lat-a.lat),dlon=rad(b.lng-a.lng),x=Math.sin(dlat/2)**2+Math.cos(rad(a.lat))*Math.cos(rad(b.lat))*Math.sin(dlon/2)**2;return 6371*2*Math.atan2(Math.sqrt(x),Math.sqrt(1-x));}
function planTeams(input){return require('./team-planner').planTeams(input,{distance});}
module.exports={norm,unit,amount,matchCatalog,workFromJournal,cleanItems,parsedLines,composeQuote,taxForLine,evaluateTax,applyAdvances,taxClause,planTeams,distance};
