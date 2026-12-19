'use strict';
const {validDate}=require('./journal-date');
const TYPES=new Set(['offer','proforma','invoice','advance','credit','internal']);
function selectDocuments(documents,input,max=2000){
 const {from,to,type='all'}=input||{};
 if(!validDate(from)||!validDate(to)||from>to)throw new Error('Izberi veljavno obdobje izvoza.');
 if(type!=='all'&&!TYPES.has(type))throw new Error('Izberi veljavno vrsto dokumenta.');
 const selected=documents.filter(d=>validDate(d.date)&&d.date>=from&&d.date<=to&&TYPES.has(d.type)&&(type==='all'||d.type===type)&&d.no&&d.status&&!/^(osnutek|draft|storn|preklic)/i.test(d.status));
 if(selected.length>max)throw new Error('Izvoz vsebuje več kot '+max+' dokumentov. Izberi krajše obdobje.');
 return selected.slice().sort((a,b)=>a.date.localeCompare(b.date)||String(a.no).localeCompare(String(b.no)));
}
function exportRows(docs){return docs.map(d=>({
 'Številka':String(d.no),'Vrsta':d.type,'Datum':d.date,'Stranka':String(d.customer?.name||d.customerName||''),'Status':String(d.status),
 'Osnova':Number.isFinite(d.totals?.net)?d.totals.net:null,'DDV':Number.isFinite(d.totals?.vat)?d.totals.vat:null,'Skupaj':Number.isFinite(d.totals?.gross)?d.totals.gross:null
}));}
module.exports={selectDocuments,exportRows};
