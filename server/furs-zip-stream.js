'use strict';
// FURS publishes ordinary ZIP archives. Spool only the compressed response to a
// temporary file, validate its central directory, then inflate one text entry
// incrementally. Never materialize the archive or uncompressed register in RAM.
const fs=require('node:fs');
const {Readable,Transform,Writable}=require('node:stream');
const {pipeline}=require('node:stream/promises');
const {createInflateRaw,crc32}=require('node:zlib');
const {StringDecoder}=require('node:string_decoder');

const MAX_ZIP=40_000_000;
const MAX_TEXT=250_000_000;
const MAX_DIRECTORY=2_000_000;
const MAX_LINE=16_384;
function bad(){return new Error('Nepričakovana ali poškodovana oblika registra FURS.');}
async function readAt(fd,length,position){
 if(!Number.isSafeInteger(length)||!Number.isSafeInteger(position)||length<0||position<0)throw bad();
 const bytes=Buffer.alloc(length);let off=0;
 while(off<length){const {bytesRead}=await fd.read(bytes,off,length-off,position+off);if(!bytesRead)throw bad();off+=bytesRead;}
 return bytes;
}
async function textEntry(file){
 const fd=await fs.promises.open(file,'r');
 try{
  const {size}=await fd.stat();
  if(size<22||size>MAX_ZIP)throw bad();
  const tailSize=Math.min(size,22+65535);
  const tail=await readAt(fd,tailSize,size-tailSize);
  let eocd=-1;
  for(let i=tail.length-22;i>=0;i--){
   if(tail.readUInt32LE(i)===0x06054b50&&i+22+tail.readUInt16LE(i+20)===tail.length){eocd=i;break;}
  }
  if(eocd<0)throw bad();
  const entries=tail.readUInt16LE(eocd+10),directorySize=tail.readUInt32LE(eocd+12),directoryOffset=tail.readUInt32LE(eocd+16);
  if(tail.readUInt16LE(eocd+4)||tail.readUInt16LE(eocd+6)||tail.readUInt16LE(eocd+8)!==entries||
   !entries||entries>1000||directorySize>MAX_DIRECTORY||directoryOffset+directorySize>size-tailSize+eocd)throw bad();
  const dir=await readAt(fd,directorySize,directoryOffset);
  let p=0,entry=null;
  for(let i=0;i<entries;i++){
   if(p+46>dir.length||dir.readUInt32LE(p)!==0x02014b50)throw bad();
   const n=dir.readUInt16LE(p+28),x=dir.readUInt16LE(p+30),c=dir.readUInt16LE(p+32);
   if(p+46+n+x+c>dir.length)throw bad();
   const name=dir.toString('utf8',p+46,p+46+n);
   if(!entry&&/\.txt$/i.test(name)){
    entry={flags:dir.readUInt16LE(p+8),method:dir.readUInt16LE(p+10),crc:dir.readUInt32LE(p+16),
     compressed:dir.readUInt32LE(p+20),uncompressed:dir.readUInt32LE(p+24),offset:dir.readUInt32LE(p+42)};
    if(dir.readUInt16LE(p+34)!==0)throw bad();
   }
   p+=46+n+x+c;
  }
  if(!entry||entry.flags&1||![0,8].includes(entry.method)||entry.compressed>MAX_ZIP||
   entry.uncompressed>MAX_TEXT||entry.offset+30>directoryOffset)throw bad();
  const local=await readAt(fd,30,entry.offset);
  if(local.readUInt32LE(0)!==0x04034b50||local.readUInt16LE(6)&1||local.readUInt16LE(8)!==entry.method)throw bad();
  entry.start=entry.offset+30+local.readUInt16LE(26)+local.readUInt16LE(28);
  if(entry.start+entry.compressed>directoryOffset||entry.method===0&&entry.compressed!==entry.uncompressed)throw bad();
  return entry;
 }finally{await fd.close();}
}
async function downloadArchive(response,file,signal){
 if(!response?.ok||!response.body)throw new Error('Register FURS ni dosegljiv. Podatke lahko vneseš ročno.');
 let size=0;
 const limit=new Transform({transform(chunk,encoding,callback){
  size+=chunk.length;
  callback(size>MAX_ZIP?new Error('Register FURS presega dovoljeno velikost.'):null,chunk);
 }});
 await pipeline(Readable.from(response.body),limit,fs.createWriteStream(file,{flags:'wx',mode:0o600}),{signal});
}
async function scanArchive(file,onLine,signal){
 const entry=await textEntry(file);
 let size=0,crc=0,carry='';
 const decoder=new StringDecoder('utf8');
 function consume(text,finish=false){
  const joined=carry+text;let start=0,end;
  while((end=joined.indexOf('\n',start))!==-1){
   if(end-start>MAX_LINE)throw bad();
   onLine(joined.slice(start,end).replace(/\r$/,''));start=end+1;
  }
  carry=joined.slice(start);
  if(carry.length>MAX_LINE)throw bad();
  if(finish&&carry){onLine(carry.replace(/\r$/,''));carry='';}
 }
 const sink=new Writable({write(chunk,encoding,callback){
  try{
   size+=chunk.length;
   if(size>MAX_TEXT||size>entry.uncompressed)throw bad();
   crc=crc32(chunk,crc);
   consume(decoder.write(chunk));
   callback();
  }catch(error){callback(error);}
 },final(callback){
  try{
   consume(decoder.end(),true);
   if(size!==entry.uncompressed||crc!==entry.crc)throw bad();
   callback();
  }catch(error){callback(error);}
 }});
 const input=entry.compressed?fs.createReadStream(file,{start:entry.start,end:entry.start+entry.compressed-1,highWaterMark:64*1024}):Readable.from([]);
 const streams=entry.method===8?[input,createInflateRaw(),sink]:[input,sink];
 await pipeline(...streams,{signal});
}
module.exports={downloadArchive,scanArchive};
