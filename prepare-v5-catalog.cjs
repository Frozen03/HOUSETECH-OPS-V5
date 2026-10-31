// Read-only analysis of private references. Only explicit spreadsheet catalog sheets seed new items.
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const {extract,catalogProposal}=require('../server/v5-documents');
const root=path.resolve(__dirname,'..');
(async()=>{
 const dir=path.join(root,'podatki'),rows=[],errors=[];
 for(const name of fs.readdirSync(dir)){if(!/\.(pdf|xlsx|xls|csv)$/i.test(name))continue;try{rows.push(...await extract({path:path.join(dir,name),originalname:name}));}catch(e){errors.push({name,error:e.message});}}
 const current=JSON.parse(fs.readFileSync(path.join(root,'server/data/finance_catalog.json'),'utf8'));
 const proposals=catalogProposal(rows,current.items),seed=proposals.filter(p=>p.sourceType==='reference-list'&&!p.needsReview).map(p=>({name:p.name,description:p.description,kind:p.kind,uom:p.uom,category:p.category,activePrice:p.proposedPrice,
  sourceDigest:crypto.createHash('sha256').update(fs.readFileSync(path.join(dir,p.sourceFile))).digest('hex'),sourceSheet:p.sourceSheet,sourceRow:p.sourceRow}));
 const anonymize=r=>{const copy={...r};if(copy.sourceFile){const source=path.join(dir,copy.sourceFile);copy.sourceDigest=crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex');copy.sourceFile='Referenca '+copy.sourceDigest.slice(0,12);}if(copy.history)copy.history=copy.history.map(anonymize);copy.existingId=null;return copy;};
 fs.mkdirSync(path.join(root,'server/seeds'),{recursive:true});fs.writeFileSync(path.join(root,'server/seeds/catalog-review-v5.json'),JSON.stringify({version:5,items:proposals.map(anonymize)},null,2));
 fs.mkdirSync(path.join(root,'server/seeds'),{recursive:true});fs.writeFileSync(path.join(root,'server/seeds/catalog-v5.json'),JSON.stringify({version:5,source:'explicit-reference-catalogs',items:seed},null,2));
 fs.mkdirSync(path.join(root,'tmp/v5-reference'),{recursive:true});fs.writeFileSync(path.join(root,'tmp/v5-reference/catalog-review.json'),JSON.stringify({files:fs.readdirSync(dir).length,rows:rows.length,proposals,errors},null,2));
 console.log(JSON.stringify({rows:rows.length,seedItems:seed.length,reviewItems:proposals.length,needsReview:proposals.filter(p=>p.needsReview).length,errors}));
})().catch(e=>{console.error(e);process.exitCode=1;});
