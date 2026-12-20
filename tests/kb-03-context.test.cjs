'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const {boot}=require('./company-instance.cjs');
const {analyze}=require('../server/intelligence-core');
const knowledge=require('../server/knowledge-context');
const learning=require('../server/confirmed-learning');
const {configuration}=require('../server/legal/company');
const catalogItem=(name,activePrice,kind='MATERIAL')=>({
  id:kind==='MATERIAL'?'shared':'service',name,activePrice,kind,uom:'kos'
});
const ruleFor=(alias,catalog)=>learning.createRule({
  alias,confirmed:true,source:'Ročno potrjen preizkus',catalogId:catalog[0].id
},catalog,[],'test');
const firstLine=result=>result.items.find(i=>i.type!=='section');
const path='/finance/v5/';
const alias='Stenska enota';
const text='2 kos '+alias;

test('KB-03 each adapter resolves current approved data and keeps the original unpriced when withdrawn',()=>{
  const catalog=[catalogItem('Modul Alfa',44)],rule=ruleFor(alias,catalog);
  const scope={catalog,materials:[{name:alias,id:'m',qty:4,uom:'kos'}],confirmedRules:[rule],recipes:[]};
  const source=JSON.stringify(scope);
  const row={name:alias,price:38,uom:'kos',kind:'MATERIAL',referenceCatalog:true};
  const proposal=analyze('catalog-review',{rows:[row]},scope).result.proposals[0];
  assert.equal(proposal.knowledge.ruleId,rule.id);
  assert.equal(proposal.originalName,alias);
  assert.equal(proposal.name,'Modul Alfa');
  assert.equal(proposal.proposedPrice,38);
  assert.equal(proposal.existingId,'shared');
  assert.equal(proposal.selected,false);
  assert.equal(knowledge.create(scope).publication([proposal])[0].existingId,'shared');
  const material=analyze('material-review',{},scope).result.proposals.find(p=>p.materialIds.includes('m'));
  assert.equal(material.knowledge.ruleId,rule.id);
  assert.equal(material.price,null);
  assert.deepEqual(material.catalogIds,[]);
  assert.equal(material.selected,false);
  assert.equal(JSON.stringify(scope),source);
  const pziItems=[{description:alias,uom:'kos',qty:8,price:0,kind:'MATERIAL'}];
  assert.equal(analyze('pzi-plan',{},{...scope,pziItems}).result.items[0].price,0);
  assert.equal(analyze('pzi-plan',{},{...scope,pziItems:[{...pziItems[0],price:null}]}).result.items[0].price,44);
  const revoked={...scope,confirmedRules:[learning.revoke([rule],rule.id,'test')]};
  assert.throws(()=>knowledge.create(revoked).publication([proposal]),/Ponovi pregled/);
  for(const kind of ['document-plan','interpret']){
    const plan=analyze(kind,{text,includeLabour:true},scope);
    assert.deepEqual(plan.analysis.knowledge,knowledge.sources);
    assert.equal(firstLine(plan.result).learningRuleId,rule.id);
    assert.equal(firstLine(plan.result).price,44);
    assert.equal(firstLine(analyze(kind,{text},revoked).result).price,null);
    assert.equal(firstLine(analyze(kind,{text:'2 m '+alias},scope).result).price,null);
    assert.equal(firstLine(analyze(kind,{text},{...scope,catalog:[catalogItem('Modul Beta',100)]}).result).price,null);
    assert.equal(firstLine(analyze(kind,{text},{...scope,catalog:[catalogItem('Modul Alfa',72)]}).result).price,72);
  }
  assert.equal(JSON.stringify(scope),source);
});

