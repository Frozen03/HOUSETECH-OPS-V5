'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const identity=require('../server/item-identity');
const material=require('../server/material-review');
const {prepare}=require('../server/planned-quote');
const rows=result=>result.items.filter(i=>i.type!=='section');
const product=(id,name,price,extra={})=>({id,name,activePrice:price,kind:'MATERIAL',uom:'kos',...extra});

test('same identities survive formatting but keep different dimensions and units separate',()=>{
 assert.deepEqual(identity.compare({name:'Kabel NYM-J 3 × 1,5 mm²',uom:'m'},{name:'Kabel NYM J 3x1.5',uom:'meter'}).conflicts,[]);
 assert.ok(identity.compare({name:'Kabel 3x1,5',uom:'m'},{name:'Kabel 3x2,5',uom:'m'}).conflicts.length);
 assert.ok(identity.compare({name:'Doza',uom:'kos'},{name:'Doza',uom:'kpl'}).conflicts.includes('unit'));
});
test('explicit identity fields are never inferred from names',()=>{
 const a={name:'Kamera',brand:'Primer A',model:'ABC-001',sku:'P-001',uom:'kos'};
 const b={name:'Kamera',brand:'Primer B',model:'ABC-002',sku:'P-002',uom:'kos'};
 assert.deepEqual(identity.compare(a,b).conflicts.sort(),['brand','model','sku']);
 assert.deepEqual(identity.compare(a,{name:'Kamera',uom:'kos'}).unverified.sort(),['brand','model','sku']);
 assert.ok(!Object.hasOwn(identity.describe({name:'Kamera'}).fields,'sku'));
});
test('a linked differing model does not block unrelated safe material groups',()=>{
 const mats=[{id:'m1',name:'LED trak 12 V IP20',uom:'m'},{id:'m2',name:'Doza',uom:'kos'}];
 const cats=[product('c1','LED trak 24 V IP65',10,{materialId:'m1',uom:'m'}),product('c2','Doza',2,{materialId:'m2'})];
 assert.throws(()=>material.proposals([{materialIds:['m1']}],mats,cats),/identitet/);
 const proposals=material.proposals(material.exactGroups(mats,cats),mats,cats);
 assert.deepEqual(proposals.map(p=>p.name),['Doza']);
 assert.ok(material.possibleMatches(mats,cats).some(p=>p.left.id==='m1'&&p.right.id==='c1'));
});
test('same normalized name cannot merge conflicting explicit SKUs or silently rename a technical rating',()=>{
 const mats=[{id:'a',name:'Kamera',sku:'A',uom:'kos'},{id:'b',name:'Kamera',sku:'B',uom:'kos'}];
 assert.equal(material.exactGroups(mats,[]).length,0);
 assert.throws(()=>material.proposals([{materialIds:['a','b']}],mats,[]),/identitet/);
 const one=[{id:'a',name:'LED 12 V',uom:'m'}];
 const proposals=material.proposals([{materialIds:['a']}],one,[]);
 assert.throws(()=>material.apply([{...proposals[0],name:'LED 24 V'}],{materials:one,catalog:[],prices:{}},'owner'),/identitet/);
});
test('known exact price is used, but generic, incompatible or missing specifications remain unconfirmed',()=>{
 const catalog=[product('a','Kamera 8 MP',100),product('b','Kamera 5 MP',50),product('c','LED trak 24 V IP65',10,{uom:'m'})];
 const exact=rows(prepare('2 kos Kamera 8MP',catalog))[0];
 assert.equal(exact.price,100);assert.equal(exact.catalogId,'a');assert.equal(exact.priceSource,'company-catalog');assert.equal(exact.confirmed,false);
 for(const input of ['2 kos Kamera','2 kos Kamera 6 MP','5 m LED trak 12 V IP20']){
  const item=rows(prepare(input,catalog))[0];
  assert.equal(item.price,null,input);assert.equal(item.catalogId,'',input);
 }
});
test('preparation and mounting remain work and never inherit the equipment price',()=>{
 const catalog=[product('camera','Kamere',100),product('motor','Motor žaluzije 230 V AC',80),product('ev','EV polnilnica 11 kW',500)];
 for(const note of ['Priprava inštalacije za kamere','Montaža žaluzij','Priprava za EV polnilnico']){
  const result=prepare(note,catalog),items=rows(result);
  assert.equal(items.length,1);assert.equal(items[0].kind,'STORITVE');assert.equal(items[0].qty,null);assert.equal(items[0].price,null);assert.equal(items[0].catalogId,'');assert.equal(items[0].sourceText,note);
  assert.ok(result.questions.length);
 }
});
test('alternatives retain unit prices, no duplicate compulsory line',()=>{
 const r=rows(prepare('2 kos Doza graf ali Doza crna',[product('graf','Doza graf',15),product('crna','Doza crna',13)]));
 assert.equal(r.length,1);assert.equal(r[0].price,15);assert.equal(r[0].alternatives[0].price,13);
});
test('optional and proposed work stays out of billable rows and is visible in review questions',()=>{
 const result=prepare('2 kos Doza\nOpcijsko alarm kabel brezžični\nPredlog: dodatni senzor\nOpcijsko:\nDobava in montaža\nSklop: Ostalo\n1 kos Doza',[product('d','Doza',2)]);
 assert.equal(rows(result).length,2);
 assert.equal(result.optionalItems.length,3);
 assert.deepEqual(result.optionalItems.map(i=>i.status),['optional','proposed','optional']);
 assert.ok(result.questions.some(s=>s.includes('alarm kabel')));
});
test('existing service categories continue matching without selecting materials',()=>{
 const result=prepare('2 h Montaža doze',[product('work','Montaža doze',25,{kind:'DELO',uom:'h'}),product('mat','Montaža doze',5,{uom:'h'})]);
 assert.equal(rows(result)[0].catalogId,'work');
 assert.equal(rows(result)[0].price,25);
});

