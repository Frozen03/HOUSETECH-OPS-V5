'use strict';
// Keep only a digest of what the reviewer saw, never the bank statement.
const {createHash}=require('node:crypto');
function create(clock=Date.now){
 const previews=new Map();
 function key(by,transactions,accounts){
  return createHash('sha256').update(JSON.stringify([by,transactions,accounts])).digest('hex');
 }
 function remember(by,transactions,accounts){
  const now=clock();
  for(const [id,until] of previews)if(until<=now)previews.delete(id);
  previews.set(key(by,transactions,accounts),now+30*60*1000);
  while(previews.size>128)previews.delete(previews.keys().next().value);
 }
 function verify(by,transactions,accounts){
  if(!(previews.get(key(by,transactions,accounts))>clock()))throw Error('Bančni predogled se je spremenil ali potekel. Ponovno preberi izpisek.');
  return new Map(transactions.filter(t=>!t.duplicate&&t.matchStatus==='auto'&&t.match?.id).map(t=>[t.importFingerprint,t.match.id]));
 }
 return {remember,verify};
}
module.exports={create};
