(function(root){
 const CHECKED=['invoice','proforma','advance','credit','credit_note'];
 function paymentReferenceIssue(value){
  if(typeof value!=='string'||value.length===0||value.length>27) return 'invalid-payment-reference';
  if(/[\u0000-\u001F\u007F\u0080-\u009F]/.test(value)) return 'invalid-payment-reference';
  if(/[<>"'`;\\{}$]/.test(value)) return 'invalid-payment-reference';
  if(/\s/.test(value)){
    const parts=value.split(' ');
    if(parts.length!==2||!/^SI\d{2}$/.test(parts[0])||parts[1].length===0) return 'invalid-payment-reference';
    return paymentReferenceIssue(parts[0]+parts[1]);
  }
  const compact=value.toUpperCase();
  if(!/^SI\d{2}/.test(compact)||compact!==value) return 'invalid-payment-reference';
  const model=compact.slice(2,4);
  const body=compact.slice(4);
  if(model==='99') return body===''?null:'invalid-payment-reference';
  if(model!=='00') return 'invalid-payment-reference';
  if(body.length<1||body.length>22) return 'invalid-payment-reference';
  if(!/^\d+(?:-\d+){0,2}$/.test(body)) return 'invalid-payment-reference';
  const groups=body.split('-');
  if(groups.length<1||groups.length>3) return 'invalid-payment-reference';
  let digits=0;
  for(let i=0;i<groups.length;i++){
    if(groups[i].length<1||groups[i].length>12) return 'invalid-payment-reference';
    if(i>0&&groups[i].length>1&&groups[i].startsWith('0')) return 'invalid-payment-reference';
    digits+=groups[i].length;
  }
  if(digits>20) return 'invalid-payment-reference';
  return null;
 }
 function displayReference(doc){
  const explicit=String(doc&&(doc.paymentReference||doc.sklic||doc.reference||doc.upnReference)||'').trim();
  if(explicit) return paymentReferenceIssue(explicit)?'':explicit;
  const status=String(doc&&doc.status||'').toLowerCase();
  if(status==='osnutek') return '';
  const number=String(doc&&(doc.no||doc.number)||'').trim();
  const match=number.match(/^([A-Z]?)(\d+)\/(\d{4})$/);
  if(!match) return '';
  const seq=Number(match[2]);
  const year=Number(match[3]);
  if(!Number.isInteger(seq)||seq<1||!Number.isInteger(year)) return '';
  const body=String(seq)+'-'+match[3];
  const type=String(doc.type||'').toLowerCase();
  if(match[1]==='A'||(match[1]===''&&type==='advance')) return 'SI00 '+body+'-2';
  if(match[1]==='') return 'SI00 '+body;
  return '';
 }
 function referenceMessage(value){
  if(!String(value||'').trim()) return '';
  return paymentReferenceIssue(String(value).trim())?'Sklic ni veljaven. Dovoljene so samo števke in vezaji v modelu SI00, ali prazen SI99.':'';
 }
 function referenceHint(input,host){
  if(!input||!host)return;
  const ref=String(input.value||'').trim(),error=referenceMessage(ref);
  input.setAttribute?.('aria-invalid',String(!!error));
  host.textContent=error||(ref==='SI99'?'Brez strukturiranega sklica.':ref?'Veljavna oblika sklica · '+ref.replace(/^SI00 */,'SI00 '):'Če sklic pustiš prazen, se za račun, predračun ali avans sestavi ob izdaji.');
 }
 function isImmutable(doc){
  if(!doc||typeof doc!=='object') return false;
  if(doc.pdfArchive&&doc.pdfArchive.status==='archived') return true;
  if(doc.archived===true) return true;
  const status=String(doc.status||'').toLowerCase();
  if(!status||status==='osnutek'||status==='draft'||status==='predlog') return false;
  const number=String(doc.no||doc.number||'').trim();
  if(!/^[A-Z]?\d+\/\d{4}$/.test(number)) return false;
  const type=String(doc.type||doc.documentKind||'').toLowerCase();
  return type==='invoice'||type==='credit'||type==='credit_note'||type==='advance';
 }
 function supplyType(profile, context){
  if(context&&context.supplyType) return context.supplyType;
  if(profile&&profile.supplyType==='goods') return 'supply_only';
  if(profile&&profile.supplyType==='construction') return 'install_with_material';
  return '';
 }
 function payload(doc, totals){
  const source=doc&&typeof doc==='object'?doc:{};
  const type=String(source.type||'');
  const kind=type==='credit'?'credit_note':type;
  const profile=source.taxProfile||{};
  const context=Object.assign({}, source.context||{});
  const country=String(profile.country||source.customer&&source.customer.country||'SI').toUpperCase();
  if(!context.customerCountry) context.customerCountry=country;
  if(!context.customerVatId&&source.customer&&source.customer.vatId) context.customerVatId=String(source.customer.vatId).replace(/\s/g,'').toUpperCase();
  if(!context.fursStatus){
    if(profile.recipientStatus==='regular-si') context.fursStatus='regular-si';
    else if(profile.recipientStatus==='atypical') context.fursStatus='P';
  }
  if(!context.propertyAddress&&source.propertyAddress) context.propertyAddress=source.propertyAddress;
  const mapped=supplyType(profile, context);
  if(mapped&&!context.supplyType) context.supplyType=mapped;
  if(!context.paymentReceivedDate&&source.paidDate) context.paymentReceivedDate=source.paidDate;
  if(kind==='credit_note'){
    if(!context.originalDocNumber) context.originalDocNumber=source.sourceDocumentNo||source.originalDocNumber||'';
    if(!context.originalRuleVersion) context.originalRuleVersion='SI-2026';
  }
  const body={
    documentKind:kind,
    type:type,
    status:source.status||'',
    no:source.no||'',
    date:source.date||'',
    dueDate:source.dueDate||'',
    paidDate:source.paidDate||'',
    jurisdiction:source.jurisdiction??country,
    taxJurisdiction:source.taxJurisdiction,
    currency:source.currency,
    language:source.language,
    payMethod:source.payMethod||'TRR',
    referenceDocId:source.referenceDocId,
    advanceAmount:source.advanceAmount,
    advanceAmountMode:source.advanceAmountMode,
    items:source.items||[],
    totals:totals||source.totals,
    pdfTotals:totals?{net:totals.net,vat:totals.vat,gross:totals.gross,informativeVat:totals.reverseChargeVat||0,reverseChargeVat:totals.reverseChargeVat||0}:undefined,
    taxProfile:profile,
    customer:source.customer||{},
    propertyAddress:source.propertyAddress||'',
    context:context,
    originalDocNumber:context.originalDocNumber||'',
    notes:source.notes,settingsSnapshot:source.settingsSnapshot
  };
  for(const key of Object.keys(body))if(body[key]===undefined)delete body[key];
  const reference=String(source.paymentReference||source.sklic||source.reference||source.upnReference||'').trim();
  if(reference) body.paymentReference=reference;
  return body;
 }
 function money(cents){
  const value=(Number(cents)||0)/100;
  return value.toLocaleString('sl-SI',{minimumFractionDigits:2,maximumFractionDigits:2})+' €';
 }
 function addLine(parent, tag, text, className){
  const node=document.createElement(tag);
  if(className) node.className=className;
  node.textContent=text;
  parent.appendChild(node);
  return node;
 }
 function renderCompliance(host, result){
  if(!host) return;
  host.replaceChildren();
  if(!result) return;
  host.classList.toggle('blocked', result.canIssue===false);
  addLine(host, 'h3', result.canIssue===false?'Dokumenta ni dovoljeno izdati.':'Predizdajni pregled je v redu.');
  const blockers=Array.isArray(result.blockers)?result.blockers:[];
  const warnings=Array.isArray(result.warnings)?result.warnings:[];
  if(blockers.length){
    addLine(host, 'p', 'Ovire', 'legal-label');
    const list=document.createElement('ul');
    blockers.forEach(item=>addLine(list, 'li', item&&item.message?item.message:'Dokument ni skladen.'));
    host.appendChild(list);
  }
  if(warnings.length){
    addLine(host, 'p', 'Opozorila', 'legal-label');
    const list=document.createElement('ul');
    warnings.forEach(item=>addLine(list, 'li', item&&item.message?item.message:''));
    host.appendChild(list);
  }
  const clauses=Array.isArray(result.legalClauses)?result.legalClauses:[];
  if(clauses.length){
    addLine(host, 'p', 'Pravno besedilo', 'legal-label');
    clauses.forEach(clause=>addLine(host, 'p', clause&&clause.clauseText?clause.clauseText:(result.legalText||''), 'legal-clause'));
  }else if(result.legalText){
    addLine(host, 'p', result.legalText, 'legal-clause');
  }
  const advice=result.advisory;
  if(advice?.uncertainty)addLine(host,'p',advice.uncertainty,'legal-label');
  for(const citation of advice?.citations||[]){
    const detail=addLine(host,'details','','legal-clause');
    addLine(detail,'summary',citation.article);
    addLine(detail,'p',citation.excerpt);
    if(/^https:\/\//.test(citation.sourceUrl)){
      const link=addLine(detail,'a','Odpri uradni vir');
      link.href=citation.sourceUrl;
      link.target='_blank';
      link.rel='noopener noreferrer';
    }
  }
  const rates=Array.isArray(result.totalsByRate)?result.totalsByRate:[];
  if(rates.length){
    addLine(host, 'p', 'Zneski po stopnjah', 'legal-label');
    const list=document.createElement('ul');
    rates.forEach(row=>{
      const percent=(Number(row.rateBps)||0)/100;
      const info=row.informativeVatCents?'; informativni DDV '+money(row.informativeVatCents):'';
      addLine(list, 'li', percent+' %: osnova '+money(row.netCents)+', DDV '+money(row.vatCents)+', z DDV '+money(row.grossCents)+info);
    });
    host.appendChild(list);
  }
 }
 function fillHousing(doc){
  const facts=document.getElementById('builderHousingFacts');
  const box=document.getElementById('builderHousing');
  if(facts) facts.hidden=!(box&&box.checked);
  const context=doc&&doc.context||{};
  const set=(id,value)=>{const el=document.getElementById(id); if(el&&value!=null&&document.activeElement!==el) el.value=value;};
  const mark=(id,value)=>{const el=document.getElementById(id); if(el) el.checked=value===true;};
  set('housingBuilding', context.buildingType||'');
  set('housingArea', context.areaM2==null?'':String(context.areaM2));
  set('housingWork', context.workType||'');
  set('housingMaterial', context.materialSharePct==null?'':String(context.materialSharePct));
  mark('housingResidence', context.permanentResidence===true);
  mark('housingInvestor', context.isInvestor===true);
  mark('housingSubcontractor', context.isSubcontractor===true);
  const reference=document.getElementById('paymentReference');
  if(reference&&document.activeElement!==reference) reference.value=doc&&(doc.paymentReference||doc.sklic||doc.reference||doc.upnReference)||'';
  referenceHint(reference,document.getElementById('refHint'));
 }
 function readHousing(){
  const value=id=>document.getElementById(id);
  const context={};
  const building=value('housingBuilding');
  if(building&&building.value) context.buildingType=building.value;
  const area=Number(value('housingArea')&&value('housingArea').value);
  if(Number.isFinite(area)&&area>0) context.areaM2=area;
  const residence=value('housingResidence');
  if(residence) context.permanentResidence=residence.checked===true;
  const investor=value('housingInvestor');
  if(investor) context.isInvestor=investor.checked===true;
  const sub=value('housingSubcontractor');
  if(sub) context.isSubcontractor=sub.checked===true;
  const work=value('housingWork');
  if(work&&work.value) context.workType=work.value;
  const share=String(value('housingMaterial')?.value??'').trim()===''?NaN:Number(value('housingMaterial').value);
  if(Number.isFinite(share)) context.materialSharePct=share;
  return context;
 }
 function lockForm(form, doc){
  if(!form) return;
  const locked=isImmutable(doc);
  form.querySelectorAll('input,select,textarea,button').forEach(el=>{
    if(el.id==='pdfPreviewClose'||el.id==='previewDocBtn'||el.id==='eInvoiceDownload') return;
    el.disabled=locked;
  });
  if(locked){
    const host=document.getElementById('legalCheck');
    if(host&&!host.childNodes.length){
      host.classList.add('blocked');
      addLine(host, 'h3', 'Izdan ali arhiviran dokument je nespremenljiv.');
      addLine(host, 'p', 'Uporabi dobropis ali drug popravek. Ta zapis se ne prepisuje.', 'legal-clause');
    }
  }
 }
 const api={referenceHint,paymentReferenceIssue,referenceMessage,displayReference,isImmutable,payload,renderCompliance,fillHousing,readHousing,lockForm,schedule:function(){}};
 root.HTFinanceLegal=api;
 if(typeof module==='object'&&module.exports) module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
