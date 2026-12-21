const fs=require('fs'),path=require('path'),crypto=require('crypto');
function safeUploadPath(raw, uploadsRoot){
 const value=String(raw??'').split('?')[0].split('#')[0];
 if(value.includes('\\')||value.includes('\0'))return null;
 let decoded;
 try{decoded=decodeURIComponent(value);}catch{return null;}
 let again;
 try{again=decodeURIComponent(decoded);}catch{return null;}
 if(again!==decoded)return null;
 if(!decoded.startsWith('/'))decoded='/'+decoded;
 if(decoded.includes('\\')||decoded.includes('\0')||decoded.includes('..'))return null;
 const normalized=path.posix.normalize(decoded);
 if(!normalized.startsWith('/')||normalized.includes('..')||normalized.includes('\\')||normalized.includes('\0'))return null;
 if(normalized.split('/').some(part=>part==='..'))return null;
 const relative=normalized.replace(/^\/+/, '');
 if(!relative||relative==='.')return null;
 const rooted=path.posix.normalize('/uploads/'+relative);
 if(!rooted.startsWith('/uploads/'))return null;
 if(uploadsRoot){
  const root=path.resolve(uploadsRoot),local=path.resolve(root,relative);
  const fromRoot=path.relative(root,local);
  // Input is a URL and may never contain a backslash. path.relative returns
  // native separators even for a normal nested download on Windows.
  if(!fromRoot||fromRoot.startsWith('..')||path.isAbsolute(fromRoot)||fromRoot.includes('\0'))return null;
  if(fromRoot.split(path.sep).join('/')!==relative||relative.includes(':'))return null;
 }
 return '/'+relative;
}
function create({dataDir,readJSON,writeJSON,mutate}){
 const personal=require('./onedrive-personal').create({dataDir,writeJSON,mutate});
 const driveId=()=>personal.driveId()||process.env.ONEDRIVE_DRIVE_ID;
 const indexFile=path.join(dataDir,'onedrive-index.json');let index=fs.existsSync(indexFile)?JSON.parse(fs.readFileSync(indexFile,'utf8')):{},token=null,expires=0;
 const configured=()=>personal.status().personalConnected||!!(process.env.ONEDRIVE_CLIENT_ID&&process.env.ONEDRIVE_DRIVE_ID&&(process.env.ONEDRIVE_REFRESH_TOKEN||process.env.ONEDRIVE_CLIENT_SECRET));
 const folders=new Map();
 let connectedFolders=()=>[],saveConnectedFolders=()=>{};
 const inbound=require('./onedrive-inbound')(access,driveId);
 async function pdfDestination(type){
  const all=connectedFolders(),explicit=all.filter(f=>Array.isArray(f.outputTypes)&&f.outputTypes.includes(type)),matches=explicit.length?explicit:all.filter(f=>f.outputTypes==null&&f.purpose==='issued'&&type==='invoice');
  if(matches.length!==1)throw new Error(matches.length?'Za to vrsto PDF-ja je določenih več map. V Uvoz in AI izberi eno ciljno mapo.':'Za to vrsto dokumenta ni določena ciljna mapa PDF. Določi jo v Uvoz in AI.');
  const folder=matches[0];if(!folder.remote?.driveId||!folder.remote?.itemId){folder.remote=await inbound.resolveFolder(folder.link);saveConnectedFolders();}
  return {folderId:folder.id,name:folder.name,driveId:folder.remote.driveId,itemId:folder.remote.itemId};
 }
 async function access(){const delegated=await personal.access();if(delegated)return delegated;if(token&&Date.now()<expires)return token;
  const body=new URLSearchParams({client_id:process.env.ONEDRIVE_CLIENT_ID,client_secret:process.env.ONEDRIVE_CLIENT_SECRET||'',grant_type:process.env.ONEDRIVE_REFRESH_TOKEN?'refresh_token':'client_credentials'});
  if(process.env.ONEDRIVE_REFRESH_TOKEN){body.set('refresh_token',process.env.ONEDRIVE_REFRESH_TOKEN);body.set('scope','offline_access Files.ReadWrite');}else body.set('scope','https://graph.microsoft.com/.default');
  const response=await fetch('https://login.microsoftonline.com/'+encodeURIComponent(process.env.ONEDRIVE_TENANT_ID||'common')+'/oauth2/v2.0/token',{method:'POST',body,signal:AbortSignal.timeout(20000)});
  if(!response.ok)throw new Error('OneDrive prijava ni uspela ('+response.status+').');const data=await response.json();token=data.access_token;expires=Date.now()+(data.expires_in-120)*1000;
  // Refresh tokens are held in environment/secret manager; never return them to clients.
  return token;
 }
 async function ensureFolders(parts){let parent='root',prefix=[];const base='https://graph.microsoft.com/v1.0/drives/'+encodeURIComponent(driveId());
  for(const name of parts.filter(Boolean)){if(name==='.'||name==='..')throw new Error('Neveljavna mapa OneDrive.');prefix.push(name);const key=prefix.join('/');if(folders.has(key)){parent=folders.get(key);continue;}
   const url=base+'/root:/'+prefix.map(encodeURIComponent).join('/');let response=await fetch(url,{headers:{Authorization:'Bearer '+await access()},signal:AbortSignal.timeout(20000)});
   if(response.status===404){response=await fetch(base+(parent==='root'?'/root':'/items/'+encodeURIComponent(parent))+'/children',{method:'POST',headers:{Authorization:'Bearer '+await access(),'Content-Type':'application/json'},body:JSON.stringify({name,folder:{},'@microsoft.graph.conflictBehavior':'fail'}),signal:AbortSignal.timeout(20000)});if(response.status===409)response=await fetch(url,{headers:{Authorization:'Bearer '+await access()},signal:AbortSignal.timeout(20000)});}
   if(!response.ok)throw new Error('OneDrive mape ni mogoče pripraviti ('+response.status+').');const folder=await response.json();if(!folder.folder)throw new Error('Pot OneDrive ni mapa.');parent=folder.id;folders.set(key,parent);
  }
 }
 async function archive(file,{folderParts,destination}={}){if(!configured())return null;
  const key=path.relative(path.join(dataDir,'uploads'),file.path).replace(/\\/g,'/');if(key.startsWith('../')||path.isAbsolute(key))throw new Error('Neveljavna pot datoteke.');
  const hash=crypto.createHash('sha256').update(fs.readFileSync(file.path)).digest('hex');
  if(destination){
   const filename=String(file.originalname||file.filename||'');if(!filename||/[<>:"/\\|?*\x00-\x1f]/.test(filename)||!destination.driveId||!destination.itemId)throw new Error('Neveljavna ciljna mapa ali ime PDF.');
   const remoteKey='linked:'+destination.driveId+':'+destination.itemId+'/'+filename;if(index[key]?.hash===hash&&index[key]?.remoteKey===remoteKey)return index[key];
   const response=await fetch('https://graph.microsoft.com/v1.0/drives/'+encodeURIComponent(destination.driveId)+'/items/'+encodeURIComponent(destination.itemId)+':/'+encodeURIComponent(filename)+':/content',{method:'PUT',headers:{Authorization:'Bearer '+await access(),'Content-Type':file.mimetype||'application/pdf'},body:fs.readFileSync(file.path),signal:AbortSignal.timeout(120000)});
   if(!response.ok)throw new Error('PDF ni shranjen v povezano OneDrive mapo ('+response.status+').');
   const item=await response.json();if(!item.id)throw new Error('OneDrive ni potrdil zapisa PDF.');
   const entry={id:item.id,webUrl:item.webUrl||'',remoteKey,driveId:destination.driveId,name:filename,size:file.size,mime:file.mimetype,hash,etag:item.eTag,archivedAt:Date.now()};index[key]=entry;writeJSON(indexFile,index);
   const folder=connectedFolders().find(f=>f.id===destination.folderId);if(folder){const listed={id:item.id,driveId:destination.driveId,name:filename,path:filename,size:file.size,etag:item.eTag||'',webUrl:item.webUrl||'',mime:file.mimetype},at=folder.files.findIndex(f=>f.id===item.id||f.path===filename);if(at>=0)folder.files[at]=listed;else folder.files.push(listed);saveConnectedFolders();}
   return entry;
  }
  const folder=(process.env.ONEDRIVE_FOLDER||'HOUSETECH').replace(/^\/+|\/+$/g,''),remoteKey=folderParts?folderParts.join('/'):key,target=(folder+'/'+remoteKey).split('/').map(encodeURIComponent).join('/');if(folderParts?.some(p=>!p||p==='.'||p==='..'||/[\\/]/.test(p)))throw new Error('Neveljavna ciljna mapa PDF.');if(index[key]?.hash===hash&&index[key]?.remoteKey===remoteKey)return index[key];
  await ensureFolders((folder+'/'+path.posix.dirname(remoteKey)).split('/').filter(p=>p!=='.'));
  const response=await fetch('https://graph.microsoft.com/v1.0/drives/'+encodeURIComponent(driveId())+'/root:/'+target+':/content',{method:'PUT',headers:{Authorization:'Bearer '+await access(),'Content-Type':'application/octet-stream'},body:fs.readFileSync(file.path),signal:AbortSignal.timeout(120000)});
  if(!response.ok)throw new Error('OneDrive zapis ni uspel ('+response.status+').');const item=await response.json();
  index[key]={id:item.id,webUrl:item.webUrl||'',remoteKey,driveId:driveId(),name:file.originalname||file.filename,size:file.size,mime:file.mimetype,hash,etag:item.eTag,archivedAt:Date.now()};writeJSON(indexFile,index);return index[key];
 }
 async function serve(req,res,next){const safe=safeUploadPath(req.url||req.path,path.join(dataDir,'uploads'));if(!safe)return res.sendStatus(404);const key=safe.slice(1);const root=path.resolve(dataDir,'uploads'),local=path.resolve(root,key);const fromRoot=path.relative(root,local);if(!fromRoot||fromRoot.startsWith('..')||path.isAbsolute(fromRoot)||fromRoot.includes('\0'))return res.sendStatus(404);
  if(fs.existsSync(local)||!index[key])return next();
  try{const item=index[key],response=await fetch('https://graph.microsoft.com/v1.0/drives/'+encodeURIComponent(item.driveId)+'/items/'+encodeURIComponent(item.id)+'/content',{headers:{Authorization:'Bearer '+await access()},signal:AbortSignal.timeout(120000)});if(!response.ok)throw new Error('OneDrive datoteka ni dostopna.');const bytes=Buffer.from(await response.arrayBuffer());if(item.hash&&crypto.createHash('sha256').update(bytes).digest('hex')!==item.hash)throw new Error('Izvorna datoteka v OneDrive se je spremenila. Obnovi pravilno različico priloge.');res.type(item.mime||'application/octet-stream');res.send(bytes);}catch(e){res.status(503).json({error:e.message});}
 }
 async function archiveExisting(){let count=0;async function walk(dir){for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const full=path.join(dir,entry.name);if(entry.isDirectory()){if(entry.name!=='generated')await walk(full);}else{await archive({path:full,filename:entry.name,originalname:entry.name,size:fs.statSync(full).size,mimetype:'application/octet-stream'});count++;}}}if(!configured())throw new Error('OneDrive ni nastavljen.');await walk(path.join(dataDir,'uploads'));return {archived:count};}
 function linkExisting(file,remote){
  const key=path.relative(path.join(dataDir,'uploads'),file.path).replace(/\\/g,'/');if(key.startsWith('../')||path.isAbsolute(key)||!remote?.driveId||!remote?.itemId)throw new Error('Neveljavna povezava izvorne priloge.');
  index[key]={id:remote.itemId,driveId:remote.driveId,name:file.originalname,size:fs.statSync(file.path).size,mime:file.mimetype||'application/octet-stream',hash:crypto.createHash('sha256').update(fs.readFileSync(file.path)).digest('hex'),etag:remote.etag||'',archivedAt:Date.now(),source:'existing-onedrive'};writeJSON(indexFile,index);
 }
 return {archive,archiveExisting,serve,linkExisting,personal,...inbound,pdfDestination,setConnectedFolders:(provider,save)=>{connectedFolders=provider;saveConnectedFolders=save;},status:()=>({configured:configured(),...personal.status(),archivedFiles:Object.keys(index).length,mode:'onedrive-with-local-mirror'})};
}
module.exports={create,safeUploadPath};