test('KB-03 reject mixed ownership in authorized sources, ignore forged rules and keep approval explicit',()=>{
  const catalog=[catalogItem('Modul',54)],rule=ruleFor(alias,catalog);
  const scope={catalog,materials:[],companyId:'red'};
  const foreign={companyId:'blue'};
  const input={text,provider:'remote',catalog,confirmedRules:[rule],companyId:'blue'};
  assert.equal(firstLine(analyze('document-plan',input,scope).result).price,null);
  for(const [field,record] of [['materials',{}],['catalog',catalog[0]],['confirmedRules',rule]]){
    assert.throws(()=>analyze('document-plan',input,{...scope,[field]:[{...record,...foreign}]}),/SCOPE/);
  }
  assert.throws(()=>analyze('catalog-review',{rows:[foreign]},scope),/SCOPE/);
  assert.throws(()=>analyze('journal-analysis',{},{...scope,jobs:[{objectEntries:[foreign]}]}),/SCOPE/);
  assert.throws(()=>analyze('pzi-plan',{},{...scope,pziItems:[foreign]}),/SCOPE/);
  assert.throws(()=>analyze('interpret',{text},{...scope,recipes:[foreign]}),/SCOPE/);
  assert.equal(firstLine(analyze('document-plan',input,{...scope,confirmedRules:[{...rule,confirmedAt:null}]}).result).price,null);
});

test('KB-03 journal rates require an approved service and compatible quantities',()=>{
  const catalog=[catalogItem('Vgradnja enote',18,'DELO')],rule=ruleFor('Montaža enote',catalog);
  const scope={catalog,confirmedRules:[rule],jobs:[{id:'one',activity:'3x Montaža enote; 2 m Montaža enote; 3x2,5 mm² kabel'}]};
  const result=analyze('journal-analysis',{jobs:[]},scope).result;
  assert.equal(result.items[0].price,18);
  assert.equal(result.items[0].learningRuleId,rule.id);
  assert.equal(result.items[0].confirmed,false);
  assert.equal(result.items[1].price,null);
  assert.equal(result.items[2].qty,null);
  assert.equal(analyze('interpret',{text:'2 kos Montaža enote',includeLabour:false},{...scope,recipes:[]}).result.items.length,0);
});

test('KB-03 two server instances never share a confirmed alias, a price, or access to a draft',{timeout:60000},async t=>{
  const secret=randomBytes(32).toString('hex');
  const start=(id,name,amount)=>boot(t,configuration({HT_COMPANY_ID:id,HT_TAX_JURISDICTION:'SI'}),secret,{
    'finance_catalog.json':{version:2,items:[catalogItem(name,amount),catalogItem('Vgradnja '+name,amount+1,'DELO')]},
    'v5-workspace.json':{pzi:[{id:'shared-plan',items:[{id:'i',description:alias,uom:'kos',qty:7,price:null,kind:'MATERIAL'}]}]},
    'jobs.json':[{id:'j',hours:2,ts:1791633600000,projectId:'demo',email:'owner@example.invalid',dateISO:'2026-10-01',activity:'2 kos Montaža modula',materials:[]}]
  });
  const a=await start('local-a','Modul Alfa',41),b=await start('local-b','Modul Beta',92);
  const plan={text,type:'proforma',date:'2026-12-20'};
  const accept={alias,catalogId:'shared',source:'Pregled',confirmed:true};
  async function post(instance,route,body){
    const res=await instance.call(path+route,body);
    assert.equal(res.status,200,JSON.stringify(res.data).slice(0,200));
    return res.data;
  }
  assert.equal((await a.call(path+'learning/aliases',accept,b.token)).status,401);
  assert.equal((await a.call(path+'learning/aliases',accept,a.worker)).status,403);
  assert.equal((await a.call(path+'document-plan',plan,a.worker)).status,403);
  assert.equal((await a.call(path+'learning/aliases',{...accept,companyId:'local-b'})).status,403);
  assert.equal((await a.call(path+'learning/aliases',{...accept,confirmed:false})).status,400);
  const {rule}=await post(a,'learning/aliases',accept);
  assert.equal(rule.companyId,'local-a');
  assert.equal(firstLine(await post(b,'document-plan',{...plan,confirmedRules:[rule]})).price,null);
  assert.deepEqual((await b.call(path+'learning/aliases')).data.rules,[]);
  assert.equal((await b.call(path+'learning/aliases/'+rule.id+'/revoke',{confirmed:true})).status,400);
  assert.equal((await b.call(path+'interpret',{text,companyId:'local-a'})).status,403);
  assert.equal((await a.call(path+'catalog/review',{items:[{...accept,companyId:'local-b'}]})).status,400);
  await post(b,'learning/aliases',accept);
  for(const [company,amount,other] of [[a,41,'Modul Beta'],[b,92,'Modul Alfa']]){
    for(const [route,body] of [['document-plan',plan],['interpret',{text,includeLabour:true}],['document-plan',{...plan,pziId:'shared-plan'}]]){
      const response=await post(company,route,body);
      assert.equal(firstLine(response).price,amount);
      assert.ok(!JSON.stringify(response).includes(other));
      assert.equal(firstLine(response).confirmed,false);
    }
    await post(company,'learning/aliases',{...accept,alias:'Montaža modula',catalogId:'service'});
    const journal=await post(company,'journal-analysis',{jobIds:['j']});
    assert.equal(journal.items[0].price,amount+1);
    const review=await post(company,'catalog/review',{items:[{name:alias,uom:'kos',kind:'MATERIAL',price:5}]});
    assert.equal(review.proposals[0].existingId,'shared');
    assert.equal(review.proposals[0].proposedPrice,5);
    assert.ok(!JSON.stringify(review).includes(other));
    assert.deepEqual((await company.call(path+'workspace')).data.referenceReview,[]);
  }
  const items=(await post(a,'document-plan',plan)).items.map(i=>({...i,desc:i.description}));
  assert.equal((await a.call('/finance/docs',[{type:'proforma',id:'local-draft',status:'Osnutek',date:plan.date,items}])).status,200);
  assert.deepEqual((await b.call('/finance/docs')).data,[]);
  await post(a,'learning/aliases/'+rule.id+'/revoke',{confirmed:true});
  assert.equal(firstLine(await post(a,'document-plan',plan)).price,null);
  assert.equal(firstLine((await a.call('/finance/docs')).data[0]).price,41);
  assert.equal(firstLine(await post(b,'document-plan',plan)).price,92);
});

