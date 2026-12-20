'use strict';
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
function event(by,status,fields={}){
 return {id:randomUUID(),at:Date.now(),by,status,...fields};
}
function open(c){
 const file=path.join(c.dataDir,'transfer-log.json');
 const entries=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):[];
 if(!Array.isArray(entries))throw Error('Neveljavna zgodovina prenosov.');
 function add(row){
  c.writeJSON(file,[...entries,row]);entries.push(row);
  return row.id;
 }
 function report(by,id,completed){
  const start=entries.find(e=>e.id===id&&e.by===by&&e.status==='prepared'&&e.kind==='zip');
  if(!start||entries.some(e=>e.exportId===id))throw Error('Izvoz ni odprt.');
  return add(event(by,completed?'assembled':'failed',{exportId:id,kind:'zip',count:start.count,
   ...(completed?{}:{error:'Priprava ZIP-a v brskalniku ni uspela.'})}));
 }
 function list(batches){
  const actions=batches.flatMap(b=>[
   {id:b.id,by:b.by,at:b.createdAt,status:b.errors?.length?'attention':'review',count:b.rows.length,error:b.errors?.[0]?.error},
   ...(b.events||[])
  ].map(e=>({...e,batchId:b.id,kind:b.purpose})));
  return [...entries,...actions].sort((a,b)=>b.at-a.at).slice(0,200);
 }
 return {add,report,list};
}
module.exports={open,event};
