'use strict';
const {validDate}=require('./journal-date');
const TYPES={offer:'Ponudba',proforma:'Predračun',invoice:'Račun',advance:'Avansni račun',credit:'Dobropis',internal:'Obračun'};
const str=v=>String(v??'').trim();
const date=v=>{const s=str(v),m=s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);const d=m?m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0'):s;return validDate(d)?d:'';};
function amount(v){if(v==null||str(v)==='')return null;const s=str(v).replace(/\s|€|EUR/gi,'');if(!/^-?(?:\d+(?:\.\d+)?|\d+(?:\.\d{3})*,\d+)$/.test(s))return null;const n=Number(s.includes(',')?s.replace(/\./g,'').replace(',','.'):s);return Number.isFinite(n)?n:null;}
function parse(text){
 const lines=String(text||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
 const pick=re=>lines.map(l=>l.match(re)?.[1]).find(Boolean)||'';
 const head=lines.slice(0,35).find(l=>/^(?:avansni račun|predračun|ponudba|račun|dobropis|obračun)(?:\s*[:#-]|\s+[\w./-]*\d|\s*$)/i.test(l))||'';
 const type=Object.keys(TYPES).find(k=>head.toLowerCase().startsWith(TYPES[k].toLowerCase()))||'';
 return {type,no:pick(/^(?:številka(?: dokumenta| računa)?|št\.|(?:avansni račun|predračun|ponudba|račun|dobropis|obračun))\s*[:#-]?\s*([\w./-]*[0-9][\w./-]*)\s*$/i),customerName:pick(/^(?:kupec|stranka|naročnik|prejemnik)\s*:\s*(.+)$/i),date:date(pick(/^(?:datum izdaje|datum računa|datum)\s*:?\s*(\d{1,2}\.\d{1,2}\.\d{4}|\d{4}-\d{2}-\d{2})$/i)),dueDate:date(pick(/^(?:rok plačila|datum zapadlosti|zapadlost)\s*:?\s*(\d{1,2}\.\d{1,2}\.\d{4}|\d{4}-\d{2}-\d{2})$/i)),net:amount(pick(/^(?:skupaj brez ddv|osnova brez ddv|davčna osnova)\s*:?\s*(-?[\d., ]+)\s*(?:EUR|€)?$/i)),vatAmount:amount(pick(/^(?:skupaj ddv|ddv)\s*:?\s*(-?[\d., ]+)\s*(?:EUR|€)?$/i)),amount:amount(pick(/^(?:skupaj z ddv|skupni znesek|za plačilo)\s*:?\s*(-?[\d., ]+)\s*(?:EUR|€)?$/i))};
}
function clean(row){
 const r={type:str(row.type),no:str(row.no),customerName:str(row.customerName),date:date(row.date),dueDate:date(row.dueDate),net:amount(row.net),vatAmount:amount(row.vatAmount),amount:amount(row.amount)};
 require('./review-core').assertReview('issued-documents',r);
 if(!Object.hasOwn(TYPES,r.type)||!r.no||!r.customerName||!r.date||(row.dueDate&&!r.dueDate)||[r.net,r.vatAmount,r.amount].some(x=>x===null)||Math.abs(r.net+r.vatAmount-r.amount)>.02)throw new Error('Preveri vrsto, številko, stranko, datum ter zneske: osnova + DDV = skupaj.');
 return r;
}
function key(r){
 const no=str(r.no||r.number).toLowerCase().replace(/\s/g,'');
 const serial=no.match(/^([a-z]?)0*([1-9]\d*)\/(\d{4})$/);
 // Padding is presentation only for a numbered series. Keep the original text on the record.
 if(serial)return [r.type,serial[1]+serial[2],serial[3]].join('|');
 return [r.type,no,str(r.date).slice(0,4)].join('|');
}
function canAttach(document,row){
 if(/^(osnutek|draft)$/i.test(document.status||''))return false;
 const taxId=v=>str(v).toUpperCase().replace(/\s/g,'').replace(/^SI/,'');
 if(taxId(row.customerVatId)&&taxId(document.customer?.vatId)&&taxId(row.customerVatId)!==taxId(document.customer.vatId))return false;
 const totals=document.totals||{},sign=row.type==='credit'&&amount(row.amount)<0?-1:1;
 function same(a,b){
  const actual=amount(a),source=amount(b);
  return actual!=null&&source!=null&&Math.round(actual*100)===Math.round(sign*source*100);
 }
 return !!row.no&&!!row.date&&!!str(row.customerName)&&key(document)===key(row)&&document.date===row.date&&str(document.customer?.name).toLowerCase()===str(row.customerName).toLowerCase()
   &&same(totals.gross,row.amount)&&same(totals.net,row.net)&&same(totals.vat,row.vatAmount);
}
module.exports={TYPES,parse,clean,key,canAttach};
function lineItems(raw,reverse=false){
 if(!Array.isArray(raw)||!raw.length||raw.length>500)throw new Error('Preglej in potrdi dejanske postavke dokumenta (1–500).');
 return raw.map((r,i)=>{
  const desc=str(r.desc||r.name),uom=str(r.uom),qty=amount(r.qty),price=amount(r.price),vat=amount(r.vat),discount=amount(r.discount??0);
  if(!desc||desc.length>500||!uom||uom.length>30||qty===null||qty<=0||price===null||price<0||vat===null||vat<0||vat>100||discount===null||discount<0||discount>100)throw new Error('Preveri naziv, enoto, količino, ceno, popust in DDV postavke '+(i+1)+'.');
  if(reverse&&vat<=0)throw new Error('Vnesi informativno stopnjo DDV za obrnjeno davčno obveznost.');
  return {id:require('node:crypto').randomUUID(),type:'item',name:desc,desc,uom,qty,price,vat:reverse?0:vat,discount,refKind:'manual',refId:'',...(reverse?{reverseCharge:true,underlyingRate:vat,tax:{mode:'reverse',vat:0,underlyingRate:vat}}:{})};
 });
}
function toDocument(row,items,source,customer,email,calc){
 if(row.vatMode!=null&&!['standard','reverse'].includes(row.vatMode))throw new Error('Preveri način DDV na izvirniku.');
 const r=clean(row),reverse=row.vatMode==='reverse',lines=lineItems(items,reverse),totals=calc(lines),expected={net:r.net,vat:r.vatAmount,gross:r.amount};
 if(reverse&&(r.vatAmount!==0||amount(row.reverseChargeVat)===null||Math.abs(totals.reverseChargeVat-Math.abs(amount(row.reverseChargeVat)))>.02))throw new Error('Informativni DDV se ne ujema z izvirnikom. Preveri obrnjeno davčno obveznost.');
 if(r.type==='credit'&&r.amount<0)for(const k of Object.keys(expected))expected[k]=-expected[k];
 if(Object.keys(expected).some(k=>Math.abs(totals[k]-expected[k])>.02))throw new Error('Vsota potrjenih postavk se ne ujema z izvirnim dokumentom. Preveri cene, popust in DDV.');
 if(!['Izdano','Plačano','Stornirano'].includes(row.paymentStatus))throw new Error('Izberi dejanski status dokumenta.');
 const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Ljubljana'}).format(new Date());
 if(row.paymentStatus==='Plačano'&&(!date(row.paidDate)||date(row.paidDate)>today))throw new Error('Vnesi dejanski datum plačila.');
 if(r.type==='advance'&&(row.paymentStatus!=='Plačano'||!date(row.paidDate)||date(row.paidDate)>r.date))throw new Error('Avansni račun zahteva potrjen dejanski datum prejema avansa.');
 const id=require('node:crypto').randomUUID();
 return {...r,id,customer:customer?{id:customer.id,name:customer.name,address:customer.address||'',post:customer.post||'',vatId:customer.vatId||''}:{name:r.customerName,address:str(row.customerAddress),vatId:str(row.customerVatId)},external:true,importedOriginal:source.uploadedOriginal,importHash:source.importHash,originalFile:source.sourceFile,importedAt:Date.now(),importedBy:email,createdAt:Date.parse(r.date+'T12:00:00Z'),status:row.paymentStatus,paidDate:date(row.paidDate),paidAt:date(row.paidDate),items:lines,totals,sourceJobIds:[],vatMode:reverse?'reverse':'standard'};
}
module.exports.toDocument=toDocument;module.exports.lineItems=lineItems;