test('KB-02 a selector has to match one compatible company record, including unit and explicit evidence',()=>{
 const cat=[product('a','Kamera',98,{brand:'Primer',sku:'P-18',model:'ABC'}),product('b','Kamera',52,{sku:'P-22',model:'DEF'})];
 const pick=s=>rows(prepare(s,cat))[0];
 assert.equal(pick('2× Kamera SKU:P-18').price,98);
 assert.equal(pick('2x SKU: P-22').catalogId,'b');
 assert.equal(pick('2 kos Kamera model:ABC znamka:Primer').catalogId,'a');
 for(const s of ['2 kos Kamera','2 m Kamera SKU:P-18','2 kos Kamera SKU:P-18 model:DEF','Kamera SKU:P-18 SKU:P-22','Kamera SKU:P-18 znamka:Druga','Kamera (8 MP)']){
  assert.equal(pick(s).price,null,s);assert.equal(pick(s).catalogId,'',s);
 }
 assert.equal(pick('Kamera').suggestions.length,2);
 assert.equal(Object.hasOwn(pick('Kamera').suggestions[0],'price'),false);
 assert.equal(rows(prepare('Kamera',[product('c','Kamera',' ')]))[0].price,null);
 assert.equal(rows(prepare('Kamera',[product('c','Kamera',0)]))[0].price,0);
 assert.ok(identity.compare({name:'Trak 24V'},{name:'Trak',voltage:12}).conflicts.includes('voltage'));
 assert.ok(identity.compare('Ajax MotionProtect Jeweller','Ajax MotionProtect Fibra').conflicts.length);
 assert.ok(identity.compare('KNX tipka','DALI tipka').conflicts.length);
 assert.throws(()=>identity.assertNoConflicts([{name:'Kabel',coreCount:3},{name:'Kabel',coreCount:5}]),/identitet/);
});
test('KB-02 explicit quantities do not consume ratings, cable sizes or missing units',()=>{
 for(const s of ['3x1,5 NYM-J','3 × 2,5 mm²','8 MP kamera','24 V napajalnik','LED trak','Kamera 5 MP','Ajax kamera, model ni določen']){
  const item=rows(prepare(s))[0];assert.equal(item.qty,null,s);assert.equal(item.uom,null,s);assert.equal(item.price,null,s);
 }
 for(const [s,n,u] of [['4,5 tekoči meter LED trak',4.5,'m'],['10× Doza',10,'kos'],['Kabel 3x2,5 12 metrov',12,'m'],['Predpriprava za EV polnilnico 2x',2,'kos']]){
  const item=rows(prepare(s))[0];assert.equal(item.qty,n,s);assert.equal(item.uom,u,s);
 }
 assert.ok(prepare('LED trak').questions.some(q=>q.includes('metrih')));
 assert.ok(!prepare('20 m LED trak 24 V IP65').questions.some(q=>q.includes('metrih')));
});
test('KB-02 preserve original clauses, alternatives, repeated notes and non-billable work',()=>{
 const text='1× Kamera 6/8 MP\n1 kos Kamera 6 MP\nOpcijsko: 3 kos alarm\nPredlog:\n2x domofon';
 const cat=[product('a','Kamera 6 MP',20),product('b','Kamera 8 MP',30)];
 const result=prepare(text,cat),main=rows(result);
 assert.equal(main.length,2);assert.ok(main.every(i=>i.possibleDuplicate&&i.confirmed===false));
 assert.ok(result.questions.some(s=>/dvojnik/.test(s)));
 assert.equal(main[0].sourceText,'1× Kamera 6/8 MP');assert.equal(main[0].sourceLine,1);
 assert.equal(main[0].alternatives[0].status,'alternative');
 assert.equal(main[0].alternatives[0].price,30);
 const chosen=require('../web/document-items').applyConfiguration(main,{0:0});
 assert.equal(chosen[0].catalogId,'b');assert.equal(chosen[0].price,30);
 assert.deepEqual(result.optionalItems.map(i=>[i.status,i.qty]),[['optional',3],['proposed',2]]);
 assert.equal(rows(prepare('Montaža žaluzij\nPriprava inštalacije za kamere\nPriprava za EV')).length,3);
 assert.ok(prepare('KNX aktuator\nDALI driver').questions.some(s=>s.includes('prehod')));
 assert.ok(!prepare('KNX aktuator\nDALI driver\nKNX-DALI gateway').questions.some(s=>s.includes('potrebujeta')));
 assert.ok(!prepare('KNX aktuator ali DALI driver').questions.some(s=>s.includes('potrebujeta')));
 assert.equal(rows(prepare('1 kos Doza (črna)',[product('a','Doza',3)]))[0].price,null);
});
test('KB-02 technical evidence survives approved inventory updates and never turns a blank price into zero',()=>{
 const stock=[{id:'m',name:'Kabel',qty:11,coreCount:3,crossSection:'1,5',uom:'m',price:'   ',privateNote:'ignore'}];
 const proposal=material.proposals(material.exactGroups(stock,[]),stock,[]);
 assert.equal(proposal[0].price,null);
 const result=material.apply(proposal,{materials:stock,catalog:[],prices:{}},'test');
 assert.equal(result.catalog[0].coreCount,'3');
 assert.equal(result.catalog[0].crossSection,'1,5');
 assert.equal(result.catalog[0].privateNote,undefined);
 assert.equal(result.catalog[0].activePrice,null);
 assert.throws(()=>require('../server/catalog-review-core').validatePublication([{name:'LED trak 24 V',voltage:12,kind:'MATERIAL',uom:'m',proposedPrice:1}],[]),/identitet/);
});
