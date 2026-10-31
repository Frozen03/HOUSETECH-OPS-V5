const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path');
const core=require('../server/v5-core');
test('V5 journal operations split actual tasks and never infer fi60 as 60 pieces',()=>{
 const rows=core.workFromJournal({id:'j',objectEntries:[{objectId:'o',activity:'Montaža doza fi60 12kos, vezava vtičnic 8 kos, Vezava DALI trafotov 9x.',materials:[]}]},[]);
 assert.equal(rows.length,3);assert.deepEqual(rows.map(r=>r.qty),[12,8,9]);assert.ok(rows.every(r=>r.uom!=='storitev'));
 assert.equal(core.workFromJournal({id:'j',activity:'Montaža doza fi60',materials:[]},[])[0].qty,null);
});
test('material-derived work quantities remain suggestions requiring confirmation',()=>{
 const row=core.workFromJournal({id:'j',activity:'Montaža knauf doz',materials:[{name:'Doza knauf fi60',qty:12}]},[])[0];
 assert.equal(row.qty,12);assert.equal(row.confirmed,false);assert.equal(row.source,'predlog iz porabe materiala');
});
test('quote recipes use confirmed compositions only and respect material-only choice',()=>{
 const catalog=[{id:'socket',name:'Vtičnica',kind:'MATERIAL',uom:'kos',activePrice:5},{id:'box',name:'Doza',kind:'MATERIAL',uom:'kos',activePrice:2},{id:'work',name:'Vezava',kind:'STORITVE',uom:'kos',activePrice:8}];
 const rows=[{catalogId:'socket',description:'Vtičnica',qty:8,kind:'MATERIAL'}],recipes=[{catalogId:'socket',confirmed:true,parts:[{catalogId:'box',perUnit:1},{catalogId:'work',perUnit:1}]}];
 assert.equal(core.composeQuote(rows,{includeLabour:false,recipes,catalog}).items.length,2);
 assert.equal(core.composeQuote(rows,{includeLabour:true,recipes,catalog}).items[2].qty,8);
 assert.equal(core.composeQuote(rows,{includeLabour:true,recipes:[{...recipes[0],confirmed:false}],catalog}).items.length,1);
 const supplied=[...rows,{catalogId:'box',description:'Doza',qty:8,kind:'MATERIAL'}];assert.equal(core.composeQuote(supplied,{includeLabour:false,recipes,catalog}).items.filter(i=>i.catalogId==='box').reduce((s,i)=>s+i.qty,0),8);
 assert.equal(core.composeQuote([...rows,...rows],{includeLabour:false,recipes,catalog}).items.filter(i=>i.catalogId==='box').reduce((s,i)=>s+i.qty,0),16);
});
test('DDV distinguishes verified regular SI status, atypical recipients, housing and foreign place',()=>{
 const p={issuerStatus:'regular-si',country:'SI',recipientStatus:'regular-si',construction76a:true};
 assert.equal(core.taxForLine({taxCategory:'construction'},p).mode,'reverse');
 assert.equal(core.taxForLine({taxCategory:'goods'},p).vat,22);
 assert.equal(core.taxForLine({taxCategory:'construction'},{...p,recipientStatus:'atypical'}).vat,22);
 assert.equal(core.taxForLine({taxCategory:'construction'},{...p,construction76a:false}).vat,null);
 assert.equal(core.taxForLine({taxCategory:'housing-installation'},{...p,recipientStatus:'consumer'}).vat,null);
 assert.equal(core.taxForLine({taxCategory:'housing-installation'},{...p,recipientStatus:'consumer',housingReducedConfirmed:true}).vat,9.5);
 assert.equal(core.taxForLine({taxCategory:'goods'},{...p,country:'AT'}).vat,null);
 assert.equal(core.taxForLine({taxCategory:'goods'},{issuerStatus:'exempt94-confirmed',country:'AT'}).vat,null);
});
test('only explicitly selected paid advances are deducted and cannot be used twice',()=>{
 const advance={id:'a',type:'advance',status:'Plačano',customer:{id:'c'},projectId:'p',no:'A-1',items:[{qty:1,price:100,vat:22}]};
 const invoice={id:'i',type:'invoice',customer:{id:'c'},projectId:'p',items:[{qty:2,price:100,vat:22}]};
 assert.equal(core.applyAdvances(invoice,[advance]).items.length,1);
 const result=core.applyAdvances({...invoice,advanceDocIds:['a']},[advance]);assert.equal(result.items[1].price,-100);
 assert.throws(()=>core.applyAdvances({...invoice,advanceDocIds:['a']},[advance,{id:'other',type:'invoice',status:'Osnutek',advanceDocIds:['a']}]));
 assert.throws(()=>core.applyAdvances({...invoice,advanceDocIds:['a'],items:[{qty:1,price:50,vat:22}]},[advance]));
 assert.throws(()=>core.applyAdvances({...invoice,advanceDocIds:['a']},[{...advance,status:'Izdano'}]));
});
test('planner never sends students alone, clusters locations and respects absence/capacity',()=>{
 const workers=[{email:'lead',roles:['zaposlen'],skills:['elektro']},{email:'student',roles:['študent'],skills:['elektro']}];
 const tasks=[{id:'1',projectId:'a',text:'Delo A',hours:4,location:{lat:46.2,lng:14.6}},{id:'2',projectId:'b',text:'Delo B',hours:4,location:{lat:45.5,lng:13.7}}];
 const p=core.planTeams({tasks,workers,days:['2026-11-02','2026-11-03'],maxDistanceKm:30});
 assert.equal(p.assignments.length,2);assert.notEqual(p.assignments[0].date,p.assignments[1].date);assert.ok(p.assignments.every(a=>a.people.length===2));
 const easy={...tasks[0],easyQuick:true,hours:1};assert.equal(core.planTeams({tasks:[easy],workers:[workers[1]],days:['2026-11-02']}).assignments.length,0);
 assert.equal(core.planTeams({tasks:[easy],workers:[workers[0]],days:['2026-11-02']}).assignments[0].people.length,1);
 assert.equal(core.planTeams({tasks:[tasks[0]],workers:[{...workers[0],unavailable:['2026-11-02']},workers[1]],days:['2026-11-02']}).assignments.length,0);
});
test('source catalogs preserve unit prices and discounts without mutating originals',async t=>{
 const {extract,catalogProposal}=require('../server/v5-documents'),XLSX=require('@e965/xlsx');
 const dir=fs.mkdtempSync(path.join(__dirname,'v5-source-test-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['Postavka','EM','Cena (€)'],['Montaža doze','kos',4]]),'Cenik storitev');
 XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['Opis del','Količina','EM'],['Montaža doze',12,'kos']]),'PZI brez cen');
 XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['POSTAVKA','OPIS','KOLIČINA','ENOTA','CENA ENOTE (€)','Popust'],['Vtičnica','Bela',8,'kos',10,0.2]]),'Račun storitve');
 const file=path.join(dir,'sample.xlsx');XLSX.writeFile(wb,file);const before=fs.readFileSync(file);const rows=await extract({path:file,originalname:'sample.xlsx'});
 assert.equal(rows.filter(r=>r.referenceCatalog).length,1);
 const pzi=rows.find(r=>r.sourceSheet==='PZI brez cen');assert.equal(pzi.qty,12);assert.equal(pzi.price,null);
 const quote=rows.find(r=>r.discount>0);assert.equal(quote.discount,20);assert.equal(quote.price,10);
 const proposals=catalogProposal(rows,[]);assert.ok(proposals.some(r=>r.sourceType==='reference-list'));assert.ok(proposals.some(r=>r.sourceType==='historical-sale'&&r.needsReview));
 assert.deepEqual(fs.readFileSync(file),before);
});

test('a work description cannot inherit the price of a material with a similar name',()=>{
 const row=core.parsedLines('12 kos montaža doz fi60',[{id:'material',name:'montaža doz fi60',kind:'MATERIAL',uom:'kos',activePrice:1.5}])[0];
 assert.equal(row.kind,'STORITVE');assert.equal(row.price,null);
});

test('reverse-charge clause shows recipient liability after a selected reverse-charge advance',()=>{
 const tax={vat:0,underlyingRate:22,mode:'reverse',reason:'Obrnjena davčna obveznost'};
 const advance={id:'a',type:'advance',status:'Plačano',customer:{id:'c'},projectId:'p',items:[{qty:1,price:50,vat:0,tax}]};
 const invoice={id:'i',type:'invoice',customer:{id:'c'},projectId:'p',items:[{qty:2,price:100,vat:0,tax}],advanceDocIds:['a']};
 const result=core.applyAdvances(invoice,[advance]);assert.match(core.taxClause(result.items),/150.00 EUR/);assert.match(core.taxClause(result.items),/33.00 EUR/);
});
