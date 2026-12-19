const test=require('node:test'),assert=require('node:assert/strict');
const rules=require('../server/confirmed-learning'),{prepare}=require('../server/planned-quote'),core=require('../server/v5-core');
const catalog=[{id:'one',name:'Drobni montažni material',kind:'MATERIAL',uom:'kos',activePrice:12}];
test('approved alias uses current catalog price, is auditable and reversible',()=>{
 const r=rules.createRule({alias:'Potrošna oprema',source:'Potrjen pregled predloga',catalogId:'one',confirmed:true},catalog,[],'test');
 const result=prepare('2 kos Potrošna oprema',catalog,[],[r]);
 const row=result.items.find(i=>i.catalogId==='one');assert.ok(row);assert.equal(row.price,12);assert.equal(row.learningRuleId,r.id);
 assert.equal(prepare('2 kos Potrošna oprema',[{...catalog[0],activePrice:14}],[],[r]).items.find(i=>i.catalogId==='one').price,14);
 assert.equal(rules.resolve([r],'Potrošna oprema',[{...catalog[0],name:'Druga oprema'}],'MATERIAL','kos'),null);
 assert.equal(rules.resolve([rules.revoke([r],r.id,'test')],'Potrošna oprema',catalog,'MATERIAL','kos'),null);
 assert.equal(rules.resolve([r],'Potrošna oprema',catalog,'MATERIAL','m'),null);
 assert.throws(()=>rules.createRule({alias:'Potrošna oprema',source:'Potrjen pregled',catalogId:'one'},catalog,[],'test'),/Potrdi/);
});
test('legacy interpreter does not inherit fuzzy or wrong-unit prices',()=>{
 const entries=[{id:'a',name:'Kamera 8 MP',kind:'MATERIAL',uom:'kos',activePrice:120}];
 assert.equal(core.parsedLines('2 kos Kamera 6 MP',entries)[0].price,null);
 assert.equal(core.parsedLines('2 m Kamera 8 MP',entries)[0].price,null);
 assert.equal(core.parsedLines('2 kos Kamera 8 MP',entries)[0].price,120);
 assert.equal(core.amount('  '),null);
 assert.ok(Number.isNaN(core.amount(false)));
});
