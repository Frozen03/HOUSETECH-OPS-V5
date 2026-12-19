'use strict';
const {validDate}=require('./journal-date');
const TYPES={offer:'Ponudba',proforma:'Predračun',invoice:'Račun',advance:'Avansni račun',credit:'Dobropis',internal:'Obračun'};
const str=v=>String(v??'').trim();
const date=v=>{const s=str(v),m=s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);const d=m?m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0'):s;return validDate(d)?d:'';};
function amount(v){if(v==null||str(v)==='')return null;const s=str(v).replace(/\s|€|EUR/gi,'');const n=Number(s.includes(',')?s.replace(/\./g,'').replace(',','.'):s);return Number.isFinite(n)?n:null;}
function parse(text){
 const lines=String(text||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
 const pick=re=>lines.map(l=>l.match(re)?.[1]).find(Boolean)||'';
 const head=lines.slice(0,35).find(l=>/^(?:avansni račun|predračun|ponudba|račun|dobropis|obračun)(?:\s*[:#-]|\s+[\w./-]*\d|\s*$)/i.test(l))||'';
 const type=Object.keys(TYPES).find(k=>head.toLowerCase().startsWith(TYPES[k].toLowerCase()))||'';
 return {type,no:pick(/^(?:številka(?: dokumenta| računa)?|št\.|(?:avansni račun|predračun|ponudba|račun|dobropis|obračun))\s*[:#-]?\s*([\w./-]*[0-9][\w./-]*)\s*$/i),customerName:pick(/^(?:kupec|stranka|naročnik|prejemnik)\s*:\s*(.+)$/i),date:date(pick(/^(?:datum izdaje|datum računa|datum)\s*:?\s*(\d{1,2}\.\d{1,2}\.\d{4}|\d{4}-\d{2}-\d{2})$/i)),dueDate:date(pick(/^(?:rok plačila|datum zapadlosti|zapadlost)\s*:?\s*(\d{1,2}\.\d{1,2}\.\d{4}|\d{4}-\d{2}-\d{2})$/i)),net:amount(pick(/^(?:skupaj brez ddv|osnova brez ddv|davčna osnova)\s*:?\s*(-?[\d., ]+)\s*(?:EUR|€)?$/i)),vatAmount:amount(pick(/^(?:skupaj ddv|ddv)\s*:?\s*(-?[\d., ]+)\s*(?:EUR|€)?$/i)),amount:amount(pick(/^(?:skupaj z ddv|skupni znesek|za plačilo)\s*:?\s*(-?[\d., ]+)\s*(?:EUR|€)?$/i))};
}
function clean(row){
 const r={type:str(row.type),no:str(row.no),customerName:str(row.customerName),date:date(row.date),dueDate:date(row.dueDate),net:amount(row.net),vatAmount:amount(row.vatAmount),amount:amount(row.amount)};
 if(!Object.hasOwn(TYPES,r.type)||!r.no||!r.customerName||!r.date||(row.dueDate&&!r.dueDate)||[r.net,r.vatAmount,r.amount].some(x=>x===null)||Math.abs(r.net+r.vatAmount-r.amount)>.02)throw new Error('Preveri vrsto, številko, stranko, datum ter zneske: osnova + DDV = skupaj.');
 return r;
}
const key=r=>[r.type,str(r.no||r.number).toLowerCase().replace(/\s/g,''),str(r.date).slice(0,4)].join('|');
module.exports={TYPES,parse,clean,key};
