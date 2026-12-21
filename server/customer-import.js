const {readSheets}=require('./import-files'),crypto=require('crypto');
const norm=v=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
const fields={name:['naziv','nazivstranke','nazivpodjetja','imestranke','stranka','podjetje','imeinpriimek','ime','company','name','customer'],vatId:['davcna','davcnast','davcnastevilka','idddv','idzaddv','ddvid','vat','vatid','taxid'],address:['naslov','ulica','address'],post:['posta','postnastevilka','postnikraj','kraj','city','zip'],email:['email','eposta','elektronskaposta'],phone:['telefon','telefonskastevilka','gsm','phone','mobile'],contact:['kontakt','kontaktnaoseba','contact'],country:['drzava','country'],iban:['iban','trr']};
function detect(matrix){for(let headerRow=0;headerRow<Math.min(25,matrix.length);headerRow++){const h=matrix[headerRow].map(norm),columns={};for(const [key,aliases]of Object.entries(fields))columns[key]=h.findIndex(x=>aliases.includes(x));columns.surname=h.findIndex(x=>['priimek','surname','lastname'].includes(x));columns.zip=h.findIndex(x=>['postnastevilka','postcode','zip'].includes(x));columns.city=h.findIndex(x=>['kraj','city','postnikraj'].includes(x));if(columns.name>=0&&Object.values(columns).filter(v=>v>=0).length>=2)return {headerRow,columns};}return null;}
function clean(row){const result={};for(const key of Object.keys(fields))result[key]=String(row[key]??'').trim().slice(0,key==='name'||key==='address'?500:200);result.vatId=result.vatId.replace(/\s/g,'').toUpperCase();result.email=result.email.toLowerCase();result.country=result.country||'SI';result.vatStatus='unverified';return result;}
function key(row){return row.vatId?'vat:'+norm(row.vatId).replace(/^si/,''):row.email?'mail:'+String(row.email).trim().toLowerCase()+'|'+norm(row.name):'name:'+norm(row.name)+'|'+norm(row.address)+'|'+norm(row.post);}
function preview(rows,current){const seen=new Set();return rows.map(clean).filter(r=>r.name).map(r=>{const k=key(r),matches=current.filter(x=>key(clean(x))===k),duplicate=seen.has(k)||matches.length>0;seen.add(k);return {...r,id:crypto.randomUUID(),selected:false,duplicate,existingId:matches.length===1?matches[0].id:null,note:duplicate?'Stranka že obstaja; preskočeno.':'Nova stranka; preveri podatke.'};});}
async function extract(file){
 const rows=[],errors=[];
 for await(const {name:sheet,matrix,rowNumber} of readSheets(file,{formatted:true})){
  const mapping=detect(matrix);
  if(!mapping){errors.push(sheet+': glave strank ni mogoče prepoznati. Uporabi stolpce Naziv, Davčna številka, Naslov, Pošta, Email, Telefon.');continue;}
  if(!Number.isInteger(mapping.headerRow)||mapping.headerRow<0||mapping.headerRow>=matrix.length||!mapping.columns||!Number.isInteger(mapping.columns.name)||mapping.columns.name<0||Object.values(mapping.columns).some(i=>!Number.isInteger(i)||i< -1||i>1000))throw new Error('Neveljavna preslikava stolpcev.');
  for(let n=mapping.headerRow+1;n<matrix.length;n++){const row={};for(const field of Object.keys(fields)){const index=mapping.columns[field];row[field]=index>=0?String(matrix[n][index]??''):'';}
   if(mapping.columns.surname>=0&&mapping.columns.surname!==mapping.columns.name)row.name=[row.name,matrix[n][mapping.columns.surname]].filter(Boolean).join(' ');
   if(mapping.columns.zip>=0&&mapping.columns.city>=0&&mapping.columns.zip!==mapping.columns.city)row.post=[matrix[n][mapping.columns.zip],matrix[n][mapping.columns.city]].filter(Boolean).join(' ');
   if(row.name&&!/^(skupaj|total|naziv)$/i.test(row.name.trim()))rows.push({...row,sourceSheet:sheet,sourceRow:rowNumber(n)});}
 }return {rows,errors};
}
module.exports={extract,preview,clean,key,detect};
