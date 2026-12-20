'use strict';
// Synchronous, single-writer local commit. The directory rename publishes the
// undo journal before any target changes. Recovery itself is repeatable.
const fs=require('node:fs'),path=require('node:path');
const pending='.inbound-pending';
function finish(dir){
 const retired=dir+'.done';
 fs.rmSync(retired,{recursive:true,force:true});
 fs.renameSync(dir,retired);
 try{fs.rmSync(retired,{recursive:true,force:true});}catch{/* retired, no longer live */}
}
function recover(root){
 const dir=path.join(root,pending);
 if(!fs.existsSync(dir))return;
 const entries=JSON.parse(fs.readFileSync(path.join(dir,'undo'),'utf8'));
 for(const {name,existed} of entries){
  if(typeof name!=='string'||!/^[\w.-]+\.json$/.test(name))throw Error('Neveljaven dnevnik obnove uvoza.');
  const target=path.join(root,name);
  if(!existed)fs.rmSync(target,{force:true});
  else{
   const temp=path.join(dir,'restore');
   fs.copyFileSync(path.join(dir,'old-'+name),temp);
   fs.renameSync(temp,target);
  }
 }
 finish(dir);
}
function commit(root,writes,record,rename=fs.renameSync,originals=new Map()){
 if(!writes.size)return;
 const dir=path.join(root,pending),tmp=fs.mkdtempSync(path.join(root,'.inbound-build-'));
 const entries=[];
 try{
  for(const [file,value] of writes){
   const name=path.relative(root,file);
   if(!/^[\w.-]+\.json$/.test(name))throw Error('Neveljaven cilj uvoza.');
   const existed=fs.existsSync(file);
   if(existed)fs.copyFileSync(file,path.join(tmp,'old-'+name));
   const source=originals.get(file)??JSON.stringify(value);
   if(originals.has(file)&&JSON.stringify(JSON.parse(source))!==JSON.stringify(value))throw Error('Kopija ne ustreza podatkom.');
   fs.writeFileSync(path.join(tmp,'new-'+name),source,{mode:0o600,flush:true});
   entries.push({name,existed});
  }
  fs.writeFileSync(path.join(tmp,'undo'),JSON.stringify(entries),{mode:0o600,flush:true});
  fs.renameSync(tmp,dir);
  let undo;
  try{
   for(const {name} of entries)rename(path.join(dir,'new-'+name),path.join(root,name));
   undo=record(writes);
   finish(dir);
  }catch(e){if(typeof undo==='function')undo();recover(root);throw e;}
 }finally{if(fs.existsSync(tmp))fs.rmSync(tmp,{recursive:true,force:true});}
}
module.exports={recover,commit};
