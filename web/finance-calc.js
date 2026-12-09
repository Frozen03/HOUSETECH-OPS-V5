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
  function halfUp2(value){return Math.round(value*100)/100;}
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
      const group=groups.get(key)||{rate:row.rate, net:0, reverseCharge:row.reverse};
      group.net+=row.net;
      groups.set(key, group);
    }
    const vatBreakdown=[...groups.values()].map(group=>{
      const net=halfUp2(group.net);
      const informativeVat=group.reverseCharge?Math.round(net*group.rate)/100:0;
      const vat=group.reverseCharge?0:Math.round(net*group.rate)/100;
      return {rate:group.rate, net, vat, gross:halfUp2(net+vat), reverseCharge:!!group.reverseCharge, informativeVat};
    }).sort((a,b)=>b.rate-a.rate||Number(a.reverseCharge)-Number(b.reverseCharge));
    const net=halfUp2(vatBreakdown.reduce((sum,row)=>sum+row.net,0));
    const vat=halfUp2(vatBreakdown.reduce((sum,row)=>sum+row.vat,0));
    const reverseChargeVat=halfUp2(vatBreakdown.reduce((sum,row)=>sum+row.informativeVat,0));
    return {net, vat, gross:halfUp2(net+vat), vatBreakdown, reverseChargeVat};
  }
  function billableItems(items){return (items||[]).filter(item=>item&&item.type!=='section');}
  function issuedDocumentTotals(items){
    return totalsFromNets(billableItems(items).map(item=>{
      const net=Math.round(Number(item.qty)*Number(item.price)*(1-Number(item.discount||0)/100)*100)/100;
      if(lineRejected(net, item))throw new Error('Neveljavna postavka dokumenta.');
      return {...rateOf(item), net};
    }));
  }
  function documentTotals(items){
    const rows=[];
    for(const item of billableItems(items)){
      const net=Math.round(Number(item.qty)*Number(item.price)*(1-Number(item.discount||0)/100)*100)/100;
      if(lineRejected(net, item))continue;
      rows.push({...rateOf(item), net});
    }
    return totalsFromNets(rows);
  }
  function createDocumentTotals(rows){
    return totalsFromNets((rows||[]).map(item=>({...rateOf(item), net:Math.round(Number(item.qty)*Number(item.price)*100)/100})));
  }
  function createDocumentLineDiscount(){return 0;}

  return {browserLine, browserTotals, previewLine, issuedDocumentTotals, documentTotals, createDocumentTotals, createDocumentLineDiscount};
});
