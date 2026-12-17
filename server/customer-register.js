const fs=require('fs'),path=require('path'),readline=require('readline'),Zip=require('adm-zip');
const source='https://www.fu.gov.si/e_storitve/seznami_davcnih_zavezancev';
const fursZip='https://www.fu.gov.si/fileadmin/prenosi/DURS_zavezanci_';
const viesEndpoint='https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number';
const cacheTtl=30*24*60*60*1000;
const freshMs=24*60*60*1000;
const indexVersion=1;
const lists=['PO','DEJ','FO'];
const preparing='Register FURS se pripravlja, poskusi čez minuto ali vpiši davčno številko.';
const legalSuffixes=['d o o','s p','d d','k d'];
const norm=s=>String(s||'').normalize('NFKD').replace(/\p{Diacritic}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
function stripLegal(value){
 let name=norm(value);
 let changed=true;
 while(changed){
  changed=false;
  for(const suffix of legalSuffixes){
   if(name===suffix){name='';changed=true;break;}
   if(name.endsWith(' '+suffix)){name=name.slice(0,-(suffix.length+1)).trim();changed=true;break;}
  }
 }
 return name;
}
function parse(line,type){line=line.replace(/^\uFEFF/,'');let tax,name,address,scope='',registered=false,group='';
 if(type==='PO'){tax=line.slice(4,12);name=line.slice(42,143);address=line.slice(143,257);scope=line.slice(0,2).trim();registered=line.slice(2,4).includes('*');group=line.slice(260,268).trim();}
 else if(type==='DEJ'){tax=line.slice(0,8);name=line.slice(27,308);address=line.slice(308,422);}
 else{tax=line.slice(2,10);name=line.slice(10,72);address=line.slice(72,182);scope=line.slice(0,2).trim();registered=true;}
 tax=tax.trim();if(!/^\d{8}$/.test(tax)||!name?.trim())return null;
 const vatStatus=!registered?'consumer':scope==='P'||scope==='O'?'atypical':scope?'unverified':'regular-si';
 return {taxId:tax,vatId:(registered?'SI':'')+tax,name:name.trim(),address:address.trim(),country:'SI',vatStatus,vatScope:scope,groupVatId:group,vatEvidence:{source,list:type,checkedAt:new Date().toISOString(),scope,registered},needsVatReview:!!scope&&!['P','O'].includes(scope)};
}
function present(row){
 return {taxId:row.taxId,vatId:row.vatId,name:row.name,address:row.address,country:row.country||'SI',vatStatus:row.vatStatus,vatScope:row.vatScope||'',groupVatId:row.groupVatId||'',needsVatReview:!!row.needsVatReview,vatEvidence:row.vatEvidence};
}
function activeVat(row){return row.vatStatus==='regular-si'||row.vatStatus==='atypical';}
function orderedPrefixes(nameTokens,queryTokens){
 let at=0;
 for(const token of queryTokens){
  let found=false;
  while(at<nameTokens.length){const next=nameTokens[at++];if(next.startsWith(token)){found=true;break;}}
  if(!found)return false;
 }
 return queryTokens.length>0;
}
function allTokens(nameTokens,queryTokens){
 const used=new Set();
 return queryTokens.every(token=>nameTokens.some((name,index)=>!used.has(index)&&name.startsWith(token)&&used.add(index)));
}
function score(row,name,tokens){
 if(row.norm===name)return 1;
 if(orderedPrefixes(row.tokens,tokens))return 2;
 if(allTokens(row.tokens,tokens))return 3;
 if(tokens.some(token=>row.tokens.some(nameToken=>nameToken.startsWith(token))))return 4;
 return 0;
}
function create(dataDir,options={}){
 const dir=path.join(dataDir,'public-register-cache'),cacheFile=path.join(dataDir,'vat-lookup-cache.json'),indexFile=path.join(dir,'furs-index.ndjson');
 const fetchImpl=options.fetch||fetch;
 const now=options.now||Date.now;
 const readCache=options.read||(()=>{try{return JSON.parse(fs.readFileSync(cacheFile,'utf8'));}catch(e){return {};}});
 const writeCache=options.write||(data=>{fs.mkdirSync(dataDir,{recursive:true});fs.writeFileSync(cacheFile,JSON.stringify(data));});
 let memory=null,loading=null,started=false,repairing=false,tail=Promise.resolve();
 const enqueue=fn=>{const run=tail.then(fn,fn);tail=run.then(()=>undefined,()=>undefined);return run;};
 function cached(tax){const row=readCache()[tax];if(!row||now()-Number(row.at||0)>cacheTtl)return null;return row.candidate||null;}
 function store(tax,candidate){const all=readCache();all[tax]={at:now(),candidate};writeCache(all);}
 function shape(row){const cleaned=stripLegal(row.name);return {...row,norm:cleaned,tokens:cleaned?cleaned.split(' ').filter(Boolean):[]};}
 function indexFrom(records,updatedAt){
  const prefix=new Map();
  const sorted=[];
  for(const row of records.values()){
   sorted.push(row.taxId);
   for(const token of row.tokens||[]){
    const key=token.slice(0,3);if(!key)continue;
    const list=prefix.get(key);if(list)list.push(row.taxId);else prefix.set(key,[row.taxId]);
   }
  }
  sorted.sort();
  return {version:indexVersion,updatedAt,count:records.size,byTax:records,prefix,sorted};
 }
 function scheduleRebuild(){if(repairing)return tail;repairing=true;return enqueue(async()=>{try{await build();}finally{repairing=false;}});}
 async function readIndex(){
  if(!fs.existsSync(indexFile))return null;
  const records=new Map();
  let header=null;
  const input=fs.createReadStream(indexFile,{encoding:'utf8'});
  const lines=readline.createInterface({input,crlfDelay:Infinity});
  try{
   for await(const line of lines){
    if(!line)continue;
    const row=JSON.parse(line);
    if(!header){
     if(row.version!==indexVersion||!Number.isInteger(row.count)||typeof row.updatedAt!=='string')throw new Error('corrupt');
     header=row;continue;
    }
    if(!/^\d{8}$/.test(String(row.taxId||''))||!Array.isArray(row.tokens))throw new Error('corrupt');
    records.set(row.taxId,row);
   }
  }finally{lines.close();input.destroy();}
  if(!header||records.size!==header.count)throw new Error('partial');
  return indexFrom(records,header.updatedAt);
 }
 function loadIndex(){
  if(memory)return Promise.resolve(memory);
  if(loading)return loading;
  if(!fs.existsSync(indexFile))return Promise.resolve(null);
  loading=readIndex().then(idx=>{memory=idx;return idx;}).catch(()=>{memory=null;scheduleRebuild();return null;}).finally(()=>{loading=null;});
  return loading;
 }
 async function writeIndex(records,updatedAt){
  fs.mkdirSync(dir,{recursive:true});
  const tmp=indexFile+'.tmp';
  const out=fs.createWriteStream(tmp);
  const rows=records.values();
  try{
   await new Promise((resolve,reject)=>{
    let settled=false,header=true;
    const fail=error=>{if(settled)return;settled=true;reject(error);};
    out.on('error',fail);
    const pump=()=>{
     if(settled)return;
     while(true){
      let chunk;
      if(header){header=false;chunk=JSON.stringify({version:indexVersion,updatedAt,count:records.size})+'\n';}
      else{const next=rows.next();if(next.done){out.end();return;}chunk=JSON.stringify(next.value)+'\n';}
      if(!out.write(chunk)){out.once('drain',pump);return;}
     }
    };
    out.on('finish',()=>{if(!settled){settled=true;resolve();}});
    pump();
   });
   fs.renameSync(tmp,indexFile);
  }catch(error){out.destroy();fs.rmSync(tmp,{force:true});throw error;}
 }
 async function readList(type,records){
  const file=path.join(dir,type+'.txt');
  if(!fs.existsSync(file))return;
  const input=fs.createReadStream(file,{encoding:'utf8'});
  const lines=readline.createInterface({input,crlfDelay:Infinity});
  try{
   for await(const line of lines){
    const row=parse(line,type);if(!row)continue;
    const shaped=shape(row);
    if(type==='DEJ'){if(!records.has(row.taxId))records.set(row.taxId,shaped);continue;}
    if(type==='FO'&&records.has(row.taxId)){
     const prev=records.get(row.taxId);
     records.set(row.taxId,{...shaped,name:prev.name,address:prev.address,norm:prev.norm,tokens:prev.tokens});
     continue;
    }
    records.set(row.taxId,shaped);
   }
  }finally{lines.close();input.destroy();}
 }
 async function build(){
  const records=new Map();
  for(const type of lists)await readList(type,records);
  if(!records.size&&!lists.some(type=>fs.existsSync(path.join(dir,type+'.txt')))){memory=null;return null;}
  const updatedAt=new Date(now()).toISOString();
  await writeIndex(records,updatedAt);
  memory=indexFrom(records,updatedAt);
  return memory;
 }
 async function downloadType(type){
  fs.mkdirSync(dir,{recursive:true});
  const file=path.join(dir,type+'.txt');
  if(fs.existsSync(file)&&now()-fs.statSync(file).mtimeMs<freshMs)return file;
  const timeout=options.timeout||120000;
  const res=await fetchImpl(fursZip+type+'.zip',{signal:AbortSignal.timeout(timeout)});
  if(!res.ok)throw new Error('Register FURS ni dosegljiv. Podatke lahko vneseš ročno.');
  let size=0;const chunks=[];
  for await(const chunk of res.body){
   const buf=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);
   size+=buf.length;if(size>40000000)throw new Error('Register presega dovoljeno velikost.');
   chunks.push(buf);
  }
  const zip=new Zip(Buffer.concat(chunks));
  const entry=zip.getEntries().find(item=>!item.isDirectory&&item.entryName.toLowerCase().endsWith('.txt'));
  if(!entry||entry.header.size>250000000)throw new Error('Nepričakovana oblika registra FURS.');
  const tmp=file+'.tmp';
  fs.writeFileSync(tmp,entry.getData());
  fs.renameSync(tmp,file);
  return file;
 }
 function sourcesNewer(){
  if(!fs.existsSync(indexFile))return true;
  const built=fs.statSync(indexFile).mtimeMs;
  return lists.some(type=>{const file=path.join(dir,type+'.txt');return fs.existsSync(file)&&fs.statSync(file).mtimeMs>built;});
 }
 async function syncBody(){
  const errors=[];
  for(const type of lists){try{await downloadType(type);}catch(error){errors.push(error);}}
  if(sourcesNewer()||!memory)await build();
  if(errors.length)throw errors[0];
 }
 function syncNow(){return enqueue(syncBody);}
 function start(){
  if(started)return;
  started=true;
  let retry=options.retryMs||15000;
  const retryStart=retry,retryMax=options.retryMax||15*60*1000;
  const arm=(ms,fn)=>{const timer=setTimeout(fn,ms);timer.unref?.();};
  const run=async()=>{
   try{await syncNow();retry=retryStart;arm(options.interval||freshMs,run);}
   catch(error){if(!options.silent)console.error('Register FURS se ni osvežil:',error&&error.message||error);arm(retry,run);retry=Math.min(retry*2,retryMax);}
  };
  arm(options.delay??4000,run);
 }
 function status(){
  if(memory)return {ready:true,updatedAt:memory.updatedAt,count:memory.count};
  try{
   const fd=fs.openSync(indexFile,'r'),buf=Buffer.alloc(8192),n=fs.readSync(fd,buf,0,buf.length,0);
   fs.closeSync(fd);
   const header=JSON.parse(buf.slice(0,n).toString('utf8').split(/\n/,1)[0]);
   if(header.version!==indexVersion||!Number.isInteger(header.count))throw new Error('corrupt');
   return {ready:true,updatedAt:header.updatedAt||null,count:header.count};
  }catch(e){return {ready:false,updatedAt:null,count:0};}
 }
 function indexing(exact){return {candidates:[],source,endpoint:fursZip+'PO.zip',exact:!!exact,cached:false,ambiguous:true,indexing:true,note:preparing};}
 function ranked(rows){return {candidates:rows,source,endpoint:fursZip+'PO.zip',exact:false,cached:false,ambiguous:rows.length!==1,indexing:false,note:rows.length?'':'Ni zadetka v registru FURS.'};}
 function searchName(idx,name,tokens){
  const ids=new Set();
  for(const token of tokens){const list=idx.prefix.get(token.slice(0,3));if(list)for(const id of list)ids.add(id);}
  const found=[];
  for(const id of ids){const row=idx.byTax.get(id);const rank=row?score(row,name,tokens):0;if(rank)found.push({row,rank});}
  found.sort((a,b)=>a.rank-b.rank||Number(activeVat(b.row))-Number(activeVat(a.row))||a.row.name.localeCompare(b.row.name,'sl')||a.row.taxId.localeCompare(b.row.taxId));
  return found.slice(0,12).map(item=>present(item.row));
 }
 function searchPrefix(idx,prefix){
  const ids=idx.sorted;
  let lo=0,hi=ids.length;
  while(lo<hi){const mid=(lo+hi)>>1;if(ids[mid]<prefix)lo=mid+1;else hi=mid;}
  const found=[];
  for(let i=lo;i<ids.length&&ids[i].startsWith(prefix);i++){const row=idx.byTax.get(ids[i]);if(row)found.push(row);}
  found.sort((a,b)=>Number(activeVat(b))-Number(activeVat(a))||a.taxId.localeCompare(b.taxId));
  return found.slice(0,12).map(present);
 }
 async function vies(tax){
  const res=await fetchImpl(viesEndpoint,{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},body:JSON.stringify({countryCode:'SI',vatNumber:tax}),signal:AbortSignal.timeout(4000)});
  if(!res.ok)throw new Error('VIES ni dosegljiv.');
  const data=await res.json();
  if(!data||data.valid!==true&&data.valid!==false)throw new Error('VIES ni vrnil odgovora.');
  const address=String(data.address||'').split(/\n/).map(item=>item.trim()).filter(Boolean);
  return {taxId:tax,vatId:'SI'+tax,name:String(data.name||'').trim(),address:address[0]||'',post:address.slice(1).join(' '),country:'SI',vatStatus:data.valid?'regular-si':'unverified',vatEvidence:{source:'VIES',endpoint:viesEndpoint,checkedAt:new Date(now()).toISOString(),valid:!!data.valid},needsVatReview:false};
 }
 function interpret(query){
  const compact=String(query||'').trim().replace(/\s/g,'');
  const tax=compact.replace(/^SI/i,'');
  if((/^\d{8}$/.test(compact)||/^SI\d{8}$/i.test(compact))&&/^\d{8}$/.test(tax))return {kind:'exact',tax};
  if((/^\d{6,7}$/.test(compact)||/^SI\d{6,7}$/i.test(compact))&&/^\d{6,7}$/.test(tax))return {kind:'prefix',tax};
  const name=stripLegal(query);
  if(name.length<3)throw new Error('Vpiši davčno številko ali vsaj 3 znake naziva.');
  return {kind:'name',name,tokens:name.split(' ').filter(Boolean)};
 }
 async function lookup(query){
  const parsed=interpret(query);
  if(parsed.kind==='exact'){
   const hit=cached(parsed.tax);
   if(hit)return {candidates:[hit],source:'Predpomnilnik',endpoint:'vat-lookup-cache.json',exact:true,cached:true,ambiguous:false,indexing:false};
   const idx=await loadIndex();
   if(!idx){
    try{
     const row=await vies(parsed.tax);store(parsed.tax,row);
     return {candidates:(row.name||row.vatStatus)?[row]:[],source:'VIES',endpoint:viesEndpoint,exact:true,cached:false,ambiguous:false,indexing:false,note:'Register FURS še ni pripravljen, zato je uporabljen VIES.'};
    }catch(error){return {candidates:[],source:'VIES',endpoint:viesEndpoint,exact:true,cached:false,ambiguous:true,indexing:false,note:'Register FURS še ni pripravljen. '+error.message};}
   }
   const row=idx.byTax.get(parsed.tax);
   if(!row)return {candidates:[],source,endpoint:fursZip+'PO.zip',exact:true,cached:false,ambiguous:true,indexing:false,note:'Davčna številka ni v registru FURS.'};
   const candidate=present(row);store(parsed.tax,candidate);
   return {candidates:[candidate],source,endpoint:fursZip+'PO.zip',exact:true,cached:false,ambiguous:false,indexing:false};
  }
  const idx=await loadIndex();
  if(!idx)return indexing(false);
  if(parsed.kind==='prefix')return ranked(searchPrefix(idx,parsed.tax));
  return ranked(searchName(idx,parsed.name,parsed.tokens));
 }
 return {lookup,status,start,syncNow,rebuildIndex:()=>enqueue(build),settled:()=>tail,viesEndpoint,fursZip};
}
module.exports={create,parse,norm,stripLegal,viesEndpoint,fursZip};
