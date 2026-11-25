// Each export is one existing money path. They disagree on rounding; do not merge them.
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
  function issuedDocumentTotals(items){
    const sums=items.reduce((t,i)=>{const net=Math.round(Number(i.qty)*Number(i.price)*(1-Number(i.discount||0)/100)*100)/100;if(!Number.isFinite(net)||Number(i.qty)<=0||(Number(i.price)<0&&!i.advanceDeduction)||Number(i.discount||0)<0||Number(i.discount||0)>100)throw new Error('Neveljavna postavka dokumenta.');const vat=Math.round(net*i.vat)/100;return {net:t.net+net,vat:t.vat+vat,gross:t.gross+net+vat};},{net:0,vat:0,gross:0});
    return Object.fromEntries(Object.entries(sums).map(([k,v])=>[k,Math.round(v*100)/100]));
  }
  function createDocumentTotals(rows){
    const totals=rows.reduce((t,i)=>{const net=Math.round(i.qty*i.price*100)/100,vat=Math.round(net*i.vat)/100;t.net+=net;t.vat+=vat;t.gross+=net+vat;return t;},{net:0,vat:0,gross:0});
    Object.keys(totals).forEach(k=>totals[k]=Math.round(totals[k]*100)/100);
    return totals;
  }
  function createDocumentLineDiscount(){return 0;}

  return {browserLine, browserTotals, previewLine, issuedDocumentTotals, createDocumentTotals, createDocumentLineDiscount};
});
