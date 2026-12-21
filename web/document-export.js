(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.HTDocumentExport=api;})(typeof globalThis==='undefined'?this:globalThis,function(){
 'use strict';
 const max=24*1024*1024,table=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
 function crc32(bytes){let c=0xffffffff;for(const byte of bytes)c=table[(c^byte)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
 function zip(files){
  if(!files.length||files.length>20)throw new Error('Izberi od 1 do 20 dokumentov.');
  let offset=0,centralSize=0;const local=[],central=[],used=new Set();
  for(const file of files){
   const name=String(file.name),bytes=file.bytes;if(!(bytes instanceof Uint8Array)||!name||/[\\/:*?"<>|\x00-\x1f]/.test(name)||used.has(name.toLowerCase()))throw new Error('Neveljavno ali podvojeno ime dokumenta: '+name);
   used.add(name.toLowerCase());const n=new TextEncoder().encode(name);if(n.length>255||offset+bytes.length>max)throw new Error('ZIP presega 24 MB. Izberi krajše obdobje.');
   const crc=crc32(bytes),l=new Uint8Array(30),c=new Uint8Array(46),lv=new DataView(l.buffer),cv=new DataView(c.buffer);
   lv.setUint32(0,0x04034b50,true);lv.setUint16(4,20,true);lv.setUint16(6,0x800,true);lv.setUint32(14,crc,true);lv.setUint32(18,bytes.length,true);lv.setUint32(22,bytes.length,true);lv.setUint16(26,n.length,true);
   cv.setUint32(0,0x02014b50,true);cv.setUint16(4,20,true);cv.setUint16(6,20,true);cv.setUint16(8,0x800,true);cv.setUint32(16,crc,true);cv.setUint32(20,bytes.length,true);cv.setUint32(24,bytes.length,true);cv.setUint16(28,n.length,true);cv.setUint32(42,offset,true);
   local.push(l,n,bytes);central.push(c,n);offset+=l.length+n.length+bytes.length;centralSize+=c.length+n.length;
  }
  const end=new Uint8Array(22),v=new DataView(end.buffer);v.setUint32(0,0x06054b50,true);v.setUint16(8,files.length,true);v.setUint16(10,files.length,true);v.setUint32(12,centralSize,true);v.setUint32(16,offset,true);
  return new Blob([...local,...central,end],{type:'application/zip'});
 }
 function save(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}

 async function downloadDocuments(api,filters,format,progress){
  const {from,to}=filters;
  if(!from||!to||from>to)throw Error('Izberi začetni in končni datum. Začetek mora biti pred koncem obdobja ali na isti dan.');
  const filename='Dokumenti-'+from+'-'+to;
  if(format==='xlsx'){
   progress('Pripravljam Excel …');
   const workbook=await api.download('/finance/v5/exports/excel',filters);
   await checkWorkbook(workbook);
   save(workbook,filename+'.xlsx');
   progress('Excel je pripravljen.');
   return;
  }
  const {documents,exportId}=await api.fetchJSON('/finance/v5/exports/documents',{method:'POST',body:filters});
  const report=completed=>api.fetchJSON('/finance/v5/exports/'+encodeURIComponent(exportId)+'/result',{method:'POST',body:{completed}});
  try{
   if(!documents.length)throw Error('Ni dokumentov v izbranem obdobju.');
   const files=[];
   let total=0;
   for(const [i,d] of documents.entries()){
    progress('Pripravljam PDF '+(i+1)+' / '+documents.length);
    const blob=await api.download('/finance/docs/'+encodeURIComponent(d.id)+'/pdf');
    total+=blob.size;
    if(total>max)throw Error('ZIP presega 24 MB. Izberi krajše obdobje.');
    const bytes=new Uint8Array(await blob.arrayBuffer());
    if(new TextDecoder().decode(bytes.subarray(0,5))!=='%PDF-')throw Error('Dokument ni PDF · '+d.name);
    files.push({name:d.name,bytes});
   }
   save(zip(files),filename+'.zip');
  }catch(error){await report(false).catch(()=>{});throw error;}
  try{await report(true);progress('Izvoz pripravljen · '+documents.length+' PDF');}
  catch{progress('ZIP je pripravljen. Dogodka ni bilo mogoče shraniti.');}
 }
 async function checkWorkbook(blob){
  if(!blob?.size||await blob.slice(0,2).text()!=='PK')throw Error('Prenos ne vsebuje veljavnega dokumenta Excel.');
 }
 return {zip,save,downloadDocuments,checkWorkbook};
});
