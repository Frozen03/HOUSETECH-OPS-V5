'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib');
const MiB=1024*1024;
const LIMITS=Object.freeze({archive:12*MiB,entry:8*MiB,total:24*MiB,entries:30,ratio:200});
function fail(message){throw new Error('ZIP: '+message);}
function unpack(file,root,allowed=['.pdf','.csv','.xls','.xlsx']){
 const stat=fs.statSync(file.path);if(stat.size>LIMITS.archive||stat.size<22)fail('neveljavna velikost arhiva.');
 const b=fs.readFileSync(file.path);let end=-1;
 for(let i=b.length-22;i>=Math.max(0,b.length-65557);i--)if(b.readUInt32LE(i)===0x06054b50&&i+22+b.readUInt16LE(i+20)===b.length){end=i;break;}
 if(end<0)fail('manjka zaključek imenika.');
 const count=b.readUInt16LE(end+10),size=b.readUInt32LE(end+12),start=b.readUInt32LE(end+16);
 if(!count||count>LIMITS.entries||b.readUInt16LE(end+4)||b.readUInt16LE(end+6)||b.readUInt16LE(end+8)!==count||start+size!==end)fail('preseženo število datotek ali neveljaven imenik.');
 const entries=[],names=new Set(),ranges=[];let off=start,total=0;
 for(let i=0;i<count;i++){
  if(off+46>end||b.readUInt32LE(off)!==0x02014b50)fail('poškodovan vnos imenika.');
  const flags=b.readUInt16LE(off+8),method=b.readUInt16LE(off+10),crc=b.readUInt32LE(off+16),packed=b.readUInt32LE(off+20),bytes=b.readUInt32LE(off+24),nl=b.readUInt16LE(off+28),xl=b.readUInt16LE(off+30),cl=b.readUInt16LE(off+32),disk=b.readUInt16LE(off+34),attrs=b.readUInt32LE(off+38),lo=b.readUInt32LE(off+42);
  if(off+46+nl+xl+cl>end||!nl||disk||flags&0x2041||![0,8].includes(method))fail('nepodprt ali šifriran zapis.');
  const raw=b.subarray(off+46,off+46+nl),name=raw.toString('utf8');off+=46+nl+xl+cl;
  const segments=name.endsWith('/')?name.slice(0,-1).split('/'):name.split('/');
  if(name.length>240||/[\\:\x00-\x1f\x7f\ufffd]/.test(name)||segments.some(s=>!s||s==='.'||s==='..')||((attrs>>>16)&0xf000)===0xa000)fail('nevarna pot ali simbolna povezava.');
  const key=name.normalize('NFKC').toLowerCase();if(names.has(key))fail('podvojeno ime.');names.add(key);
  if(lo+30>start||b.readUInt32LE(lo)!==0x04034b50||b.readUInt16LE(lo+6)!==flags||b.readUInt16LE(lo+8)!==method)fail('poškodovana lokalna glava.');
  const ln=b.readUInt16LE(lo+26),lx=b.readUInt16LE(lo+28),data=lo+30+ln+lx;
  if(data+packed>start||!b.subarray(lo+30,lo+30+ln).equals(raw)||(!(flags&8)&&(b.readUInt32LE(lo+14)!==crc||b.readUInt32LE(lo+18)!==packed||b.readUInt32LE(lo+22)!==bytes)))fail('neskladna velikost ali ime zapisa.');
  if(ranges.some(([a,z])=>lo<z&&data+packed>a))fail('prekrivanje zapisov.');ranges.push([lo,data+packed]);
  if(name.endsWith('/')){if(bytes||packed||method!==0)fail('neveljaven imenik.');continue;}
  const ext=path.extname(name).toLowerCase();
  if(!allowed.includes(ext))fail('nepodprt tip: '+name);
  if(!bytes||bytes>LIMITS.entry||total+bytes>LIMITS.total||bytes>Math.max(1,packed)*LIMITS.ratio)fail('presežena razpakirana velikost.');
  total+=bytes;entries.push({name,ext,method,crc,packed,bytes,data});
 }
 if(off!==end||!entries.length)fail('arhiv nima podprtih datotek.');
 const dir=fs.mkdtempSync(path.join(root,'zip-')),out=[];
 try{
  for(const e of entries){
   const packed=b.subarray(e.data,e.data+e.packed),decoded=e.method===0?packed:zlib.inflateRawSync(packed,{maxOutputLength:e.bytes});
   if(decoded.length!==e.bytes||zlib.crc32(decoded)!==e.crc)fail('poškodovana vsebina.');
   if(e.ext==='.pdf'&&decoded.subarray(0,5).toString()!=='%PDF-')fail('datoteka ni PDF.');
   const target=path.join(dir,crypto.randomUUID()+e.ext);fs.writeFileSync(target,decoded,{flag:'wx',mode:0o600});out.push({path:target,originalname:e.name,mimetype:''});
  }
  return out;
 }catch(error){fs.rmSync(dir,{recursive:true,force:true});throw error;}
}
module.exports={LIMITS,unpack};
