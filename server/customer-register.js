const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {downloadArchive,scanArchive}=require('./furs-zip-stream');
const source='https://www.fu.gov.si/e_storitve/seznami_davcnih_zavezancev';
const fursZip='https://www.fu.gov.si/fileadmin/prenosi/DURS_zavezanci_';
const viesEndpoint='https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number';
const resultLimit=12;
const candidateLimit=48;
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
function compare(a,b){
 return a.rank-b.rank||Number(activeVat(b.row))-Number(activeVat(a.row))||
  a.row.name.localeCompare(b.row.name,'sl')||a.row.taxId.localeCompare(b.row.taxId);
}
function shape(row){
 const cleaned=stripLegal(row.name);
 return {...row,norm:cleaned,tokens:cleaned?cleaned.split(' ').filter(Boolean):[]};
}
function topCandidates(parsed){
 const found=[];
 function rank(row){
  if(parsed.kind==='exact')return row.taxId===parsed.tax?1:0;
  if(parsed.kind==='prefix')return row.taxId.startsWith(parsed.tax)?1:0;
  return score(shape(row),parsed.name,parsed.tokens);
 }
 return {
  add(row){
   const ranked=rank(row);if(!ranked)return;
   const candidate={row,rank:ranked};
   const existing=found.findIndex(x=>x.row.taxId===row.taxId);
   if(existing>=0){if(compare(candidate,found[existing])>=0)return;found.splice(existing,1);}
   if(found.length>=candidateLimit&&compare(candidate,found.at(-1))>=0)return;
   let pos=found.findIndex(other=>compare(candidate,other)<0);
   if(pos<0)pos=found.length;
   found.splice(pos,0,candidate);
   if(found.length>candidateLimit)found.pop();
  },
  items:()=>found
 };
}
function interpret(query){
 const raw=String(query??'').trim();
 if(raw.length>160)throw new Error('Iskalni niz je predolg.');
 const compact=raw.replace(/\s/g,''),tax=compact.replace(/^SI/i,'');
 if(/^(?:SI)?\d{8}$/i.test(compact))return {kind:'exact',tax};
 if(/^(?:SI)?\d{6,7}$/i.test(compact))return {kind:'prefix',tax};
 const name=stripLegal(raw);
 if(name.length<3||/^(?:SI)?\d+$/i.test(compact))throw new Error('Vpiši davčno številko ali vsaj 3 znake naziva.');
 return {kind:'name',name,tokens:name.split(' ').filter(Boolean)};
}
function create(_dataDir,options={}){
 const fetchImpl=options.fetch||fetch,now=options.now||Date.now;
 let busy=false;
 function result(parsed,candidates,note='',sourceName=source,endpoint=fursZip+'PO.zip'){
  return {candidates,source:sourceName,endpoint,exact:parsed.kind==='exact',cached:false,ambiguous:candidates.length!==1,indexing:false,note};
 }
 async function vies(tax,signal){
  const res=await fetchImpl(viesEndpoint,{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},
   body:JSON.stringify({countryCode:'SI',vatNumber:tax}),signal:AbortSignal.any([signal,AbortSignal.timeout(4000)])});
  if(!res.ok)throw new Error('VIES ni dosegljiv.');
  const data=await res.json();
  if(!data||typeof data.valid!=='boolean')throw new Error('VIES ni vrnil veljavnega odgovora.');
  const name=String(data.name||'').trim(),address=String(data.address||'').split(/\n/).map(x=>x.trim()).filter(Boolean);
  if(!data.valid||!name||name==='---')return null;
  // VIES alone does not distinguish an ordinary Slovenian VAT payer from a limited ID.
  return {taxId:tax,vatId:'SI'+tax,name,address:address[0]||'',post:address.slice(1).join(' '),country:'SI',
   vatStatus:'unverified',needsVatReview:true,vatEvidence:{source:'VIES',endpoint:viesEndpoint,checkedAt:new Date(now()).toISOString(),valid:true}};
 }
 async function lookup(query,optionsForLookup={}){
  const parsed=interpret(query);
  if(busy)return result(parsed,[],'Drugo iskanje registra je še v teku. Poskusi čez nekaj trenutkov.');
  busy=true;
  const signal=AbortSignal.any([AbortSignal.timeout(options.timeout||75_000),...(optionsForLookup.signal?[optionsForLookup.signal]:[])]);
  let dir;
  try{
   dir=await fs.promises.mkdtemp(path.join(os.tmpdir(),'ht-furs-query-'));
   const files=new Map(),errors=[];
   const scan=async(type,callback)=>{
    signal.throwIfAborted();
    if(!files.has(type)){
     const file=path.join(dir,type+'.zip');
     const res=await fetchImpl(fursZip+type+'.zip',{signal});
     await downloadArchive(res,file,signal);
     files.set(type,file);
    }
    await scanArchive(files.get(type),line=>{
     const row=parse(line,type);
     if(row)callback(row);
    },signal);
   };
   const shortlist=async(type,also)=>{
    const top=topCandidates(parsed);
    try{
     await scan(type,row=>{top.add(row);also?.(row);});
     return {items:top.items(),ok:true};
    }catch(error){
     if(signal.aborted)throw error;
     errors.push(type);
     return {items:[],ok:false};
    }
   };
   const po=await shortlist('PO');
   if(parsed.kind==='exact'&&po.items.length)return result(parsed,po.items.slice(0,1).map(x=>present(x.row)));
   const dej=await shortlist('DEJ');
   // Only retain VAT rows for the small shortlist, not every taxpayer in FO.
   const chosen=new Map();
   for(const item of [...po.items,...dej.items])if(!chosen.has(item.row.taxId))chosen.set(item.row.taxId,item);
   const vatMatches=new Map();
   const fo=await shortlist('FO',row=>{if(chosen.has(row.taxId))vatMatches.set(row.taxId,row);});
   if(fo.ok){
    for(const [id,item] of chosen){
     // PO already contains authoritative VAT status. DEJ contains the sole trader name.
     if(item.row.vatEvidence?.list!=='DEJ')continue;
     const vat=vatMatches.get(id);
     if(vat)chosen.set(id,{rank:item.rank,row:{...vat,name:item.row.name,address:item.row.address}});
    }
   }else{
    for(const [id,item] of chosen)if(item.row.vatEvidence?.list==='DEJ'){
     chosen.set(id,{rank:item.rank,row:{...item.row,vatStatus:'unverified',needsVatReview:true,vatEvidence:null}});
    }
   }
   for(const item of fo.items)if(!chosen.has(item.row.taxId))chosen.set(item.row.taxId,item);
   const candidates=[...chosen.values()].sort(compare).slice(0,resultLimit).map(item=>present(item.row));
   if(candidates.length)return result(parsed,candidates,errors.length?'Del FURS seznama ni bil dosegljiv. Rezultati so lahko nepopolni.':'');
   if(parsed.kind==='exact'){
    try{
     const alternative=await vies(parsed.tax,signal);
     if(alternative)return result(parsed,[alternative],'VIES potrjuje identifikacijo za DDV; slovenski obseg identifikacije preveri v FURS.', 'VIES',viesEndpoint);
    }catch(error){if(signal.aborted)throw error;}
   }
   return result(parsed,[],errors.length?'Register FURS ni v celoti dosegljiv. Poskusi znova ali vnesi podatke ročno.':'Ni zadetka v registru FURS.');
  }catch(error){
   if(signal.aborted)return result(parsed,[],'Iskanje je bilo prekinjeno ali je trajalo predolgo. Poskusi znova ali vnesi podatke ročno.');
   throw error;
  }finally{
   try{if(dir)await fs.promises.rm(dir,{recursive:true,force:true});}
   finally{busy=false;}
  }
 }
 function status(){return {ready:false,updatedAt:null,count:0};} // No persistent index is maintained.
 return {lookup,status,viesEndpoint,fursZip};
}
module.exports={create,parse,norm,stripLegal,viesEndpoint,fursZip};
