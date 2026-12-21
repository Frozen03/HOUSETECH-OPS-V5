const { contractor } = require('./worker-policy');
const round = n => Math.round((n + Number.EPSILON) * 100) / 100;
function number(value, label, { nullable = false, negative = false } = {}) {
  if (nullable && (value === '' || value == null)) return null;
  const n = Number(String(value ?? 0).replace(',','.'));
  if (!Number.isFinite(n) || (!negative && n < 0)) throw new Error('Neveljavna vrednost: ' + label);
  return n;
}
const {journalDay:day,validDate:dateValid}=require('./journal-date');
function entries(j) {
  return Array.isArray(j.objectEntries) && j.objectEntries.length ? j.objectEntries : [{objectId:j.objectId||'',activity:j.activity||'',materials:j.materials||[]}];
}
function settlementOptions(jobs, projects, users) {
  const map = new Map(projects.map(p=>[p.id,{id:p.id,name:p.name,objects:[...(p.objects||[])]}]));
  const people = new Map(Object.entries(users).map(([email,u])=>[email,{email,name:u.name||email,contractor:contractor(u)}]));
  for (const j of jobs) {
    if (!map.has(j.projectId)) map.set(j.projectId,{id:j.projectId,name:j.projectName||'Pretekli projekt '+j.projectId,objects:[]});
    const p=map.get(j.projectId);
    for(const e of entries(j)) if(!p.objects.some(o=>o.id===(e.objectId||''))) p.objects.push({id:e.objectId||'',name:e.objectName||(e.objectId?'Objekt '+e.objectId:'Brez objekta')});
    if(!people.has(j.email)) people.set(j.email,{email:j.email,name:j.employee||j.email,contractor:false});
  }
  return { projects:[...map.values()], people:[...people.values()] };
}
function buildSettlement(input, {jobs,projects,users,settings,catalog=[],leaves=[],confirmedRules=[]}, pricing=null) {
  const knowledge=pricing?.catalog||require('./knowledge-context').create({catalog,confirmedRules});
  const payroll=require('./payroll-settings'),effective=payroll.present(settings.payroll,users);
  const memberFor=email=>effective.members[email]||payroll.presentMember({},effective.defaults,users[email]);
  const kind = input.kind;
  if (!['projects','people'].includes(kind)) throw new Error('Izberi obračun projektov ali ljudi.');
  if (!dateValid(input.from) || !dateValid(input.to) || input.from > input.to) throw new Error('Izberi veljavno obdobje od-do.');
  const projectId=String(input.projectId||''), email=String(input.email||'');
  if(input.objectIds != null && (!projectId || !Array.isArray(input.objectIds) || !input.objectIds.length)) throw new Error('Izberi vsaj en objekt ali vse objekte.');
  if(kind==='people' && (projectId || input.objectIds!=null)) throw new Error('Obračun ljudi vključuje vse projekte izbranega obdobja.');
  const objects=input.objectIds == null?null:new Set(input.objectIds.map(String));
  const scopeMode=kind==='projects'&&input.scopeMode==='sites'?'sites':kind;if(scopeMode==='sites'&&(!projectId||!objects?.size))throw new Error('Izberi projekt in vsaj en objekt.');
  const options=settlementOptions(jobs,projects,users), work=[], material=[], adjustments=[], issues=[];
  const selectedJobs=jobs.filter(j=>day(j)>=input.from&&day(j)<=input.to&&(!projectId||j.projectId===projectId)&&(!email||j.email===email));
  const personJobs=new Map();
  for(const j of selectedJobs){
    const all=entries(j), selected=all.filter(e=>!objects||objects.has(String(e.objectId||'')));
    if(!selected.length) continue;
    const p=options.projects.find(p=>p.id===j.projectId), person=options.people.find(p=>p.email===j.email);
    const common={jobId:j.id,date:day(j),projectId:j.projectId,project:p?.name||j.projectId,email:j.email,person:person?.name||j.employee||j.email,timeFrom:j.timeFrom||'',timeTo:j.timeTo||''};
    const member=memberFor(j.email);
    if(kind==='people'&&member.active===false)continue;
    if(kind==='projects'){
      const sourceEntries=pricing?all:selected;
      let operations=Array.isArray(input.workOverrides)?input.workOverrides.filter(o=>o.jobId===j.id&&sourceEntries.some(e=>(e.objectId||'')===String(o.objectId||''))).map(o=>({
        ...o,objectId:String(o.objectId||''),description:String(o.description||''),source:'predlog AI; preveri izvorni dnevnik'
      })):require('./v5-core').workFromJournal({...j,objectEntries:sourceEntries},catalog,knowledge);
      if(pricing)operations=pricing.forJournal(j,operations,all,selected);
      if(Array.isArray(input.workOverrides)&&!input.workOverridesConfirmed)issues.push('Potrdi pregled razčlenjenih del in količin iz predloga AI.');
      const counts=new Map();
      for(const operation of operations){
        const index=counts.get(operation.objectId)||0;counts.set(operation.objectId,index+1);
        const key=`work:${j.id}:${operation.objectId||''}${index?':'+index:''}`;
        const price=pricing?null:number(input.workPrices?.[key]??operation.price,'cena dela',{nullable:true});
        const qty=number(input.workQuantities?.[key]??operation.qty,'količina dela',{nullable:true});
        const object=p?.objects.find(o=>o.id===operation.objectId)?.name||'Brez objekta';
        work.push({...common,key,object,description:operation.description,qty,uom:operation.uom,price,value:round((price||0)*(qty||0)),quantitySource:operation.source,
          ...(pricing?{objectId:operation.objectId||'',section:operation.section||''}:{}),
          ...(operation.learningRuleId&&!input.workOverrides?{learningRuleId:operation.learningRuleId}:{})});
        if(pricing)continue;
        if(qty==null||qty<=0)issues.push('Dopolni količino dela: '+operation.description+' / '+common.date);
        if(operation.source==='predlog iz porabe materiala'&&input.workQuantities?.[key]===undefined)issues.push('Potrdi predlagano količino iz materiala: '+operation.description);
        if(price==null) issues.push('Vnesi ceno dela: '+operation.description+' / '+common.date);
      }
    }else{
      if(!personJobs.has(j.email))personJobs.set(j.email,[]);
      personJobs.get(j.email).push(j);
      const hourly=member.type!=='monthly';
      const rate=number(member.hourlyRate,'urna postavka');
      if(hourly && rate===0) issues.push('Preveri urno postavko za '+common.person+' v Plačah.');
      work.push({...common,key:`hours:${j.id}`,object:selected.map(e=>p?.objects.find(o=>o.id===(e.objectId||''))?.name||e.objectName||'Brez objekta').join(', '),
        description:selected.map(e=>e.activity).join('\n\n'),qty:number(j.hours,'ure'),uom:'h',price:hourly?rate:null,value:hourly?round(number(j.hours,'ure')*rate):0,monthly:!hourly});
    }
    for(const e of selected) (e.materials||[]).forEach((m,i)=>{
      if(!String(m.name||'').trim() || Number(m.qty)<=0)return;
      const own=m.ownership==='own',key=`material:${j.id}:${e.objectId||''}:${i}`;
      if(pricing){
        if(own||m.internalOnly||m.billable===false)return;
        knowledge.check(m);
        material.push({...common,key,objectId:e.objectId||'',object:p?.objects.find(o=>o.id===(e.objectId||''))?.name||e.objectName||'Brez objekta',
          description:m.name,qty:number(m.qty,'količina materiala'),uom:m.uom||'kos',section:m.section||'',
          ownership:'company',ownerEmail:'',ownerName:'HOUSETECH',value:0});
        pricing.materials.set(key,m);
        return;
      }
      const override=input.materialPrices?.[key];
      const parentPrice=(j.materials||[]).find(p=>p.objectId===(e.objectId||'')&&p.name===m.name&&p.uom===m.uom)?.price;
      const price=number(override===undefined?(m.price??parentPrice):override,'cena materiala',{nullable:true});
      // Keep actual costs and historical journal values authoritative.
      const candidate=price==null&&!own&&kind==='projects'?knowledge.journalMaterial(m):null;
      const ownerEmail=own?(m.ownerEmail||j.email):'';
      const ownerName=own?(users[ownerEmail]?.name||options.people.find(p=>p.email===ownerEmail)?.name||ownerEmail):'HOUSETECH';
      material.push({...common,key,object:p?.objects.find(o=>o.id===(e.objectId||''))?.name||e.objectName||'Brez objekta',
        ...(candidate?.suggestedPrice!=null?{suggestedPrice:candidate.suggestedPrice,suggestedCatalogId:candidate.suggestedCatalogId}:{}),
        description:m.name,qty:number(m.qty,'količina materiala'),uom:m.uom||'kos',price,value:round(number(m.qty,'količina materiala')*(price||0)),ownership:own?'own':'company',ownerEmail,ownerName});
      if(price==null && (kind==='projects'||own))issues.push('Vnesi ceno materiala: '+m.name+' / '+common.person);
    });
  }
  if(kind==='people')for(const [mail,member] of Object.entries(effective.members)){
    if((!email||email===mail)&&member.active!==false&&!personJobs.has(mail)&&member.type==='monthly')personJobs.set(mail,[]);
  }
  if(kind==='people')for(const [mail,list] of personJobs){
    const member=memberFor(mail),name=users[mail]?.name||list[0]?.employee||mail;
    const fullMonth=input.from.endsWith('-01')&&input.to===new Date(Date.UTC(Number(input.from.slice(0,4)),Number(input.from.slice(5,7)),0)).toISOString().slice(0,10);
    const add=(description,value,category='extra')=>adjustments.push({email:mail,person:name,description,value:round(value),category});
    if(member.type==='monthly'){
      if(!fullMonth)throw new Error('Fiksno mesečno plačilo za '+name+' zahteva celoten koledarski mesec.');
      add('Fiksno mesečno plačilo',number(member.monthlySalary,'mesečno plačilo'),'base');
    }
    const b=require('./payroll-benefits').benefits(member,list,{leaves,email:mail});
    if(b.meal)add(`Malica: ${b.mealDays} dni × ${b.mealRate} EUR`,b.meal,'meal');
    if(b.transport)add(`Prevoz: ${b.workDays} dni × ${b.distanceKm} km × 2 × ${b.kmRate} EUR/km = ${b.totalKm} km`,b.transport,'transport');
  }
  const descriptions=input.workDescriptions||{};
  for(const row of work)if(Object.hasOwn(descriptions,row.key)){
    const value=descriptions[row.key];if(typeof value!=='string'||!value.trim()||value.length>4000)throw new Error('Preveri opis dela.');
    row.description=value.trim();
  }
  if(kind==='people'&&input.monthlyAdjustments!=null){
    if(!Array.isArray(input.monthlyAdjustments)||input.monthlyAdjustments.length>200)throw new Error('Neveljavni dodatki.');
    for(const a of input.monthlyAdjustments){
      if(!a||!personJobs.has(a.email)||!['addition','deduction'].includes(a.kind)||typeof a.description!=='string'||!a.description.trim()||a.description.length>300||a.amount==='')throw new Error('Dopolni mesečni dodatek ali odbitek.');
      const value=number(a.amount,'mesečni dodatek');
      adjustments.push({email:a.email,person:users[a.email]?.name||a.email,description:a.description.trim(),value:round(a.kind==='deduction'?-value:value),category:a.kind});
    }
  }
  const sum=rows=>round(rows.reduce((s,r)=>s+r.value,0));
  const companyMaterial=sum(material.filter(m=>m.ownership==='company')), ownMaterial=sum(material.filter(m=>m.ownership==='own'));
  const labour=round(sum(work)+sum(adjustments.filter(a=>a.category==='base'))), extras=sum(adjustments.filter(a=>a.category!=='base'));
  const totals={labour,companyMaterial,ownMaterial,adjustments:extras,total:round(labour+extras+ownMaterial+(kind==='projects'?companyMaterial:0)),hours:kind==='people'?round(work.reduce((s,r)=>s+r.qty,0)):null};
  const byPerson=[...personJobs.keys()].map(mail=>({email:mail,name:users[mail]?.name||personJobs.get(mail)[0]?.employee||mail,benefits:require('./payroll-benefits').benefits(memberFor(mail),personJobs.get(mail),{leaves,email:mail}),
    hours:round(work.filter(w=>w.email===mail).reduce((s,w)=>s+w.qty,0)),labour:round(sum(work.filter(w=>w.email===mail))+sum(adjustments.filter(a=>a.email===mail&&a.category==='base'))),
    ownMaterial:sum(material.filter(m=>m.ownership==='own'&&m.ownerEmail===mail)),adjustments:sum(adjustments.filter(a=>a.email===mail&&a.category!=='base'))})).map(p=>({...p,total:round(p.labour+p.ownMaterial+p.adjustments)}));
  const project=options.projects.find(p=>p.id===projectId),singleObject=objects?.size===1?project?.objects.find(o=>objects.has(o.id)):null;
  const presentation={showObject:kind==='people'||(!singleObject&&(project?(project.objects||[]).filter(o=>o.id).length>1:new Set([...work,...material].map(r=>r.projectId+'|'+r.object)).size>1)),showPeople:kind==='people',scopeLabel:project?[project.name,singleObject?.name].filter(Boolean).join(' / '):'Vsi projekti'};
  return {kind,scopeMode,from:input.from,to:input.to,filters:{projectId,email,objectIds:objects?[...objects]:null},presentation,pdfOptions:require('../web/settlement-layout').pdfOptions(input.pdfOptions),
    company:{name:settings.companyName||'HOUSETECH',address:settings.address||'',post:settings.post||'',vat:settings.companyVat||'',email:settings.email||''},
    title:scopeMode==='sites'?'Obračun objektov':kind==='projects'?'Obračun projektov':'Obračun ljudi',work,material,adjustments,byPerson,totals,
    issues:[...new Set(issues)],notes:kind==='projects'?'Delo je vrednoteno po posamezni postavki. Zneski so brez DDV.':'Interni obračun dela in lastnega materiala. Material HOUSETECH ni del izplačila.'};
}
function reviewSettlement(input, context) {
  const pricing=input.kind==='projects'&&input.pricingMode!=null?require('./settlement-pricing').create(input,context):null;
  const report = buildSettlement(input, context || {}, pricing);
  if(pricing)pricing.apply(report);
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  // The same server-side absences feed benefits and the legal review.
  const relevant = new Set(report.byPerson.map(row=>row.email));
  const supplied = Array.isArray(source.absences) ? source.absences : source.odsotnosti;
  const leaves = Array.isArray(context?.leaves)
    ? context.leaves.filter(row=>row && row.status==='approved' && (!row.email || relevant.has(row.email)))
    : supplied || [];
  const review = require('./legal/payroll-review').reviewPayroll({
    kind: 'settlement',
    ...Object.fromEntries(['jurisdiction','taxJurisdiction','companyId','currency','language'].filter(k=>Object.hasOwn(source,k)).map(k=>[k,source[k]])),
    from:report.from, to:report.to,
    date: report.from,
    period: typeof source.period === 'string' ? source.period : String(report.from || '').slice(0, 7),
    absences: leaves,
    benefits: report.byPerson.map(person => person.benefits).filter(Boolean),
    email: typeof source.email === 'string' ? source.email : '',
    record: {
      status: source.status,
      archived: source.archived,
      finalized: source.finalized,
      locked: source.locked,
      issued: source.issued,
      immutable: source.immutable,
      pdfArchive: source.pdfArchive
    }
  });
  report.official=false;
  report.informativeOnly=true;
  report.legalLabel=review.legalLabel;
  report.notes=review.legalLabel+' '+report.notes;
  return {report, review};
}
module.exports={buildSettlement,settlementOptions,reviewSettlement};
