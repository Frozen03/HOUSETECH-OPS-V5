// Display only. The invoice, legal snapshot and quantity ledger keep the detailed rows.
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./finance-calc'));
  else root.HTInvoiceDisplay=factory(root.HTFinanceCalc);
})(typeof globalThis!=='undefined'?globalThis:this,function(calc){
  'use strict';
  const text=value=>typeof value==='string'?value.trim():'';
  const numeric=value=>(typeof value==='number'||text(value)!=='')&&Number.isFinite(Number(value));
  const taxWarning='Postavke imajo različne ali nepopolne davčne pogoje. Preveri DDV v razčlenjenem prikazu.';
  const sumWarning='Zneskov ni mogoče uskladiti do centa. Preveri posamezne postavke in popuste.';
  const sourceWarning='Izvor postavk obračuna ni enoličen. Preveri povezave s prvotnimi vrsticami.';
  const amounts=new Set(['net','gross','amount','base','vatAmount','taxAmount','informativeVat','reverseChargeVat',
    'netCents','grossCents','amountCents','baseCents','vatCents','taxCents','informativeVatCents']);

  // Keep the tax treatment, never a monetary amount calculated for just one line.
  function treatment(row,draft){
    const vat=row.vat;
    if(vat===null?!draft:!numeric(vat)||Number(vat)<0||Number(vat)>100)return null;
    const result={vat};
    for(const field of ['taxCategory','reverseCharge','underlyingRate','regime','rateBps','vatMode','taxCode','vatCode','taxExemptionReason']){
      if(row[field]!=null)result[field]=row[field];
    }
    if(row.tax!=null){
      const tax=row.tax;
      if(typeof tax!=='object'||Array.isArray(tax)||tax.mode==='section'||tax.mode==='review'&&!draft)return null;
      if(tax.vat!=null&&(!numeric(tax.vat)||vat==null||Number(tax.vat)!==Number(vat)))return null;
      result.tax=Object.fromEntries(Object.keys(tax).sort().filter(k=>!amounts.has(k)).map(k=>[k,tax[k]]));
    }
    if(row.tax?.mode==='reverse'||row.reverseCharge===true){
      const rate=row.tax?.underlyingRate??row.underlyingRate;
      if(vat==null||Number(vat)!==0||!numeric(rate)||Number(rate)<=0||Number(rate)>100)return null;
    }
    return result;
  }

  function matchingTotals(items,projected,saved){
    const before=calc.issuedDocumentTotals(items);
    const after=calc.issuedDocumentTotals(projected);
    for(const field of ['net','vat','gross','reverseChargeVat']){
      if(!Number.isFinite(before[field])||before[field]!==after[field])return false;
      if(saved&&Object.hasOwn(saved,field)&&(!numeric(saved[field])||Number(saved[field])!==before[field]))return false;
    }
    if(saved?.vatBreakdown!=null){
      if(!Array.isArray(saved.vatBreakdown)||saved.vatBreakdown.length!==before.vatBreakdown.length)return false;
      for(const row of before.vatBreakdown){
        const stored=saved.vatBreakdown.find(item=>item.rate===row.rate&&!!item.reverseCharge===row.reverseCharge);
        if(!stored||['net','vat','gross','informativeVat'].some(field=>stored[field]!==row[field]))return false;
      }
    }
    return JSON.stringify(before.vatBreakdown)===JSON.stringify(after.vatBreakdown);
  }

  function project(doc){
    const source=Array.isArray(doc?.items)?doc.items:[];
    const mode=doc?.billingMode||'all';
    const items=calc?calc.dedupeAdvanceLines(source):source;
    const fallback=warning=>({mode:'all',items,warning});
    if(mode==='all'||mode==='selected')return {mode,items,warning:''};
    if(mode!=='summary'&&mode!=='sections')return fallback('Neznan način prikaza. Prikazane so posamezne postavke.');
    if(!calc)return fallback(sumWarning);
    const summary=mode==='summary';
    const number=text(doc.sourceSettlementNo);
    if(summary&&!number)return fallback('Za skupni prikaz manjka številka obračuna.');
    const draft=['osnutek','draft'].includes(text(doc.status).toLowerCase());
    const groups=new Map(),seen=new Set(),projected=[];
    let common;
    try{
      for(const row of items){
        if(row.type==='section')return fallback('Preveri ročno dodane naslove sklopov. Prikazane so posamezne postavke.');
        const id=text(row.sourceSettlementRowId);
        if(row.advanceDeduction||!id&&!row.sourceSettlementId){
          projected.push(row);
          continue;
        }
        const key=text(row.sourceLineKey);
        if(!id||!key||seen.has(id)||row.sourceSettlementId&&doc.sourceSettlementId&&row.sourceSettlementId!==doc.sourceSettlementId){
          return fallback(sourceWarning);
        }
        seen.add(id);
        const section=summary?'':text(row.section);
        if(!summary&&!section)return fallback('Izvorni sklop manjka pri vsaj eni postavki. Prikazane so posamezne postavke.');
        const tax=treatment(row,draft);
        if(!tax)return fallback(taxWarning);
        const identity=JSON.stringify(tax);
        if(common!==undefined&&common!==identity)return fallback(taxWarning);
        common=identity;
        let group=groups.get(section);
        if(!group){
          const desc=summary?'Elektroinštalacijska dela po obračunu '+number:section;
          const line={desc,name:desc,description:desc,section,qty:1,uom:'kpl',discount:0,...tax,
            sourceSettlementRowIds:[],sourceLineKeys:[]};
          group={line,cents:0};
          groups.set(section,group);
          projected.push(line);
        }
        const cents=calc.lineNetCents(row);
        if(!Number.isSafeInteger(cents)||!Number.isSafeInteger(group.cents+cents))return fallback(sumWarning);
        group.cents+=cents;
        group.line.sourceSettlementRowIds.push(id);
        group.line.sourceLineKeys.push(key);
      }
      if(!groups.size)return fallback(sourceWarning);
      for(const {line,cents} of groups.values()){
        line.netCents=cents;
        line.price=line.net=cents/100;
        if(calc.lineNetCents(line)!==cents)return fallback(sumWarning);
      }
      if(!matchingTotals(items,projected,doc.totals))return fallback(sumWarning);
      return {mode,items:projected,warning:''};
    }catch{
      return fallback(sumWarning);
    }
  }

  return {project};
});
