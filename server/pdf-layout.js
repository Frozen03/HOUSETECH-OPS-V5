'use strict';
// Local-only text-layer extraction. No network or AI provider is used.
const fs=require('node:fs');
async function read(file){
 const bytes=Buffer.isBuffer(file.buffer)?file.buffer:fs.readFileSync(file.path);
 if(bytes.length>8*1024*1024||!bytes.subarray(0,1024).includes(Buffer.from('%PDF-')))throw new Error('Neveljaven ali prevelik PDF.');
 const pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs');
 const task=pdfjs.getDocument({data:new Uint8Array(bytes),isEvalSupported:false,useSystemFonts:true,disableFontFace:true,verbosity:0});
 try{
  const doc=await task.promise;if(doc.numPages>50)throw new Error('PDF ima več kot 50 strani.');
  const pages=[];
  for(let n=1;n<=doc.numPages;n++){
   const page=await doc.getPage(n),v=page.getViewport({scale:1}),items=(await page.getTextContent()).items;
   pages.push({width:v.width,height:v.height,words:items.filter(i=>i.str?.trim()).map(i=>({x:i.transform[4],y:v.height-i.transform[5],w:i.width,text:i.str.trim()}))});
   page.cleanup();
  }return pages;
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
module.exports={read,rows,cell,cents,iso};
