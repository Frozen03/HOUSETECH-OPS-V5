'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {buildSettlement}=require('../server/settlement-core');
const {pdfOptions}=require('../web/settlement-layout');
const {create}=require('../web/settlement-pdf');
test('PDF selection defaults to all sections and rejects empty exports',()=>{
 const keys=['summary','people','work','material','adjustments'];
 assert.deepEqual(pdfOptions(),Object.fromEntries(keys.map(k=>[k,true])));
 assert.throws(()=>pdfOptions(Object.fromEntries(keys.map(k=>[k,false]))),/vsaj en/);
 const source={kind:'projects',from:'2026-12-01',to:'2026-12-31',pdfOptions:{summary:false,work:true,material:false}};
 const context={jobs:[],projects:[],users:{},settings:{}};
 const full=buildSettlement({...source,pdfOptions:undefined},context),partial=buildSettlement(source,context);
 assert.deepEqual(full.totals,partial.totals);
 assert.equal(partial.pdfOptions.summary,false);assert.equal(partial.pdfOptions.work,true);
});
test('PDF uses selected sections but preserves notes and underlying totals',()=>{
 const text=[],tables=[];
 class PDF {
  constructor(){this.lastAutoTable={finalY:100};}
  text(value){text.push(value);}
  splitTextToSize(value){return [value];}
  getNumberOfPages(){return 1;}
 }
 for(const method of ['addFileToVFS','addFont','setFont','setProperties','setFillColor','rect','setTextColor','setFontSize','roundedRect','addPage','setPage','setDrawColor','line'])PDF.prototype[method]=()=>{};
 const report={title:'Obračun',company:{name:'Demo'},number:'TEST',from:'2026-12-01',to:'2026-12-31',kind:'people',presentation:{showObject:false,showPeople:false},totals:{labour:5,ownMaterial:2,adjustments:1,total:8},byPerson:[{name:'Oseba',hours:1,labour:5,ownMaterial:2,adjustments:1,total:8}],work:[{date:'2026-12-01',description:'Delo',qty:1,uom:'h',price:5,value:5}],material:[{ownership:'own',description:'Material',qty:1,price:2,value:2}],adjustments:[{description:'Dodatek',value:1}],notes:'Pojasnilo',pdfOptions:{summary:false,people:false,work:true,material:false,adjustments:false}};
 create(report,{jsPDF:PDF,autoTable:(_,opts)=>tables.push(opts.head[0]),fontBase64:''});
 assert.equal(tables.length,1);assert.ok(tables[0].includes('Opis dela'));assert.ok(!text.includes('SKUPAJ'));assert.ok(text.some(v=>Array.isArray(v)&&v.includes('Pojasnilo')));assert.equal(report.totals.total,8);
});
