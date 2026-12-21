'use strict';
// Each original is a separate collection so the existing backup/restore
// process can stream one file at a time. Never include bytes in the workspace.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const limit=require('./bounded-zip').LIMITS.entry;
const match=name=>/^inbound-originals\/([a-f0-9-]{36}\.(?:pdf|xml|xlsx|xls|csv))\.json$/.exec(name);
function digest(bytes){return crypto.createHash('sha256').update(bytes).digest('hex');}
function verify(bytes,hash){
 if(!bytes.length||bytes.length>limit||digest(bytes)!==hash)throw Error('Izvirnik se ne ujema s kontrolno vsoto.');
}
function read(file){
 const stat=fs.lstatSync(file);
 if(!stat.isFile()||stat.size>limit)throw Error('Neveljavna datoteka izvirnika.');
 return fs.readFileSync(file);
}
class Pending {
 constructor(root,file,hash){
  this.file=file;this.hash=hash;
  this.name=path.relative(root,file).split(path.sep).join('/')+'.json';
  if(!match(this.name))throw Error('Neveljavna pot izvirnika.');
 }
 payload(){
  const data=read(this.file);verify(data,this.hash);
  return {sha256:this.hash,bytes:data.toString('base64')};
 }
}
function restore(root,name,data){
 const id=match(name)?.[1];
 if(!id)return false;
 if(typeof data?.bytes!=='string'||data.bytes.length>Math.ceil(limit/3)*4)throw Error('Neveljavna dolžina izvirnika.');
 const bytes=Buffer.from(data.bytes,'base64');verify(bytes,data.sha256);
 const dir=path.join(root,'inbound-originals'),target=path.join(dir,id);
 fs.mkdirSync(dir,{recursive:true,mode:0o700});
 if(!fs.lstatSync(dir).isDirectory())throw Error('Neveljavna mapa izvirnikov.');
 if(fs.existsSync(target)){
  verify(read(target),data.sha256);
  return true;
 }
 const tmp=target+'.'+crypto.randomUUID()+'.tmp';
 try{
  fs.writeFileSync(tmp,bytes,{flag:'wx',mode:0o600});
  fs.renameSync(tmp,target);
 }finally{fs.rmSync(tmp,{force:true});}
 return true;
}
module.exports={Pending,restore,read,verify};
