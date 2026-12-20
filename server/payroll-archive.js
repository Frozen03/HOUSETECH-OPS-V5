'use strict';
// Private payroll files: not served through the public uploads directory or sent to AI.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const TYPES=Object.freeze({draft:'Osnutek obračuna plače',payslip:'Plačilna lista',payment:'Plačilni nalog / seznam plačil',tax:'Davčni dokument / REK',support:'Drugo dokazilo za plače'});
const validMonth=value=>typeof value==='string'&&/^\d{4}-(0[1-9]|1[0-2])$/.test(value);
function validateDocument(bytes,name,month,type){
 if(!validMonth(month)||!Object.hasOwn(TYPES,type))throw new Error('Izberi mesec in vrsto dokumenta.');
 if(!Buffer.isBuffer(bytes)||bytes.length===0||bytes.length>8*1024*1024)throw new Error('Datoteka mora imeti največ 8 MB.');
 const ext=path.extname(name||'').toLowerCase();
 if(ext==='.pdf'&&bytes.subarray(0,5).toString()==='%PDF-')return {ext,mime:'application/pdf'};
 if(ext==='.xml'){
  const text=bytes.toString('utf8').trim();
  if(/^<(?:\?xml\s|[A-Za-z_][\w:.-]*(?:\s|>|\/))/.test(text)&&!/<!(?:DOCTYPE|ENTITY)/i.test(text)&&!/<\?xml-stylesheet/i.test(text))return {ext,mime:'application/xml'};
 }
 throw new Error('Dovoljeni sta veljavni PDF in XML datoteki.');
}
function create(dir,writeJSON){
 const base=path.join(dir,'private-payroll'),index=path.join(base,'index.json');
 fs.mkdirSync(base,{recursive:true,mode:0o700});
 function read(){if(!fs.existsSync(index))return [];const rows=JSON.parse(fs.readFileSync(index,'utf8'));if(!Array.isArray(rows))throw new Error('Arhiva ni mogoče prebrati.');return rows;}
 const present=({sha,...row})=>row;
 return {
  list(month){return read().filter(r=>!month||r.month===month).sort((a,b)=>b.createdAt-a.createdAt).map(present);},
  add({bytes,name,month,type,by}){
   const {ext,mime}=validateDocument(bytes,name,month,type),rows=read(),sha=crypto.createHash('sha256').update(bytes).digest('hex');
   if(rows.some(r=>r.month===month&&r.sha===sha))throw new Error('Ta dokument je že shranjen za izbrani mesec.');
   const id=crypto.randomUUID(),filename=String(name||'dokument'+ext).split(/[\\/]/).at(-1).replace(/[\x00-\x1f\x7f]/g,'').slice(0,180);
   const record={id,month,type,filename,ext,mime,sha,size:bytes.length,createdAt:Date.now(),by};
   fs.writeFileSync(path.join(base,id+ext),bytes,{flag:'wx',mode:0o600});
   // Preserve the original even if metadata storage fails; never remove a retained document automatically.
   writeJSON(index,[...rows,record]);fs.chmodSync(index,0o600);return present(record);
  },
  get(id){const row=read().find(r=>r.id===id);if(!row||!/^[-a-f0-9]{36}$/.test(row.id)||!['.pdf','.xml'].includes(row.ext))return null;const target=path.join(base,row.id+row.ext);return fs.existsSync(target)&&fs.lstatSync(target).isFile()?{...present(row),target}:null;}
 };
}
module.exports={TYPES,validMonth,validateDocument,create};
