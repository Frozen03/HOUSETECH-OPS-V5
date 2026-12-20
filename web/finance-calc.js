// Browser and preview stay unrounded. Issued and create round each line net, then VAT once per rate.
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.HTFinanceCalc=factory();})(typeof globalThis!=='undefined'?globalThis:this,function(){
  function browserToNum(v){
    let x=String(v ?? "").trim().replace(/\s/g,""); if(x.includes(",")){ x=x.replace(/\./g,"").replace(",", "."); } const n = Number(x);
    return Number.isFinite(n) ? n : 0;
  }
  function previewToNum(v){ const n = Number(String(v ?? "").replace(",", ".")); return Number.isFinite(n) ? n : 0; }

  function browserLine(row){
    const base = browserToNum(row.qty) * browserToNum(row.price);
    const discounted=base-base*browserToNum(row.discount)/100;
    const net=row.advanceDeduction?discounted:Math.max(0,discounted);
    const vat = net * browserToNum(row.vat) / 100;
    return { net, vat, gross: net + vat };
  }
  function browserTotals(items){
    return items.reduce((acc,row)=>{ const r = browserLine(row); acc.net += r.net; acc.vat += r.vat; acc.gross += r.gross; return acc; }, { net:0, vat:0, gross:0 });
  }
  function previewLine(row){
    const base = previewToNum(row.qty) * previewToNum(row.price);
    const discounted=base-base*previewToNum(row.discount)/100;
    const net=row.advanceDeduction?discounted:Math.max(0,discounted);
    const vat = net * previewToNum(row.vat) / 100;
    return { base, net, vat, gross:net+vat };
  }
  // Calculate the line net in decimal arithmetic before rounding to cents.
  function decimal(value){
    const text=String(value??'').trim();
    if(text.length>64||!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d{1,2})?$/i.test(text))return null;
    const [digits,exp=0]=text.toLowerCase().split('e');
    const scale=(digits.split('.')[1]||'').length-Number(exp);
    return [BigInt(digits.replace('.',''))*10n**BigInt(Math.max(-scale,0)),10n**BigInt(Math.max(scale,0))];
  }
  function lineNetCents(item){
    const q=decimal(item?.qty),p=decimal(item?.price),d=decimal(item?.discount||0);
    if(!q||!p||!d)return null;
    const numerator=q[0]*p[0]*(100n*d[1]-d[0]),denominator=q[1]*p[1]*d[1];
    const cents=Number((numerator<0n?-1n:1n)*(((numerator<0n?-numerator:numerator)+denominator/2n)/denominator));
    return Number.isSafeInteger(cents)?cents:null;
  }
  function halfUp2(value){return Math.round(value*100)/100;}
  function rateBps(rate){
    if(rate===22) return 2200;
    if(rate===9.5) return 950;
    if(rate===5) return 500;
    if(rate===0) return 0;
    const n=Number(rate);
    if(!Number.isFinite(n)) return null;
    const bps=Math.round(n*100);
    return Number.isFinite(bps)&&bps>=0&&bps<=10000?bps:null;
  }
  // Same half-away-from-zero cent as the legal engine: round(netCents * rateBps / 10000).
  function vatCents(netCents, bps){
    if(bps==null||!Number.isFinite(netCents)) return NaN;
    const product=BigInt(Math.trunc(netCents))*BigInt(bps);
    const negative=product<0n;
    const absolute=negative?-product:product;
    return Number(negative?-((absolute+5000n)/10000n):(absolute+5000n)/10000n);
  }
  function lineRejected(net, item){
    return !Number.isFinite(net)||Number(item.qty)<=0||(Number(item.price)<0&&!item.advanceDeduction)||Number(item.discount||0)<0||Number(item.discount||0)>100;
  }
  function rateOf(item){
    const tax=item.tax||{};
    const reverse=tax.mode==='reverse'||item.reverseCharge===true;
    const rate=reverse?Number(tax.underlyingRate??item.underlyingRate??item.vat):Number(item.vat);
    return {reverse, rate};
  }
  // Pravilnik o izvajanju ZDDV-1, člen 139: DDV se zaokroži enkrat od seštevka osnov iste stopnje.
  function totalsFromNets(rows){
    const groups=new Map();
    for(const row of rows){
      const key=(row.reverse?'rc:':'vat:')+String(row.rate);
      const group=groups.get(key)||{rate:row.rate, cents:0, reverseCharge:row.reverse};
      group.cents+=Math.round(row.net*100);
      if(!Number.isSafeInteger(group.cents))throw new Error('Znesek je izven dovoljenega območja.');
      groups.set(key, group);
    }
    const vatBreakdown=[...groups.values()].map(group=>{
      const netCents=group.cents;
      const bps=rateBps(group.rate);
      const informativeCents=group.reverseCharge?vatCents(netCents, bps):0;
      const taxCents=group.reverseCharge?0:vatCents(netCents, bps);
      const net=netCents/100, vat=taxCents/100, informativeVat=informativeCents/100;
      return {rate:group.rate, net, vat, gross:(netCents+taxCents)/100, reverseCharge:!!group.reverseCharge, informativeVat};
    }).sort((a,b)=>b.rate-a.rate||Number(a.reverseCharge)-Number(b.reverseCharge));
    const net=halfUp2(vatBreakdown.reduce((sum,row)=>sum+row.net,0));
    const vat=halfUp2(vatBreakdown.reduce((sum,row)=>sum+row.vat,0));
    const reverseChargeVat=halfUp2(vatBreakdown.reduce((sum,row)=>sum+row.informativeVat,0));
    return {net, vat, gross:halfUp2(net+vat), vatBreakdown, reverseChargeVat};
  }
  function billableItems(items){return (items||[]).filter(item=>item&&item.type!=='section');}
  function issuedDocumentTotals(items){
    return totalsFromNets(billableItems(items).map(item=>{
      const net=(lineNetCents(item)??NaN)/100;
      if(lineRejected(net, item))throw new Error('Neveljavna postavka dokumenta.');
      return {...rateOf(item), net};
    }));
  }
  function documentTotals(items){
    const rows=[];
    for(const item of billableItems(items)){
      const net=(lineNetCents(item)??NaN)/100;
      if(lineRejected(net, item))continue;
      rows.push({...rateOf(item), net});
    }
    return totalsFromNets(rows);
  }
  function createDocumentTotals(rows){
    return totalsFromNets((rows||[]).map(item=>({...rateOf(item), net:(lineNetCents({...item,discount:0})??NaN)/100})));
  }
  // Allocate paid advance against the source VAT bases; never invent a tax rate.
  function advanceItems(source, amount, mode='gross', previous=[]){
    if(!['gross','net'].includes(mode)||!Number.isFinite(amount)||amount<=0||Math.abs(amount*100-Math.round(amount*100))>1e-6)throw new Error('Vnesi pozitiven znesek avansa na dva decimalna mesta.');
    const groups=new Map();
    for(const i of billableItems(source.items)){
      if(i.advanceDeduction||i.vat==null||i.vat==='')throw new Error('Predračun nima potrjenih stopenj DDV.');
      const {rate,reverse}=rateOf(i),vat=reverse?0:Number(i.vat);
      if(![0,5,9.5,22].includes(rate)||!Number.isFinite(vat)||reverse&&rate<=0)throw new Error('Neveljavna stopnja DDV podlage.');
      const tax={...(i.tax||{}),vat,mode:reverse?'reverse':i.tax?.mode||(vat===0?(source.vatMode==='exempt'?'exempt':'zero'):'standard')};
      if(reverse)tax.underlyingRate=rate;
      const key=[vat,rate,tax.mode].join(':');
      const g=groups.get(key)||{vat,rate,reverse,tax,net:0};
      g.net+=(lineNetCents(i)??NaN);
      groups.set(key,g);
    }
    const gs=[...groups.values()];
    if(!gs.length||gs.some(g=>!Number.isFinite(g.net)||g.net<=0))throw new Error('Podlaga nima veljavnih davčnih osnov.');
    for(const d of previous)for(const i of billableItems(d.items)){
      const {rate,reverse}=rateOf(i),g=gs.find(g=>g.rate===rate&&g.reverse===reverse&&g.vat===Number(i.vat)&&g.tax.mode===(i.tax?.mode||(reverse?'reverse':Number(i.vat)===0?(source.vatMode==='exempt'?'exempt':'zero'):'standard')));
      if(!g)throw new Error('Prejšnji avans ima drugačno davčno obravnavo.');
      g.net-=(lineNetCents(i)??NaN);
    }
    if(gs.some(g=>g.net<0))throw new Error('Prejšnji avansi presegajo podlago.');
    const gross=(g,n)=>n+Math.round(n*g.vat/100);
    const weight=g=>mode==='gross'?gross(g,g.net):g.net;
    const total=gs.reduce((a,g)=>a+weight(g),0),target=Math.round(amount*100);
    if(target>total||!total)throw new Error('Avans presega preostalo vrednost predračuna.');
    const allocations=gs.map(g=>Math.min(g.net,Math.floor(target*weight(g)/total/(mode==='gross'?1+g.vat/100:1))));
    const value=()=>allocations.reduce((a,n,i)=>a+(mode==='gross'?gross(gs[i],n):n),0);
    // Distribute residual cents without changing the source tax treatment.
    for(let k=0;k<gs.length*8&&value()!==target;k++){
      const delta=target-value(),sign=Math.sign(delta);
      const candidates=gs.map((g,i)=>({i,step:mode==='gross'?gross(g,allocations[i]+sign)-gross(g,allocations[i]):sign,remaining:target*weight(g)/total-(mode==='gross'?gross(g,allocations[i]):allocations[i])})).filter(c=>allocations[c.i]+sign>=0&&allocations[c.i]+sign<=gs[c.i].net&&Math.abs(c.step)<=Math.abs(delta)).sort((a,b)=>sign*(b.remaining-a.remaining));
      if(!candidates.length)break;allocations[candidates[0].i]+=sign;
    }
    if(value()!==target)throw new Error('Zneska ni mogoče natančno razdeliti pri teh stopnjah DDV. Uporabi vnos brez DDV ali preveri razdelitev.');
    const items=gs.flatMap((g,i)=>allocations[i]?[{desc:'Avans po '+(source.no||'izbrani podlagi')+' ('+g.rate+' %)',qty:1,uom:'kos',price:allocations[i]/100,discount:0,vat:g.vat,reverseCharge:g.reverse,tax:g.tax,refKind:'manual',taxCategory:'advance',sourceAdvanceRate:g.rate}]:[]);
    const totals=issuedDocumentTotals(items);
    if(Math.round(totals[mode==='gross'?'gross':'net']*100)!==target)throw new Error('Znesek zaradi zaokroževanja ni enak vnosu. Preveri razdelitev.');
    return items;
  }
  function createDocumentLineDiscount(){return 0;}
  function dedupeAdvanceLines(items){
    const seen=new Set();
    return (items||[]).filter(item=>{
      if(!item||item.type==='section'||!item.advanceDeduction) return !!item;
      const key=String(item.sourceAdvanceDocId||item.id||'')+'|'+Number(item.vat??0)+'|'+Number(item.tax?.underlyingRate??item.vat??0);
      if(seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  function invoicePayable(items, issued){
    const rows=dedupeAdvanceLines(items).filter(item=>item&&item.type!=='section');
    return issued?issuedDocumentTotals(rows):documentTotals(rows);
  }
  function isoDate(value){
    if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
    const parsed=new Date(value+'T00:00:00Z');
    return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value;
  }
  function validTerm(value){
    return (typeof value==='number'||typeof value==='string'&&/^\d+$/.test(value))&&Number.isSafeInteger(Number(value))&&Number(value)>=0;
  }
  function hasOwn(obj, key){return !!obj&&Object.prototype.hasOwnProperty.call(obj, key);}
  function validAdvancePercent(value){
    if(value==null||value==='') return null;
    const pct=typeof value==="number"||typeof value==="string"&&/^\d+(?:\.\d+)?$/.test(value)?Number(value):NaN;
    if(!Number.isFinite(pct)||pct<=0||pct>100) throw new Error('Odstotek avansa mora biti večji od 0 in največ 100.');
    return pct;
  }
  function advanceShare(total, percent){
    const pct=validAdvancePercent(percent);
    const base=Number(total);
    if(!Number.isFinite(base)||base<=0) throw new Error('Znesek avansa mora biti pozitivno število.');
    const [n,d]=decimal(base),[p,q]=decimal(pct);
    const cents=Number((n*p+(d*q)/2n)/(d*q));
    if(!Number.isSafeInteger(cents))throw Error('Neveljaven znesek avansa.');
    const amount=cents/100;
    if(!(amount>0)) throw new Error('Znesek avansa mora biti pozitivno število.');
    if(amount-base>0.001) throw new Error('Znesek avansa ne sme preseči podlage.');
    return amount;
  }
  function dueDateFrom(iso, days){
    if(!isoDate(iso)||!validTerm(days))return '';
    const date=new Date(iso+'T00:00:00Z');
    date.setUTCDate(date.getUTCDate()+Number(days));
    return Number.isFinite(date.getTime())&&date.getUTCFullYear()<=9999?date.toISOString().slice(0,10):'';
  }
  function priceMissing(item){return !item||item.price==null||(typeof item.price==='string'&&!item.price.trim())||!['string','number'].includes(typeof item.price)||!Number.isFinite(Number(item.price));}
  function issueFieldErrors(doc, options){
    const strict=!!(options&&options.strict);
    const errors=[];
    if(!doc||typeof doc!=='object') return ['Manjka dokument.'];
    const type=String(doc.type||'');
    const status=String(doc.status||'').toLowerCase();
    if(doc.external===true||type==='internal') return errors;
    if(status==='osnutek'||status==='draft'||status==='') return errors;
    if(!['invoice','advance','credit','offer','proforma'].includes(type)) return errors;
    const customer=doc.customer&&typeof doc.customer==='object'?doc.customer:{};
    if((strict||hasOwn(doc,'customer'))&&!String(customer.name||'').trim()) errors.push('Manjka naziv stranke.');
    if((strict||hasOwn(customer,'address'))&&!String(customer.address||'').trim()) errors.push('Manjka naslov stranke.');
    const profile=doc.taxProfile&&typeof doc.taxProfile==='object'?doc.taxProfile:{};
    const needsVat=doc.vatMode==='reverse'||profile.recipientStatus==='regular-si'||profile.construction76a===true;
    if(needsVat&&(strict||hasOwn(customer,'vatId'))&&!String(customer.vatId||'').trim()) errors.push('Za zavezanca ali 76.a člen manjka davčna številka stranke.');
    if(!isoDate(doc.date)) errors.push('Manjka datum izdaje.');
    if(type==='invoice'&&(strict||hasOwn(doc,'serviceDate'))&&!isoDate(doc.serviceDate)) errors.push('Na računu manjka datum opravljene storitve.');
    if(type==='advance'&&!isoDate(doc.paidDate)) errors.push('Avansni račun zahteva dejanski datum prejetega plačila, najpozneje na datum izdaje.');
    if(['invoice','offer','proforma'].includes(type)&&doc.paymentDays!=null&&doc.paymentDays!==''&&!dueDateFrom(doc.date,doc.paymentDays))errors.push('Rok plačila mora biti celo število dni od 0 naprej z veljavnim datumom.');
    if(type==='invoice'&&doc.serviceRangeOn===true&&(!isoDate(doc.serviceRange?.to)||doc.serviceRange.to<doc.serviceDate))errors.push('Preveri končni datum opravljene storitve.');
    if(['offer','proforma'].includes(type)&&doc.dueDate&&!isoDate(doc.dueDate))errors.push('Preveri veljavnost dokumenta.');
    if(type==='invoice'&&(strict||hasOwn(doc,'dueDate'))){
      if(!isoDate(doc.dueDate)) errors.push('Manjka rok plačila.');
      else if(isoDate(doc.date)&&doc.dueDate<doc.date) errors.push('Rok plačila ne sme biti pred datumom izdaje.');
    }else if(['offer','proforma'].includes(type)&&isoDate(doc.date)&&isoDate(doc.dueDate)&&doc.dueDate<doc.date){
      errors.push('Rok plačila ne sme biti pred datumom izdaje.');
    }
    const payable=type==='invoice'||type==='advance'||type==='credit';
    const snapshot=doc.settingsSnapshot;
    if(payable&&snapshot&&typeof snapshot==='object'){
      if(!String(snapshot.companyName||'').trim()) errors.push('Manjka naziv izdajatelja.');
      if(!String(snapshot.address||'').trim()) errors.push('Manjka naslov izdajatelja.');
      if(!String(snapshot.companyVat||snapshot.vatId||'').trim()) errors.push('Manjka davčna številka izdajatelja.');
      if(type!=='credit'&&!String(snapshot.iban||'').replace(/\s/g,'')) errors.push('Manjka TRR izdajatelja.');
    }else if(payable&&strict){
      errors.push('Manjka naziv izdajatelja.');
      errors.push('Manjka naslov izdajatelja.');
      errors.push('Manjka davčna številka izdajatelja.');
      if(type!=='credit')errors.push('Manjka TRR izdajatelja.');
    }
    const lines=(Array.isArray(doc.items)?doc.items:[]).filter(item=>item&&item.type!=='section');
    if(!lines.length) errors.push('Dodaj vsaj eno postavko.');
    else{
      if(lines.some(item=>!String(item.name||item.desc||item.description||'').trim())) errors.push('Vsaka postavka mora imeti opis.');
      if(strict&&lines.some(item=>!(Number(item.qty)>0))) errors.push('Količina mora biti večja od 0.');
      if(lines.some(priceMissing)) errors.push('Vsaka postavka mora imeti ceno.');
    }
    if(hasOwn(doc,'advancePercent')&&doc.advancePercent!=null&&doc.advancePercent!==''){
      try{validAdvancePercent(doc.advancePercent);}catch(e){errors.push(e.message);}
    }
    if(type==='advance'&&doc.referenceDocId&&hasOwn(doc,'advanceAmount')&&doc.advanceAmount!=null&&doc.advanceAmount!==''){
      const amount=Number(doc.advanceAmount);
      if(!Number.isFinite(amount)||amount<=0) errors.push('Znesek avansa mora biti pozitivno število.');
    }
    return errors;
  }

  // Same cents as an issued line. A rejected line (bad qty, price, or discount) contributes nothing.
  function documentLineNet(item){
    const net=(lineNetCents(item)??NaN)/100;
    if(!item||!Number.isFinite(net)||Number(item.qty)<=0||(Number(item.price)<0&&!item.advanceDeduction)||Number(item.discount||0)<0||Number(item.discount||0)>100) return 0;
    return net;
  }
  function validPercent(value){
    if(value==null||value==='') return null;
    const n=Number(value);
    return Number.isFinite(n)&&n>=0&&n<=100?n:null;
  }
  function positiveQty(value){
    if(value==null||value==='') return null;
    const n=typeof value==='string'&&value.includes(',')?Number(value.trim().replace(',','.')):Number(value);
    return Number.isFinite(n)&&n>0?n:null;
  }
  function unitPrice(value){
    if(value==null||value==='') return 0;
    const n=typeof value==='string'&&value.includes(',')?Number(String(value).trim().replace(',','.')):Number(value);
    return Number.isFinite(n)&&n>=0?n:0;
  }
  function formatPlain(value){
    const rounded=Math.round((Number(value)||0)*100)/100;
    const negative=rounded<0;
    const [whole,frac]=Math.abs(rounded).toFixed(2).split('.');
    return (negative?'-':'')+whole.replace(/\B(?=(\d{3})+(?!\d))/g,'.')+','+frac;
  }
  // alt.price is the unit net (excl. VAT), not the line total. Missing, zero, or invalid alt qty inherits the base qty.
  // An alternative discount in 0–100 is used as given, including 0. Otherwise the base line discount applies.
  function alternativeQuote(base, alt){
    base=base&&typeof base==='object'?base:{};
    alt=alt&&typeof alt==='object'?alt:{};
    const baseLineNet=documentLineNet(base);
    const qty=positiveQty(alt.qty)??positiveQty(base.qty)??0;
    const price=unitPrice(alt.price);
    const own=validPercent(alt.discount);
    const inherited=validPercent(base.discount);
    const discount=own==null?(inherited==null?0:inherited):own;
    const altLineNet=documentLineNet({qty, price, discount});
    const deltaNet=halfUp2(altLineNet-baseLineNet);
    return {
      qty, unitPrice:price, discount, baseLineNet, altLineNet,
      deltaNet:Number.isFinite(deltaNet)?deltaNet:0,
      qtyLabel:formatPlain(qty), unitLabel:formatPlain(price)+' €', deltaLabel:formatPlain(deltaNet)+' €'
    };
  }
  function formatEur(value){return formatPlain(value)+' €';}
  function formatQty(value){return formatPlain(value);}

  return {lineNetCents, advanceItems, browserLine, browserTotals, previewLine, issuedDocumentTotals, documentTotals, createDocumentTotals, createDocumentLineDiscount, alternativeQuote, formatEur, formatQty, validAdvancePercent, advanceShare, dueDateFrom, issueFieldErrors, dedupeAdvanceLines, invoicePayable};
});
