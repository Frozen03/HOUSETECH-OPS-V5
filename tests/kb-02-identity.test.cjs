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
