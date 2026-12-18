'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { parse } = require('csv-parse/sync');
const XLSX = require('@e965/xlsx');
const Ajv = require('ajv');
const kinds = ['MATERIAL','STORITVE','DELO','PREVOZ','MERITVE','PROGRAMIRANJE','OSTALO'];
function money(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  let s = String(v ?? '').trim().replace(/[\s€]/g,'').replace(/EUR/gi,'');
  if (!s) return 0;
  if (s.includes(',') && s.includes('.')) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g,'').replace(',','.') : s.replace(/,/g,'');
  else if (s.includes(',')) s = s.replace(',','.');
  return /^[+-]?\d+(?:\.\d+)?$/.test(s) ? Number(s) : NaN;
}
function date(v) {
  if (v instanceof Date) return v.toISOString().slice(0,10);
  const s = String(v ?? '').trim();
  const m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  const iso = m ? `${m[3]}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}` : s.slice(0,10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const d = new Date(iso+'T12:00:00Z');
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10) === iso ? iso : '';
}
const compact = v => String(v ?? '').normalize('NFKC').replace(/\s+/g,'').toLowerCase();
function fingerprint(t) {
  const data = t.transactionId ? ['id',compact(t.transactionId),t.type,t.currency||'EUR'] : [date(t.date),Math.abs(money(t.amount)).toFixed(2),t.currency||'EUR',t.type||'in',compact(t.iban),compact(t.reference),compact(t.payerPayee||t.partner),compact(t.purpose||t.description)];
  if(t.accountId||t.accountIban)data.push('account',t.accountId||t.accountIban);
  const index=Number(t.statementIndex)||0;
  if(!t.transactionId&&index>0)data.push('seq',String(index));
  return crypto.createHash('sha256').update(JSON.stringify(data)).digest('hex');
}
function normalizeTx(x) {
  const amount = money(x.amount);
  if (!date(x.date) || !Number.isFinite(amount) || amount === 0) throw new Error('Transakcija nima veljavnega datuma ali zneska.');
  const currency = String(x.currency||'EUR').toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error('Neveljavna valuta transakcije.');
  const t = {id:crypto.randomUUID(),date:date(x.date),valueDate:date(x.valueDate),amount:Math.abs(amount),currency,type:x.type==='out'||amount<0?'out':'in',category:x.category||'uvoz',source:'bank-import'};
  for (const k of ['payerPayee','iban','purpose','reference','description','transactionId','accountId','accountIban','bankName','cardLast4']) t[k]=String(x[k]||'').trim();
  t.iban=t.iban.replace(/\s/g,'').toUpperCase(); t.description ||= t.purpose || t.payerPayee || 'Uvoz transakcije';
  t.accountIban=t.accountIban.replace(/\s/g,'').toUpperCase();t.cardLast4=t.cardLast4.replace(/\D/g,'').slice(-4);if(!t.accountId&&require('./bank-accounts').identity(t))t.accountId=require('./bank-accounts').normalize(t).id;if(x.statementBalance!==undefined&&x.statementBalance!==null&&x.statementBalance!==''){const b=money(x.statementBalance);if(!Number.isFinite(b))throw new Error('Neveljavno stanje računa.');t.statementBalance=b;}
  const index=Number(x.statementIndex);t.statementIndex=Number.isInteger(index)&&index>0?index:0;
  t.importFingerprint=fingerprint(t); return t;
}
function csvTransactions(text) {
  const first=String(text).replace(/^\uFEFF/,'').split(/\r?\n/)[0];
  const sep=[';',',','\t'].sort((a,b)=>first.split(b).length-first.split(a).length)[0];
  const rows=parse(text,{bom:true,delimiter:sep,skip_empty_lines:true,relax_column_count:true});
  const header=rows.shift()?.map(v=>String(v).toLowerCase().trim())||[];
  const find = words => {for(const word of words){const exact=header.indexOf(word);if(exact>=0)return exact;const partial=header.findIndex(v=>v.includes(word));if(partial>=0)return partial;}return -1;};
  const ix={date:find(['datum knjiženja','booking date','datum','date']),valueDate:find(['datum valute','value date']),amount:find(['znesek','amount']),credit:find(['priliv','credit','dobro']),debit:find(['odliv','debit','breme']),currency:find(['currency','valuta transakcije','valuta']),payerPayee:find(['plačnik','prejemnik','partner','counterparty']),iban:find(['iban partnerja','counterparty iban','iban prejemnika','iban plačnika','iban','trr']),purpose:find(['namen','purpose']),reference:find(['sklic','reference','referenca']),description:find(['opis','description']),transactionId:find(['transaction id','id transakcije','identifik']),accountIban:find(['lastni iban','iban računa','account iban','own iban','številka računa']),bankName:find(['banka','bank name']),cardLast4:find(['kartica','card last4','card number']),statementBalance:find(['končno stanje','closing balance','stanje po transakciji','balance'])};
  if(ix.iban===ix.accountIban)ix.iban=-1;
  if(ix.currency===ix.valueDate)ix.currency=-1;
  if(ix.date<0||(ix.amount<0&&ix.credit<0&&ix.debit<0))throw new Error('Manjka stolpec datum ali znesek/priliv/odliv.');
  return rows.map((r,i)=>{
    let amount=ix.amount>=0?money(r[ix.amount]):0, type=amount<0?'out':'in';
    const debit=ix.debit>=0?money(r[ix.debit]):0,credit=ix.credit>=0?money(r[ix.credit]):0;
    if(debit&&credit)throw new Error(`Vrstica ${i+2}: priliv in odliv sta oba izpolnjena.`);
    if(debit){amount=debit;type='out';}else if(credit){amount=credit;type='in';}
    if(amount===0)return null;
    const x={amount,type}; for(const k of Object.keys(ix))if(!['amount','credit','debit'].includes(k))x[k]=r[ix[k]];
    try{return normalizeTx(x);}catch(e){throw new Error(`Vrstica ${i+2}: ${e.message}`);}
  }).filter(Boolean);
}
function workbook(file) { return XLSX.readFile(file.path,{cellDates:true}); }
function spreadsheetTransactions(file) {
  const w=workbook(file),result=[];
  for(const name of w.SheetNames){const rows=XLSX.utils.sheet_to_json(w.Sheets[name],{header:1,defval:'',raw:true});if(!rows.length)continue;
    const csv=rows.map(row=>row.map(v=>'"'+String(v instanceof Date?date(v):v).replace(/"/g,'""')+'"').join(';')).join('\n');
    result.push(...csvTransactions(csv));
  }return result;
}
const supported = name => ['.csv','.xls','.xlsx','.pdf'].includes(path.extname(name).toLowerCase());
function unzip(file,root) {
  const buf=fs.readFileSync(file.path);let end=-1;
  for(let i=buf.length-22;i>=Math.max(0,buf.length-65557);i--)if(buf.readUInt32LE(i)===0x06054b50){end=i;break;}
  if(end<0)throw new Error('Neveljaven ZIP.');
  const count=buf.readUInt16LE(end+10);if(count>1000||buf.readUInt16LE(end+4)||buf.readUInt16LE(end+6))throw new Error('ZIP presega 1000 datotek ali je večdelen.');
  const dir=path.join(root,'zip-'+crypto.randomUUID());fs.mkdirSync(dir,{recursive:true});let off=buf.readUInt32LE(end+16),total=0,out=[];
  try{for(let i=0;i<count;i++){
    if(off+46>buf.length||buf.readUInt32LE(off)!==0x02014b50)throw new Error('Poškodovan ZIP imenik.');
    const flags=buf.readUInt16LE(off+8),method=buf.readUInt16LE(off+10),compressed=buf.readUInt32LE(off+20),size=buf.readUInt32LE(off+24),nl=buf.readUInt16LE(off+28),xl=buf.readUInt16LE(off+30),cl=buf.readUInt16LE(off+32),lo=buf.readUInt32LE(off+42),attrs=buf.readUInt32LE(off+38);
    const name=buf.subarray(off+46,off+46+nl).toString('utf8').replace(/\\/g,'/');off+=46+nl+xl+cl;
    if(off>buf.length||name.split('/').includes('..')||/^[/]|^[A-Za-z]:/.test(name)||name.includes('\0')||((attrs>>>16)&0xf000)===0xa000)throw new Error('ZIP vsebuje nevarno pot ali simbolno povezavo.');
    if(name.endsWith('/')||!supported(name))continue;
    if(flags&1)throw new Error('Šifriran ZIP ni podprt.');
    if(size>50*1024*1024||total+size>250*1024*1024)throw new Error('ZIP presega varno velikost (50 MB/datoteko, 250 MB skupaj).');
    if(lo+30>buf.length||buf.readUInt32LE(lo)!==0x04034b50)throw new Error('Poškodovan ZIP zapis.');
    const start=lo+30+buf.readUInt16LE(lo+26)+buf.readUInt16LE(lo+28);if(start+compressed>buf.length)throw new Error('Poškodovana dolžina ZIP zapisa.');
    const packed=buf.subarray(start,start+compressed);
    const data=method===0?packed:method===8?zlib.inflateRawSync(packed,{maxOutputLength:50*1024*1024}):null;
    if(!data)throw new Error('Nepodprta ZIP kompresija.');
    if(data.length!==size||total+data.length>250*1024*1024)throw new Error('Neveljavna razpakirana velikost ZIP.');
    let crc=0xffffffff;for(const byte of data){crc^=byte;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}if(((crc^0xffffffff)>>>0)!==buf.readUInt32LE(off-46-nl-xl-cl+16))throw new Error('ZIP CRC preverjanje ni uspelo.');
    total+=data.length;const target=path.join(dir,crypto.randomUUID()+path.extname(name));fs.writeFileSync(target,data);out.push({path:target,originalname:name,mimetype:''});
  }return out;}catch(e){for(const f of out)try{fs.unlinkSync(f.path);}catch{}try{fs.rmdirSync(dir);}catch{}throw e;}
}
async function documentText(f){
  const ext=path.extname(f.originalname).toLowerCase();
  if(ext==='.pdf'){const {PDFParse}=require('pdf-parse');const parser=new PDFParse({data:new Uint8Array(fs.readFileSync(f.path)),isEvalSupported:false});try{return String((await parser.getText()).text||'');}finally{await parser.destroy();}}
  if(ext==='.csv')return fs.readFileSync(f.path,'utf8');
  if(ext==='.xls'||ext==='.xlsx'){const w=workbook(f);return w.SheetNames.map(n=>n+'\n'+XLSX.utils.sheet_to_csv(w.Sheets[n])).join('\n');}
  throw new Error('Nepodprt format dokumenta.');
}
function objectSchema(fields){const properties={};for(const [k,type]of Object.entries(fields))properties[k]=Array.isArray(type)?{type:'string',enum:type}:{type};return {type:'object',properties,required:Object.keys(properties),additionalProperties:false};}
const itemSchema=objectSchema({name:'string',description:'string',category:kinds,uom:'string',price:'number',discount:'number',discountedPrice:'number',vat:'number',qty:'number',documentDate:'string',documentNo:'string',kind:kinds});
const txSchema=objectSchema({date:'string',valueDate:'string',amount:'number',currency:'string',type:['in','out'],payerPayee:'string',iban:'string',purpose:'string',reference:'string',description:'string',transactionId:'string',accountId:'string',accountIban:'string',bankName:'string',cardLast4:'string'});
const schemas={catalog:objectSchema({}),bank:objectSchema({}),invoice:objectSchema({supplier:'string',vatId:'string',no:'string',date:'string',dueDate:'string',amount:'number',vatAmount:'number',net:'number',iban:'string',reference:'string',category:'string',projectHint:'string'}),test:objectSchema({ok:'boolean'})};
schemas.catalog={type:'object',properties:{items:{type:'array',items:itemSchema}},required:['items'],additionalProperties:false};
schemas.bank={type:'object',properties:{transactions:{type:'array',items:txSchema},accounts:{type:'array',items:{type:'object',properties:{name:{type:'string'},scope:{type:'string',enum:['business','personal','unknown']},bankName:{type:'string'},accountIban:{type:'string'},cardLast4:{type:'string'},currency:{type:'string'},kind:{type:'string',enum:['bank','card','cash']},closingBalance:{type:['number','null']},balanceDate:{type:'string'}},required:['name','scope','bankName','accountIban','cardLast4','currency','kind','closingBalance','balanceDate'],additionalProperties:false}}},required:['transactions','accounts'],additionalProperties:false};
const ajv=new Ajv();const validators=Object.fromEntries(Object.entries(schemas).map(([k,v])=>[k,ajv.compile(v)]));
function validate(data,kind){if(!validators[kind](data))throw new Error('Neveljaven AI rezultat: '+ajv.errorsText(validators[kind].errors));return data;}
module.exports={money,date,fingerprint,normalizeTx,csvTransactions,spreadsheetTransactions,supported,unzip,documentText,kinds,schemas,validate};