test('KB-03 price proposals preserve confirmed journal history and do not fill private costs',()=>{
  const catalog=[catalogItem('Modul Alfa',39)],rule=ruleFor(alias,catalog);
  const scope=knowledge.create({catalog,confirmedRules:[rule]});
  const m={name:alias,uom:'kos',qty:3};
  assert.equal(scope.journalMaterial(m).suggestedPrice,39);
  assert.equal(scope.journalMaterial({...m,price:0}).suggestedPrice,null);
  assert.equal(scope.journalMaterial({...m,price:29}).price,29);
  assert.equal(scope.journalMaterial({...m,ownership:'own'}).suggestedPrice,null);
  assert.equal(scope.journalMaterial({...m,catalogId:'wrong'}).suggestedPrice,null);
  assert.equal(scope.journalMaterial({...m,uom:'m'}).suggestedPrice,null);
  assert.equal(m.price,undefined);
  assert.throws(()=>learning.createRule({alias:'Priprava inštalacije',catalogId:'shared',source:'test',confirmed:true},catalog,[],'test'),/tehnič/);
  assert.throws(()=>learning.createRule({alias,sourceUnit:'m',catalogId:'shared',source:'test',confirmed:true},catalog,[],'test'),/tehnič/);
});

test('KB-03 alternate catalog cleanup cannot bypass model and unit evidence',()=>{
  const clean=require('../server/finance-catalog-clean');
  const source={...catalogItem('Modul',44),id:'old',model:'P-1'};
  const target={...source,id:'new'};
  const mappings=[{fromId:'old',toId:'new'}];
  const preview=change=>clean.preview({catalog:{items:[source,{...target,...change}]},mappings});
  const ok=preview({});
  assert.equal(ok.canApply,true);
  for(const change of [{model:'P-2'},{uom:'m'},{uom:null}]){
    const conflict=preview(change);
    assert.equal(conflict.canApply,false);
    assert.notEqual(conflict.planHash,ok.planHash);
  }
  const inactive={...source,active:false};
  assert.equal(firstLine(analyze('document-plan',{text:'2 kos Modul model:P-1'},{materials:[],catalog:[inactive]}).result).price,null);
});
