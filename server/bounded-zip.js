'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib');
const MiB=1024*1024;
const LIMITS=Object.freeze({archive:12*MiB,entry:8*MiB,total:24*MiB,entries:30,ratio:200});
function fail(message){throw new Error('ZIP: '+message);}
const {Transform}=require('node:stream');
const {pipeline}=require('node:stream/promises');

// Read just the directory records and the local headers. Validate the entire
// directory before opening an output file, including duplicate/overlap checks.
async function directory(fd,allowed){
 const {size:length}=await fd.stat();
 if(length>LIMITS.archive||length<22)fail('neveljavna velikost arhiva.');
 async function read(pos,len){
  const buf=Buffer.alloc(len);
  let offset=0;
  while(offset<len){
   const {bytesRead}=await fd.read(buf,offset,len-offset,pos+offset);
   if(!bytesRead)fail('nepopoln arhiv.');
   offset+=bytesRead;
  }
  return buf;
 }
 const base=Math.max(0,length-65557),tail=await read(base,length-base);
 let e=-1;
 for(let i=tail.length-22;i>=0;i--){
  if(tail.readUInt32LE(i)===0x06054b50&&i+22+tail.readUInt16LE(i+20)===tail.length){e=i;break;}
 }
 if(e<0)fail('manjka zaključek imenika.');
 const end=base+e,count=tail.readUInt16LE(e+10),size=tail.readUInt32LE(e+12),start=tail.readUInt32LE(e+16);
 if(!count||count>LIMITS.entries||tail.readUInt16LE(e+4)||tail.readUInt16LE(e+6)||tail.readUInt16LE(e+8)!==count||start+size!==end)fail('preseženo število datotek ali neveljaven imenik.');
 const entries=[],names=new Set(),ranges=[];let off=start,total=0;
 for(let i=0;i<count;i++){
  if(off+46>end)fail('poškodovan vnos imenika.');
  const b=await read(off,46);
  if(b.readUInt32LE(0)!==0x02014b50)fail('poškodovan vnos imenika.');
  const flags=b.readUInt16LE(8),method=b.readUInt16LE(10),crc=b.readUInt32LE(16),packed=b.readUInt32LE(20),bytes=b.readUInt32LE(24),nl=b.readUInt16LE(28),xl=b.readUInt16LE(30),cl=b.readUInt16LE(32),disk=b.readUInt16LE(34),attrs=b.readUInt32LE(38),lo=b.readUInt32LE(42);
  if(off+46+nl+xl+cl>end||!nl||nl>960||disk||flags&0x2041||![0,8].includes(method))fail('nepodprt ali šifriran zapis.');
  const raw=await read(off+46,nl),name=raw.toString('utf8');off+=46+nl+xl+cl;
  const segments=name.endsWith('/')?name.slice(0,-1).split('/'):name.split('/');
  if(name.length>240||/[\\:\x00-\x1f\x7f\ufffd]/.test(name)||segments.some(s=>!s||s==='.'||s==='..')||((attrs>>>16)&0xf000)===0xa000)fail('nevarna pot ali simbolna povezava.');
  const key=name.normalize('NFKC').toLowerCase();if(names.has(key))fail('podvojeno ime.');names.add(key);
  if(lo+30>start)fail('poškodovana lokalna glava.');
  const local=await read(lo,30);
  if(local.readUInt32LE(0)!==0x04034b50||local.readUInt16LE(6)!==flags||local.readUInt16LE(8)!==method)fail('poškodovana lokalna glava.');
  const ln=local.readUInt16LE(26),lx=local.readUInt16LE(28),data=lo+30+ln+lx;
  if(ln!==nl||data+packed>start||!(await read(lo+30,ln)).equals(raw)||(!(flags&8)&&(local.readUInt32LE(14)!==crc||local.readUInt32LE(18)!==packed||local.readUInt32LE(22)!==bytes)))fail('neskladna velikost ali ime zapisa.');
  if(ranges.some(([a,z])=>lo<z&&data+packed>a))fail('prekrivanje zapisov.');ranges.push([lo,data+packed]);
  if(name.endsWith('/')){if(bytes||packed||method!==0)fail('neveljaven imenik.');continue;}
  const ext=path.basename(name)==='.rels'?'.rels':path.extname(name).toLowerCase();
  if(!allowed.includes(ext))fail('nepodprt tip: '+name);
  if(!bytes||!packed||(method===0&&bytes!==packed)||bytes>LIMITS.entry||total+bytes>LIMITS.total||bytes>Math.max(1,packed)*LIMITS.ratio)fail('presežena razpakirana velikost.');
  total+=bytes;entries.push({name,ext,method,crc,packed,bytes,data});
 }
 if(off!==end||!entries.length)fail('arhiv nima podprtih datotek.');
 return entries;
}

async function extract(fd,e,target){
 let bytes=0,crc=0;
 const signature=Buffer.alloc(5);
 const verify=new Transform({
  transform(chunk,_encoding,done){
   if(bytes+chunk.length>e.bytes)return done(new Error('ZIP: presežena razpakirana velikost.'));
   if(bytes<5)chunk.copy(signature,bytes,0,5-bytes);
   bytes+=chunk.length;
   crc=zlib.crc32(chunk,crc);
   done(null,chunk);
  }
 });
 const input=fd.createReadStream({start:e.data,end:e.data+e.packed-1,highWaterMark:65536,autoClose:false});
 const output=fs.createWriteStream(target,{flags:'wx',mode:0o600});
 await pipeline(input,...(e.method===8?[zlib.createInflateRaw()]:[]),verify,output);
 if(bytes!==e.bytes||crc!==e.crc)fail('poškodovana vsebina.');
 if(e.ext==='.pdf'&&signature.toString()!=='%PDF-')fail('datoteka ni PDF.');
}

async function unpack(file,root,allowed=['.pdf','.csv','.xls','.xlsx']){
 const fd=await fs.promises.open(file.path,'r');
 let dir;
 try{
  const entries=await directory(fd,allowed),out=[];
  dir=await fs.promises.mkdtemp(path.join(root,'zip-'));
  for(const entry of entries){
   const target=path.join(dir,crypto.randomUUID()+entry.ext);
   await extract(fd,entry,target);
   out.push({path:target,originalname:entry.name,mimetype:''});
  }
  return out;
 }catch(error){
  if(dir)await fs.promises.rm(dir,{recursive:true,force:true});
  throw error;
 }finally{await fd.close();}
}
module.exports={LIMITS,unpack};
