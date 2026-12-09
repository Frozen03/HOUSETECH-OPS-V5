const fs=require('fs'),path=require('path'),readline=require('readline'),Zip=require('adm-zip');
const source='https://www.fu.gov.si/e_storitve/seznami_davcnih_zavezancev';
const fursZip='https://www.fu.gov.si/fileadmin/prenosi/DURS_zavezanci_';
const viesEndpoint='https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number';
const cacheTtl=30*24*60*60*1000;
const norm=s=>String(s||'').normalize('NFKD').replace(/\p{Diacritic}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
function parse(line,type){line=line.replace(/^\uFEFF/,'');let tax,name,address,scope='',registered=false,group='';
 if(type==='PO'){tax=line.slice(4,12);name=line.slice(42,143);address=line.slice(143,257);scope=line.slice(0,2).trim();registered=line.slice(2,4).includes('*');group=line.slice(260,268).trim();}
 else if(type==='DEJ'){tax=line.slice(0,8);name=line.slice(27,308);address=line.slice(308,422);}
 else{tax=line.slice(2,10);name=line.slice(10,72);address=line.slice(72,182);scope=line.slice(0,2).trim();registered=true;}
 tax=tax.trim();if(!/^\d{8}$/.test(tax)||!name?.trim())return null;
 const vatStatus=!registered?'consumer':scope==='P'||scope==='O'?'atypical':scope?'unverified':'regular-si';
 return {taxId:tax,vatId:(registered?'SI':'')+tax,name:name.trim(),address:address.trim(),country:'SI',vatStatus,vatScope:scope,groupVatId:group,vatEvidence:{source,list:type,checkedAt:new Date().toISOString(),scope,registered},needsVatReview:!!scope&&!['P','O'].includes(scope)};
}
function create(dataDir,options={}){
 const dir=path.join(dataDir,'public-register-cache'),cacheFile=path.join(dataDir,'vat-lookup-cache.json'),pending=new Map();
 const fetchImpl=options.fetch||fetch;
 const readCache=options.read||(()=>{try{return JSON.parse(fs.readFileSync(cacheFile,'utf8'));}catch(e){return {};}});
 const writeCache=options.write||(data=>{fs.mkdirSync(dataDir,{recursive:true});fs.writeFileSync(cacheFile,JSON.stringify(data));});
 function cached(tax){const row=readCache()[tax];if(!row||Date.now()-Number(row.at||0)>cacheTtl)return null;return row.candidate||null;}
 function store(tax,candidate){const all=readCache();all[tax]={at:Date.now(),candidate};writeCache(all);}
 async function ensure(type,timeoutMs){fs.mkdirSync(dir,{recursive:true});const file=path.join(dir,type+'.txt');if(fs.existsSync(file)&&Date.now()-fs.statSync(file).mtimeMs<86400000)return file;if(pending.has(type))return pending.get(type);const work=(async()=>{const res=await fetchImpl(fursZip+type+'.zip',{signal:AbortSignal.timeout(timeoutMs||4000)});if(!res.ok)throw new Error('Register FURS ni dosegljiv. Podatke lahko vneseš ročno.');let size=0,chunks=[];for await(const chunk of res.body){size+=chunk.length;if(size>40000000)throw new Error('Register presega dovoljeno velikost.');chunks.push(chunk);}const zip=new Zip(Buffer.concat(chunks)),entry=zip.getEntries().find(e=>!e.isDirectory&&e.entryName.toLowerCase().endsWith('.txt'));if(!entry||entry.header.size>250000000)throw new Error('Nepričakovana oblika registra FURS.');const bytes=entry.getData();fs.writeFileSync(file+'.tmp',bytes);fs.renameSync(file+'.tmp',file);return file;})();pending.set(type,work);try{return await work;}finally{pending.delete(type);}}
 async function scan(type,match,limit=12,timeoutMs){const file=await ensure(type,timeoutMs),rows=[];const input=fs.createReadStream(file,{encoding:'utf8'}),lines=readline.createInterface({input,crlfDelay:Infinity});try{for await(const line of lines){const r=parse(line,type);if(r&&match(r)){rows.push(r);if(rows.length>=limit)break;}}}finally{lines.close();input.destroy();}return rows;}
 async function vies(tax){const res=await fetchImpl(viesEndpoint,{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},body:JSON.stringify({countryCode:'SI',vatNumber:tax}),signal:AbortSignal.timeout(4000)});if(!res.ok)throw new Error('VIES ni dosegljiv.');const data=await res.json();if(!data||data.valid!==true&&data.valid!==false)throw new Error('VIES ni vrnil odgovora.');const address=String(data.address||'').split(/\n/).map(s=>s.trim()).filter(Boolean);return {taxId:tax,vatId:'SI'+tax,name:String(data.name||'').trim(),address:address[0]||'',post:address.slice(1).join(' '),country:'SI',vatStatus:data.valid?'regular-si':'unverified',vatEvidence:{source:'VIES',endpoint:viesEndpoint,checkedAt:new Date().toISOString(),valid:!!data.valid},needsVatReview:false};}
 async function lookup(query){const q=String(query||'').trim(),tax=q.replace(/^SI\s*/i,'').replace(/\s/g,''),exact=/^\d{8}$/.test(tax),name=norm(q);if(!exact&&name.length<4)throw new Error('Vpiši davčno številko ali vsaj 4 znake naziva.');
  if(exact){const hit=cached(tax);if(hit)return {candidates:[hit],source:'Predpomnilnik',endpoint:'vat-lookup-cache.json',exact:true,cached:true,ambiguous:false};
   let fursSlow='Celoten seznam FURS ni v lokalnem predpomnilniku, zato prenos zip datoteke ni sprožen.';
   const localPo=path.join(dir,'PO.txt');
   if(fs.existsSync(localPo)){try{const po=await scan('PO',r=>r.taxId===tax,1,4000);if(po[0]){store(tax,po[0]);return {candidates:[po[0]],source,endpoint:fursZip+'PO.zip',exact:true,cached:false,ambiguous:false};}fursSlow='Davčna številka ni v lokalnem seznamu FURS.';}catch(e){fursSlow=e.message;}}
   try{const row=await vies(tax);store(tax,row);return {candidates:row.name||row.vatStatus? [row]:[],source:'VIES',endpoint:viesEndpoint,exact:true,cached:false,ambiguous:false,note:fursSlow||'FURS seznam je prepočasen, zato je uporabljen VIES.'};}catch(e){return {candidates:[],source:'VIES',endpoint:viesEndpoint,exact:true,cached:false,ambiguous:true,note:(fursSlow?fursSlow+' ':'')+e.message};}
  }
  const matches=r=>norm(r.name).includes(name);const po=await scan('PO',matches),dej=await scan('DEJ',matches),selected=new Map([...po,...dej].map(r=>[r.taxId,r]));if(dej.length){const ids=new Set(dej.map(r=>r.taxId));for(const r of await scan('FO',r=>ids.has(r.taxId),12)){const d=selected.get(r.taxId);selected.set(r.taxId,{...d,...r,name:d.name,address:d.address});}}const candidates=[...selected.values()].slice(0,12);return {candidates,source,endpoint:fursZip+'PO.zip',exact,ambiguous:candidates.length!==1};}
 return {lookup,viesEndpoint,fursZip};
}
module.exports={create,parse,norm,viesEndpoint,fursZip};
