module.exports=function(access){
 async function graph(url){
  const parsed=new URL(url);if(parsed.origin!=='https://graph.microsoft.com'||!parsed.pathname.startsWith('/v1.0/'))throw new Error('Neveljavna povezava Graph.');
  const response=await fetch(url,{headers:{Authorization:'Bearer '+await access()},signal:AbortSignal.timeout(30000)});
  if(!response.ok)throw new Error('OneDrive branje ni uspelo ('+response.status+'). Preveri Microsoft dostop do mape.');return response.json();
 }
 async function listSharedFolder(link){
  if(!process.env.ONEDRIVE_CLIENT_ID||!(process.env.ONEDRIVE_REFRESH_TOKEN||process.env.ONEDRIVE_CLIENT_SECRET))throw new Error('Najprej poveži Microsoft račun z aplikacijo. Sama povezava do mape ne nadomesti prijave.');
  const parsed=new URL(link);if(parsed.protocol!=='https:'||!(parsed.hostname==='1drv.ms'||parsed.hostname==='onedrive.live.com'||parsed.hostname.endsWith('.sharepoint.com')))throw new Error('Vnesi povezavo Deli → Kopiraj povezavo iz OneDrive.');
  const root=await graph('https://graph.microsoft.com/v1.0/shares/'+encodeURIComponent('u!'+Buffer.from(link).toString('base64url'))+'/driveItem');
  const item=root.remoteItem||root,driveId=item.parentReference?.driveId;if(!item.folder||!driveId)throw new Error('Povezava mora voditi do OneDrive mape.');
  const files=[],seen=new Set();let truncated=false,visited=0;
  async function walk(id,prefix,depth){if(depth>5||visited++>100){truncated=true;return;}
   let next='https://graph.microsoft.com/v1.0/drives/'+encodeURIComponent(driveId)+'/items/'+encodeURIComponent(id)+'/children?$top=100';
   while(next){if(seen.has(next)){truncated=true;return;}seen.add(next);const page=await graph(next);
    for(const entry of page.value||[]){if(files.length>=300){truncated=true;return;}if(entry.folder)await walk(entry.id,prefix+entry.name+'/',depth+1);else if(entry.file&&/\.(pdf|xlsx|xls|csv)$/i.test(entry.name))files.push({driveId,id:entry.id,name:entry.name,path:prefix+entry.name,size:Number(entry.size)||0,etag:entry.eTag||'',mime:entry.file.mimeType||''});}
    next=page['@odata.nextLink'];
   }
  }
  await walk(item.id,'',0);return {name:item.name,files,truncated};
 }
 async function download(item,maxBytes=25*1024*1024){
  if(item.size>maxBytes)throw new Error('Datoteka presega 25 MB.');
  const response=await fetch('https://graph.microsoft.com/v1.0/drives/'+encodeURIComponent(item.driveId)+'/items/'+encodeURIComponent(item.id)+'/content',{headers:{Authorization:'Bearer '+await access()},signal:AbortSignal.timeout(120000)});
  if(!response.ok)throw new Error('Prenos OneDrive datoteke ni uspel ('+response.status+').');
  if(Number(response.headers?.get?.('content-length'))>maxBytes)throw new Error('Datoteka presega 25 MB.');
  const chunks=[];let size=0;if(response.body?.getReader){const reader=response.body.getReader();try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>maxBytes)throw new Error('Datoteka presega 25 MB.');chunks.push(Buffer.from(value));}}finally{await reader.cancel().catch(()=>{});}}
  else {const buffer=Buffer.from(await response.arrayBuffer());if(buffer.length>maxBytes)throw new Error('Datoteka presega 25 MB.');chunks.push(buffer);}return Buffer.concat(chunks);
 }
 return {listSharedFolder,download};
};
