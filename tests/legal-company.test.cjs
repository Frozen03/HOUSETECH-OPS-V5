'use strict';
const issueFields=require('./legal-issue-fixture.cjs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {randomBytes}=require('node:crypto');
const {resolveLegalScope}=require('../server/legal/registry');
const company=require('../server/legal/company');
const check=require('../server/legal/document-check');
const {ensureSchema,putCollection}=require('../scripts/sandbox-init.cjs');
const a=company.configuration({HT_COMPANY_ID:'local-a',HT_TAX_JURISDICTION:'SI',HT_DEFAULT_LANGUAGE:'en'});
const b=company.configuration({HT_COMPANY_ID:'local-b',HT_TAX_JURISDICTION:'AT',HT_DEFAULT_LANGUAGE:'sl'});
const example={date:'2026-09-10',documentKind:'invoice',regime:'STANDARD',rateBps:2200,netCents:10000};
const {boot,tmp}=require('./company-instance.cjs');

test('LEG-10 company profile takes precedence over an explicit SI override',()=>{
  const companyProfiles={'local-a':a,'local-b':b};
  assert.equal(require('../server/legal/registry').loadDeclaredPack({status:'active',code:'AT',supported:true,packFile:'si-2026.json'}).ok,false);
  for(const companyId of ['local-b','unknown','__proto__','constructor','../local-a',null]){
    const query={...example,companyId,companyProfiles,jurisdiction:'SI'};
    assert.equal(resolveLegalScope(query).supported,false);
    const result=check.checkDocument(query);
    assert.equal(result.canIssue,false);
    assert.deepEqual(result.legalClauses,[]);
    assert.deepEqual(result.totalsByRate,[]);
  }
  assert.equal(check.checkDocument({...example,companyId:a.companyId,companyProfiles,language:'de'}).canIssue,true);
  assert.equal(resolveLegalScope({companyId:'x',companyProfiles:{x:{taxJurisdiction:'SI',currency:'USD'}},currency:'EUR'}).canIssue,false);
  assert.throws(()=>company.configuration({HT_COMPANY_ID:'local-a'}));
  assert.throws(()=>company.applyScope({companyId:a.companyId},b));
  assert.throws(()=>company.applyScope({companyProfiles},a));
});

test('LEG-10 directory and Postgres ownership checks reject unbound and mismatched stores',async t=>{
  const dir=tmp(t);
  company.checkDirectory(dir,a);
  company.checkDirectory(dir,{...a,language:'de'});
  assert.throws(()=>company.checkDirectory(dir,b));
  assert.throws(()=>company.checkDirectory(dir,null));
  const other=tmp(t);
  fs.writeFileSync(path.join(other,'users.json'),'{}');
  assert.throws(()=>company.checkDirectory(other,a));
  assert.equal(fs.existsSync(path.join(other,company.MARKER)),false);
  const {PGlite}=require('@electric-sql/pglite');
  const db=new PGlite();
  t.after(()=>db.close());
  await ensureSchema(db);
  await company.checkDatabase(db,a,true);
  await putCollection(db,'finance_docs.json',[{id:'one'}]);
  await assert.rejects(company.checkDatabase(db,a,true));
  await putCollection(db,company.MARKER,JSON.parse(fs.readFileSync(path.join(dir,company.MARKER))));
  await company.checkDatabase(db,a);
  await assert.rejects(company.checkDatabase(db,b));
  await assert.rejects(company.checkDatabase(db,null));
  assert.equal((await db.query("SELECT payload FROM ht_records WHERE collection='finance_docs.json'")).rows[0].payload.id,'one');
});

test('LEG-10 two real instances reject a foreign session, company override and SI approval in AT',{timeout:60000},async t=>{
  const secret=randomBytes(32).toString('hex');
  const first=await boot(t,a,secret),second=await boot(t,b,secret);
  assert.equal((await second.call('/finance/docs',undefined,first.token)).status,401);
  assert.equal((await first.call('/finance/docs',undefined,second.token)).status,401);
  const doc={...issueFields(example.date),id:'same',type:'invoice',status:'Izdano',date:example.date,customer:{name:'Demo',address:'Test'},
    items:[{id:'x',desc:'Delo',qty:1,price:100,vat:22,taxCategory:'service'}],
    taxProfile:{issuerStatus:'regular-si',recipientStatus:'consumer',country:'SI'}};
  const issued=await first.call('/finance/docs',[doc]);
  assert.equal(issued.status,200,JSON.stringify(issued.data).slice(0,400));
  const saved=JSON.parse(issued.data[0].legalSnapshot.payload);
  assert.equal(saved.companyId,a.companyId);
  assert.equal(saved.language,'en');
  assert.equal(saved.jurisdiction,'SI');
  assert.equal(saved.currency,'EUR');
  assert.equal((await first.call('/finance/docs',[{...issued.data[0],companyId:b.companyId}])).status,403);
  assert.equal((await second.call('/finance/docs',[doc])).status,400);
  assert.deepEqual((await second.call('/finance/docs')).data,[]);
  const atPreview=await second.call('/finance/v5/document-check',example);
  assert.equal(atPreview.data.canIssue,false);
  assert.deepEqual(atPreview.data.legalClauses,[]);
  const tax=await second.call('/finance/v5/tax-preview',doc);
  assert.equal(tax.data.items[0].tax.vat,null);
  assert.equal(tax.data.legalAdvisory.canIssue,false);
  assert.equal((await second.call('/finance/payroll/review',{kind:'settlement',date:example.date})).data.canIssue,false);
  assert.deepEqual((await second.call('/legal/compliance')).data.packs,[]);
  assert.equal((await second.call('/finance/v5/document-check',{...example,jurisdiction:'SI'})).status,403);
  assert.equal((await second.call('/finance/v5/document-issue',{...example,companyProfiles:{'local-b':a}})).status,403);
  assert.equal((await first.call('/finance/v5/document-check',{...example,currency:'USD'})).data.canIssue,false);
  assert.equal((await first.call('/finance/v5/document-check',{...example,language:'de'})).data.canIssue,true);
  const draft=await second.call('/finance/docs',[{...doc,status:'Osnutek'}]);
  assert.equal(draft.status,200);
  assert.equal(draft.data[0].companyId,b.companyId);
  assert.equal(draft.data[0].legalSnapshot,undefined);
  assert.equal((await first.call('/finance/docs')).data[0].status,'Izdano');
  assert.equal((await second.call('/finance/docs')).data[0].status,'Osnutek');
});

test('LEG-10 recovery cannot publish a different company’s verified backup',async t=>{
  const {recover}=require('../scripts/recovery.cjs');
  const root=tmp(t),source=path.join(root,'first'),destination=path.join(root,'copy');
  const env={DATA_BACKEND:'local-json',HT_COMPANY_ID:a.companyId,HT_TAX_JURISDICTION:a.taxJurisdiction};
  company.checkDirectory(source,a);
  fs.writeFileSync(path.join(source,'finance_docs.json'),'[]');
  const {checksum}=await recover({source,destination,action:'backup',env});
  const restore={source:destination,destination:path.join(root,'second'),action:'restore',checksum};
  await assert.rejects(recover({...restore,env:{...env,HT_COMPANY_ID:b.companyId}}),/podjetja/);
  assert.equal(fs.existsSync(restore.destination),false);
  await recover({...restore,env});
  company.checkDirectory(restore.destination,a,false);
});
