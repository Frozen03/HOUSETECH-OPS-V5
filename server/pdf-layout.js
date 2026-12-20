'use strict';
// Local-only text-layer extraction. No network or AI provider is used.
const fs=require('node:fs');
const maxBytes=require('./bounded-zip').LIMITS.entry;
const maxPages=50,maxText=1_000_000,maxWords=100_000;
function limit(message){
 throw Object.assign(new Error(message),{code:'PDF_LIMIT'});
}
async function pdfBytes(file){
 const buffer=Buffer.isBuffer(file.buffer);
 const size=buffer?file.buffer.length:(await fs.promises.stat(file.path)).size;
 if(size>maxBytes)limit('PDF presega 8 MB.');
 const bytes=buffer?file.buffer:await fs.promises.readFile(file.path);
 if(bytes.length>maxBytes)limit('PDF presega 8 MB.');
 if(!bytes.subarray(0,1024).includes(Buffer.from('%PDF-')))throw new Error('Neveljaven PDF.');
 // PDF.js can transfer the backing buffer. Keep callers’ in-memory originals intact.
 return buffer?new Uint8Array(bytes):new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength);
}
function checkPages(count){
 if(count>maxPages)limit('PDF ima več kot 50 strani.');
}
async function text(file){
 const data=await pdfBytes(file);
 const {PDFParse}=require('pdf-parse');
 const parser=new PDFParse({data,isEvalSupported:false});
 try{
  const {total}=await parser.getInfo();
  checkPages(total);
  const pages=[];
  let chars=0;
  for(let n=1;n<=total;n++){
   const page=await parser.getText({partial:[n]});
   chars+=page.text.length;
   if(chars>maxText)limit('PDF vsebuje preveč besedila.');
   pages.push(page.text);
  }
  return pages.join('');
 }finally{await parser.destroy();}
}
async function read(file){
 const data=await pdfBytes(file);
 const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
 const task=pdfjs.getDocument({data,isEvalSupported:false,useSystemFonts:true,disableFontFace:true,verbosity:0});
 try{
  const doc=await task.promise;
  checkPages(doc.numPages);
  const pages=[];
  let count=0,chars=0;
  for(let n=1;n<=doc.numPages;n++){
   const page=await doc.getPage(n),v=page.getViewport({scale:1}),words=[];
   try{
    for await(const chunk of page.streamTextContent()){
     for(const i of chunk.items){
      const value=i.str?.trim();
      if(!value)continue;
      chars+=value.length;
      if(++count>maxWords||chars>maxText)limit('PDF vsebuje preveč besedila.');
      words.push({x:i.transform[4],y:v.height-i.transform[5],w:i.width,text:value});
     }
    }
    pages.push({width:v.width,height:v.height,words});
   }finally{page.cleanup();}
  }
  return pages;
 }finally{await task.destroy();}
}
function rows(page,base=page.width){
 const scale=base/page.width, out=[];
 for(const a of page.words.slice().sort((a,b)=>a.y-b.y||a.x-b.x)){
  const item={x:a.x*scale,y:a.y*scale,w:a.w*scale,text:a.text};
  let r=out.find(r=>Math.abs(r.y-item.y)<=3);
  if(!r){r={y:item.y,items:[]};out.push(r);}
  r.items.push(item);
 }
 return out.map(r=>({...r,items:r.items.sort((a,b)=>a.x-b.x),text:r.items.sort((a,b)=>a.x-b.x).map(i=>i.text).join(' ')})).sort((a,b)=>a.y-b.y);
}
const cell=(row,x1,x2=Infinity)=>row.items.filter(i=>i.x>=x1&&i.x<x2).map(i=>i.text).join(' ').trim();
const cents=s=>{const m=String(s||'').trim().match(/^([+−-]?[\d. ]+,\d{2})\s*(?:€|EUR)?$/i);return m?Math.round(Number(m[1].replace(/[. ]/g,'').replace(',','.').replace('−','-'))*100):null;};
const iso=s=>{const m=String(s||'').match(/\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/);const d=m?m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0'):'';return require('./journal-date').validDate(d)?d:'';};
module.exports={text,read,rows,cell,cents,iso};
