'use strict';
const {createHash}=require('node:crypto');
const {nameKey,unitKey}=require('./item-identity');
const {quantity}=require('./field-notes');

// Without an explicit unit, accept only countable equipment. Do not treat
// model numbers, ratings, ranges or abbreviations as quantities.
const counted=/^(\d{1,6}|ena|eno|en|dve|dva|tri|štiri|pet|šest|sedem|osem|devet|deset|enajst|dvanajst)\s+(?:dodatn[iaeho]*\s+)?((?:LED\s+)?(?:svetilk(?:a|i|e|o)?|luč(?:i|ki|ke)?|vtičnic(?:a|i|e|o)?|stikal(?:a|i|o)?|doz(?:a|i|e|o)?|kamer(?:a|i|e|o)?|senzor(?:ja|ji|jev)?|tipkal(?:a|i|o)?))(?=\s|$)(.*)$/iu;
const numbers={ena:1,eno:1,en:1,dve:2,dva:2,tri:3,štiri:4,pet:5,šest:6,sedem:7,osem:8,devet:9,deset:10,enajst:11,dvanajst:12};
function noteQuantity(line){
 if(/\d+\s*(?:ali|do|[-–—/])\s*\d+\s*(?:kos|kom|svetilk|vtičnic|kamer|doz|stikal|senzor|tipkal)/iu.test(line))
  return {name:line,qty:null,uom:null};
 const candidate=line.replace(/^(?:dodatno|še|dodatn[ieao])\s+/iu,'');
 const raw=quantity(candidate);
 if(raw.qty!=null)return raw;
 const m=candidate.match(counted);
 if(!m||/\b(?:ali|do|in)\s+\d|[?]|\d+\s*(?:kos|kom)\b/i.test(m[3]))return raw;
 const qty=numbers[m[1].toLowerCase()]??Number(m[1]);
 if(!qty)return raw;
 const noun=words(m[2]).replace(/^led /,'LED ');
 return {qty,uom:'kos',name:noun[0].toUpperCase()+noun.slice(1)+m[3]};
}
function words(text){
 return nameKey(text).replace(/\b(svetilk|kamer|doz|vtičnic)(a|i|e|o)?\b/gu,'$1a')
  .replace(/\b(stikal|tipkal)(a|i|o)?\b/gu,'$1o').replace(/\bsenzor(ja|ji|jev)?\b/gu,'senzor');
}
function lookup(rows){
 const names=new Map(),catalog=new Map();
 function add(index,id,row){
  if(!index.has(id))index.set(id,[]);
  index.get(id).push(row);
 }
 for(const row of rows){
  add(names,words(row.description),row);
  if(row.catalogId)add(catalog,row.catalogId,row);
 }
 return row=>{
  const byName=names.get(words(row.description))||[];
  const candidates=row.catalogId?[...(catalog.get(row.catalogId)||[]),...byName.filter(x=>!x.catalogId)]:byName;
  return candidates.filter(x=>!x.objectId||!row.objectId||row.objectId===x.objectId);
 };
}
function proof(row){
 return [row.sourcePziId,row.sourcePziLineId,row.objectId,row.sourceLine,row.sourceText,
  row.description,row.detail,row.uom,row.qty,row.price,row.catalogId,row.learningRuleId];
}
function combine(pziRows,noteRows,choices={}){
 const conflicts=[],items=pziRows.slice(),added=[];
 const notes=noteRows.filter(r=>r.type!=='section');
 const byPzi=lookup(pziRows),byNote=lookup(notes);
 const context=createHash('sha256').update(JSON.stringify([pziRows.map(proof),notes.map(proof)])).digest('hex');
 let section;
 for(const [index,note] of noteRows.entries()){
  let selected=note;
  if(note.type==='section'){section=note;continue;}
  const matches=byPzi(note);
  const other=matches[0];
  if(other){
   const evidence={description:other.description,uom:other.uom||note.uom,
    pziUom:other.uom,noteUom:note.uom,pziQty:other.qty,noteQty:note.qty,
    pziText:other.sourceText,noteText:note.sourceText,pziId:other.sourcePziId,
    pziLineId:other.sourcePziLineId,noteLine:note.sourceLine};
   const key=createHash('sha256').update(JSON.stringify([context,index])).digest('hex');
   // A repeated, indistinguishable item is ambiguous. Leave each original
   // row intact for review rather than replacing an arbitrary room or phase.
   const many=matches.length>1||byNote(other).length>1;
   const same=!many&&other.qty!=null&&other.qty===note.qty&&other.uom&&unitKey(other.uom)===unitKey(note.uom)
    &&(note.price==null||note.price===other.price)&&nameKey(note.detail)===nameKey(other.detail)
    &&!/\bdodatn|\bše\s/i.test(note.sourceText);
   const choice=same?'same':choices?.[key];
   if(!['pzi','note','both','same'].includes(choice)||!same&&choice==='same'||many&&choice==='note'){
    conflicts.push({key,...evidence,...(many?{multiple:true}:{} )});
    continue;
   }
   const agreementDecision={...evidence,choice};
   const i=pziRows.indexOf(other);
   if(choice==='note'){
    items[i]={...note,agreementDecision};
    continue;
   }
   if(!many)items[i]={...other,agreementDecision};
   else if(choice==='pzi'){
    items[i]={...items[i],agreementDecisions:[...(items[i].agreementDecisions||[]),agreementDecision]};
   }
   if(choice!=='both')continue;
   selected={...note,agreementDecision};
  }
  if(section){added.push(section);section=null;}
  added.push(selected);
 }
 if(items.length+added.length>2000)throw Error('Združeni popis presega 2000 vrstic. Razdeli ga na več sklopov.');
 return {items:items.concat(added),conflicts};
}
module.exports={noteQuantity,combine};
