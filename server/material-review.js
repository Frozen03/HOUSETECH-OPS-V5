const crypto=require('crypto');
const itemIdentity=require('./item-identity');
const {numeric}=require('./review-core');
const {assertOwner}=require('./knowledge-context');
const {price:catalogPrice}=require('./knowledge-matching');
const storedPrice=value=>catalogPrice({activePrice:value});
const {labels}=itemIdentity;
const norm=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/\s+/g,' ').trim();
const unit=itemIdentity.unitKey;
function revision(materials,catalog){return crypto.createHash('sha256').update(JSON.stringify({materials,catalog})).digest('hex');}
// Sum the stored decimal quantities at their original precision. A binary
// rounding artefact (0.1 + 0.2) must not create an inventory movement.
function quantitySum(values){
 if(values.length<2)return values[0]??0;
 let total=0n,scale=0;
 for(const value of values){
  const [mantissa,exponent='0']=String(value).split('e');
  const [whole,fraction='']=mantissa.split('.');
  const places=fraction.length-Number(exponent);
  if(places>scale){
   total*=10n**BigInt(places-scale);
   scale=places;
  }
  total+=BigInt(whole+fraction)*10n**BigInt(scale-places);
 }
 return Number(total+'e-'+scale);
}
// Old balances can be negative. Missing or corrupt data must not become a zero.
function stockSummary(mats){
 const balances=[],fullBalances=[];
 for(const m of mats){
  const full=Object.hasOwn(m,'lastFullQty')?m.lastFullQty:0;
  if(!numeric(m.qty)||!numeric(full))return {qty:null,stockIssue:'Preveri izvorno zalogo za '+m.name+'.'};
  balances.push(Number(m.qty));fullBalances.push(Number(full));
 }
 const qty=quantitySum(balances),lastFullQty=quantitySum(fullBalances);
 if(!Number.isFinite(qty)||!Number.isFinite(lastFullQty))return {qty:null,stockIssue:'Vsota zalog je prevelika.'};
 return {qty,lastFullQty};
}
// An already linked catalog entry and its stock record represent one article.
// Distinct articles cannot acquire model or unit metadata by merging.
const amendable={model:null,sku:null,gtin:null,brand:null,capacity:'rating:volume',voltage:'rating:voltage',power:'rating:power',coreCount:'rating:coreCount',crossSection:'rating:crossSection'};
function comparison(mats,cats,choices=targets(mats,cats),reader=itemIdentity){
 const articles=new Map(mats.map(m=>[m.id,[m]]));
 for(const c of cats){
  if(articles.has(c.materialId))articles.get(c.materialId).push(c);
  else articles.set('catalog:'+c.id,[c]);
 }
 const groups=[...articles.values()].map(group=>({record:group[0],fields:Object.assign({},...group.map(r=>reader.describe(r).fields))}));
 const missingDetails=[];
 const add=(x,field)=>missingDetails.push({id:x.id,source:mats.includes(x)?'material':'catalog',name:x.name,field,label:labels[field]});
 if(groups.length>1){
  for(const [key,rating] of Object.entries(amendable)){
   const known=g=>g.fields[key]||rating&&g.fields[rating];
   if(groups.some(known))for(const g of groups)if(!known(g))add(g.record,key);
  }
 }
 for(const x of [...mats,...cats])if(!unit(x.uom))add(x,'uom');
 const missing=[...new Set(missingDetails.map(detail=>detail.field))];
 const prices=[...new Set([...mats.map(m=>m.price),...cats.map(c=>c.activePrice)].map(storedPrice).filter(p=>p!=null))];
 const priceChoiceRequired=prices.length>1||new Set(choices.map(t=>t.price)).size>1;
 return {missing,missingDetails,articles:groups.length,prices,priceChoiceRequired};
}
function assertPriceChoice(row,materials,catalog){
 const mats=materials.filter(m=>row.materialIds.includes(m.id)),cats=catalog.filter(c=>row.catalogIds.includes(c.id));
 if(comparison(mats,cats).priceChoiceRequired&&row.priceConfirmed!==true)throw Error('Cene se razlikujejo. Izberi ceno ciljnega artikla ali potrdi ročno ceno.');
}
// Only the server's private copies are amended. Recompute the missing fields
// from those sources, never trust the submitted list or overwrite a value.
function fillMissing(row,edit,materials,catalog){
 assertOwner(row);assertOwner(edit);
 const {source,id,field,value}=edit;
 const mats=members(row.materialIds,materials,new Set()),cats=members(row.catalogIds,catalog,new Set());
 const missing=comparison(mats,cats).missingDetails;
 if(!missing.some(x=>x.source===source&&x.id===id&&x.field===field))throw Error('Dopolni le manjkajoč podatek iz izbranega vira.');
 if(typeof value!=='string'||!value.trim()||value.length>200||/[\u0000-\u001f]/.test(value))throw Error('Vnesi veljavno besedilo do 200 znakov.');
 const record=(source==='material'?mats:cats).find(x=>x.id===id);
 const updated={...record,[field]:value.trim()};
 itemIdentity.assertNoConflicts([...mats,...cats].map(x=>x===record?updated:x));
 record[field]=updated[field];
}
function variant(x,source,reader=itemIdentity){
 const f=reader.describe(x).fields;
 const volume=f['rating:volume']?f['rating:volume']+' L':null;
 const original=key=>f[key]&&itemIdentity.display(x,key,f[key]);
 const details=[original('brand'),original('model'),f.sku&&'Šifra '+original('sku'),f.gtin&&'GTIN '+original('gtin'),volume].filter(Boolean).join(' · ');
 return {id:x.id,source,materialId:source==='material'?x.id:x.materialId||null,name:x.name,...itemIdentity.properties(x),
  volume,details,uom:x.uom,qty:x.qty??null,price:storedPrice(x.activePrice??x.price),
  category:x.category||'',aliasNames:[...(x.aliasNames||[])],purchasePrice:storedPrice(x.purchasePrice??x.costPrice)};
}
function targets(mats,cats){
 const rows=[],links=new Map(mats.map(m=>[m.id,[]]));
 for(const c of cats)links.get(c.materialId)?.push(c);
 for(const m of mats){
  const linked=links.get(m.id);
  if(!linked.length)rows.push({key:'m:'+m.id,materialId:m.id,name:m.name,price:storedPrice(m.price)});
  for(const c of linked)rows.push({key:'c:'+c.id,materialId:m.id,catalogId:c.id,name:m.name,price:storedPrice(c.activePrice??m.price)});
 }
 for(const c of cats)if(!links.has(c.materialId))
   rows.push({key:'c:'+c.id,catalogId:c.id,name:c.name,price:storedPrice(c.activePrice)});
 return rows;
}
function proposals(raw,materials,catalog){
 return proposedRows(raw,materials,catalog,itemIdentity.readScope());
}
function proposedRows(raw,materials,catalog,reader){
 if(!Array.isArray(raw))throw new Error('Neveljaven predlog AI.');
 const inventory=new Map(),prices=new Map(),links=new Map();
 // Keep first-match semantics for explicit IDs and catalog order for implicit links.
 for(const m of materials)if(!inventory.has(m.id))inventory.set(m.id,m);
 for(const [index,c] of catalog.entries()){
  if(c.kind!=='MATERIAL')continue;
  if(!prices.has(c.id))prices.set(c.id,c);
  if(!links.has(c.materialId))links.set(c.materialId,[]);
  links.get(c.materialId).push({index,c});
 }
 const seen=new Set();return raw.map(r=>{
  const stockKeys=new Set(r.materialIds||[]),catalogKeys=new Set(r.catalogIds||[]);
  const materialIds=[...stockKeys],catalogIds=[...catalogKeys];
  const mats=materialIds.map(id=>inventory.get(id)),cats=catalogIds.map(id=>prices.get(id));
  if(!materialIds.length&&!catalogIds.length||mats.some(m=>!m)||cats.some(c=>!c))throw new Error('AI je predlagal neobstoječ material.');
  // Include every link so publishing never leaves a second active catalog for the same stock item.
  for(const c of cats)if(c.materialId&&!stockKeys.has(c.materialId)){
   const m=inventory.get(c.materialId);
   if(m){stockKeys.add(m.id);materialIds.push(m.id);mats.push(m);}
  }
  const linked=materialIds.length===1?links.get(materialIds[0])||[]:
    materialIds.flatMap(id=>links.get(id)||[]).sort((a,b)=>a.index-b.index);
  for(const {c} of linked)if(!catalogKeys.has(c.id)){
   catalogKeys.add(c.id);catalogIds.push(c.id);cats.push(c);
  }
  const records=[...mats,...cats];
  reader.assertNoConflicts(records);
  for(const id of [...materialIds.map(id=>'m:'+id),...catalogIds.map(id=>'c:'+id)]){if(seen.has(id))throw new Error('Ista postavka je v več predlogih.');seen.add(id);}
  const name=String(r.name||records[0].name).trim();if(!name||name.length>300)throw new Error('Neveljaven naziv materiala.');
  reader.assertNoConflicts([...records,{name}]);
  if(r.priceCatalogId&&!cats.some(c=>c.id===r.priceCatalogId))throw new Error('Predlagana cena nima veljavnega izvora.');
  const chosen=cats.find(c=>c.id===r.priceCatalogId)||cats[0];
  const price=storedPrice(chosen?.activePrice??(mats.find(m=>m.id===chosen?.materialId)||mats[0])?.price);
  const {qty,stockIssue}=stockSummary(mats);
  const choices=targets(mats,cats);
  return {id:crypto.randomUUID(),materialIds,catalogIds,name,uom:records.find(x=>unit(x.uom))?.uom||'',category:String(r.category||records[0].category||'MATERIAL').slice(0,100),
   price:price==null?null:Number(price),priceCatalogId:chosen?.id||null,reason:String(r.reason||'Preglej naziv in povezavo s cenikom.').slice(0,1500),
   targets:choices,comparison:comparison(mats,cats,choices,reader),variants:[...mats.map(x=>variant(x,'material',reader)),...cats.map(x=>variant(x,'catalog',reader))],qty,...(stockIssue?{stockIssue}:{}),selected:false};
 });
}
// Conservative local matching: normalize punctuation and dimension formatting,
 // never remove model numbers, brands, electrical ratings or decimal values.
function identity(name){
 return norm(name).replace(/[×✕]/g,'x').replace(/(\d)\s*x\s*(?=\d)/g,'$1x').replace(/(\d),(?=\d)/g,'$1.').replace(/\s*mm[²2]\b/g,' mm2').replace(/\s+/g,' ').trim();
}
function linkedIdentityConflicts(materials,catalog,reader){
 const byId=new Map(materials.map(m=>[m.id,m]));
 const pairs=[];
 for(const c of catalog){
  const m=byId.get(c.materialId);
  if(c.kind!=='MATERIAL'||!m)continue;
  const issues=reader.issuesIn([m,c]);
  if(issues.length)pairs.push({left:{...variant(m,'material',reader),kind:'material'},right:{...variant(c,'catalog',reader),kind:'catalog'},reason:issues[0].message,issues});
 }
 return pairs;
}
function exactGroups(materials,catalog){
 const reader=itemIdentity.readScope();
 return grouped(materials,catalog,reader,linkedIdentityConflicts(materials,catalog,reader));
}
function grouped(materials,catalog,reader,conflicts){
 const groups=new Map(),byId=new Map(materials.map(m=>[m.id,m]));
 const keyFor=(name,uom)=>identity(name)+'|'+unit(uom||'kos');
 const ensure=(key,name)=>{if(!groups.has(key))groups.set(key,{materialIds:[],catalogIds:[],name});return groups.get(key);};
 for(const m of materials)ensure(keyFor(m.name,m.uom),m.name).materialIds.push(m.id);
 for(const c of catalog.filter(c=>c.kind==='MATERIAL')){
  const m=byId.get(c.materialId);
  ensure(m?keyFor(m.name,m.uom):keyFor(c.name,c.uom),c.name).catalogIds.push(c.id);
 }
 const blockedM=new Set(conflicts.map(p=>p.left.id)),blockedC=new Set(conflicts.map(p=>p.right.id));
 for(const c of catalog)if(blockedM.has(c.materialId))blockedC.add(c.id);
 const byCatalog=new Map(catalog.map(c=>[c.id,c]));
 return [...groups.values()].filter(g=>!g.materialIds.some(id=>blockedM.has(id))&&!g.catalogIds.some(id=>blockedC.has(id))&&!reader.issuesIn([...g.materialIds.map(id=>byId.get(id)),...g.catalogIds.map(id=>byCatalog.get(id))]).length).sort((a,b)=>norm(a.name).localeCompare(norm(b.name),'sl')).map(g=>({...g,reason:g.materialIds.length>1||g.catalogIds.length>1?'Ujemanje normaliziranega naziva in enote. Pred združitvijo preveri proizvajalca, model, mere in cene.':'Uskladitev povezave materiala in cenika.'}));
}
function possibleMatches(materials,catalog){
 const reader=itemIdentity.readScope();
 return matches(materials,catalog,reader,linkedIdentityConflicts(materials,catalog,reader));
}
function analyze(materials,catalog){
 const reader=itemIdentity.readScope();
 const conflicts=linkedIdentityConflicts(materials,catalog,reader);
 const groups=grouped(materials,catalog,reader,conflicts);
 return {
  revision:revision(materials,catalog),
  proposals:proposedRows(groups,materials,catalog,reader),
  possibleMatches:matches(materials,catalog,reader,conflicts)
 };
}
function matches(materials,catalog,reader,pairs){
 const materialIds=new Set(materials.map(m=>m.id));
 const entries=[...materials.map(m=>({id:m.id,name:m.name,uom:m.uom,kind:'material'})),...catalog.filter(c=>c.kind==='MATERIAL'&&!materialIds.has(c.materialId)).map(c=>({id:c.id,name:c.name,uom:c.uom,kind:'catalog'}))];
 const byRecord=new Map([...materials.map(m=>['material:'+m.id,m]),...catalog.map(c=>['catalog:'+c.id,c])]);
 const buckets=new Map(),seen=new Set();
 // Abbreviations are only a search hint. They are never used as an exact
 // group key or to substitute a catalog price.
 function tokens(name){
  let value=identity(name);
  if(reader.describe(name).fields['rating:volume']){
   value=value.replace(/\b(\d+(?:\.\d+)?)\s*l\b/g,'$1 l').replace(/\bizm\b\.?/g,'izmenjevalnika');
  }
  return value.match(/[a-zčšž0-9.]+/g)||[];
 }
 for(const e of entries){
  const words=[...new Set(tokens(e.name))].sort();
  const key=unit(e.uom||'kos')+'|'+words.join(' ');
  const bucket=buckets.get(key)||[];
  for(const other of bucket.slice(0,30)){
   const issues=reader.issuesIn([byRecord.get(other.kind+':'+other.id),byRecord.get(e.kind+':'+e.id)]);
   if(!issues.length&&identity(other.name)===identity(e.name))continue;
   const pair=[other.kind+':'+other.id,e.kind+':'+e.id].sort().join('|');if(seen.has(pair))continue;seen.add(pair);
   pairs.push({left:other,right:e,issues,reason:issues[0]?.message||'Podobna naziva. Pred združitvijo ročno preveri obe postavki.'});
   if(pairs.length>=300)return pairs;
  }
  bucket.push(e);buckets.set(key,bucket);
 }
 return pairs;
}
function members(ids,source,used){
 if(!Array.isArray(ids))throw Error('Neveljavni člani skupine.');
 const wanted=new Set(ids);
 const found=source.filter(x=>wanted.has(x.id));
 if(ids.length!==wanted.size||found.length!==ids.length||new Set(found.map(x=>x.id)).size!==ids.length)
  throw Error('Člani skupine so se spremenili. Ponovi pregled.');
 for(const x of found){
  assertOwner(x);
  if(typeof x.id!=='string'||!x.id.trim()||x.id==='__proto__'||used.has(x.id))throw Error('Neveljaven ali večkrat izbran član skupine.');
  if(x.mappedTo||x.archivedAt||x.active===false||x.archived)throw Error('Arhiviranega artikla ni mogoče ponovno združiti.');
  used.add(x.id);
 }
 return found;
}
function apply(rows,{materials,catalog,prices},email,{requireTarget=false}={}){
 if(!Array.isArray(rows)||!rows.length)throw Error('Izberi veljavne predloge.');
 materials=structuredClone(materials);catalog=structuredClone(catalog);prices=structuredClone(prices);
 const materialAliases={},catalogAliases={},archived=[],adjustments=[];
 const usedM=new Set(),usedC=new Set(),activeIds=new Set(materials.map(m=>m.id));
 for(const row of rows){
  assertOwner(row);
  const mats=members(row.materialIds,materials,usedM),cats=members(row.catalogIds,catalog,usedC);
  if(!mats.length&&!cats.length)throw new Error('Material se je spremenil. Ponovi pregled.');
  if(cats.some(c=>c.kind!=='MATERIAL'||c.materialId&&!row.materialIds.includes(c.materialId))||
     catalog.some(c=>c.kind==='MATERIAL'&&row.materialIds.includes(c.materialId)&&!row.catalogIds.includes(c.id)))
   throw Error('Povezave med zalogo in cenikom so se spremenile. Ponovi pregled.');
  if(typeof row.name!=='string'||!row.name.trim()||row.name.length>300)throw Error('Preveri naziv materiala.');
  itemIdentity.assertNoConflicts([...mats,...cats,{name:row.name,uom:row.uom}]);
  const check=comparison(mats,cats);
  if(check.missing.length)throw new Error('Dopolni identiteto pred združitvijo ('+check.missing.map(field=>labels[field]).join(', ')+').');
  if(typeof row.uom!=='string'||!unit(row.uom)||[...mats,...cats].some(x=>typeof x.uom!=='string'))throw Error('Preveri merske enote izbranih artiklov.');
  if(Object.hasOwn(row,'priceConfirmed')&&check.priceChoiceRequired&&row.priceConfirmed!==true)throw Error('Izberi in potrdi ceno.');
  if(materials.some(m=>!row.materialIds.includes(m.id)&&norm(m.name)===norm(row.name)&&unit(m.uom)===unit(row.uom)))throw new Error('Predlagani naziv že pripada drugemu artiklu. V pregled vključi tudi ta duplikat.');
  const {qty:oldQty,lastFullQty,stockIssue}=stockSummary(mats);
  if(stockIssue)throw Error(stockIssue);
  const count=row.countedQty===''?null:row.countedQty;
  if(count!=null&&(!Number.isFinite(count)||count<0||!Number.isFinite(count-oldQty)))throw Error('Neveljavna prešteta zaloga.');
  const qty=count??oldQty;
  const price=row.price??null;if(price!=null&&(!Number.isFinite(price)||price<0))throw new Error('Neveljavna cena.');
  const choices=targets(mats,cats);
  const target=choices.find(x=>x.key===row.targetKey);
  if((row.targetKey!=null||requireTarget&&choices.length>1)&&!target)throw Error('Ciljni artikel mora biti del pregledane skupine.');
  const m=mats.find(x=>x.id===target?.materialId)||mats[0]||{id:crypto.randomUUID(),qty:0,lastFullQty:0},c=cats.find(x=>x.id===target?.catalogId)||cats[0]||{id:crypto.randomUUID(),kind:'MATERIAL',vat:22};
  const attributes=Object.assign({},...[...mats,...cats].map(itemIdentity.properties));
  if(row.attributes){
   if(check.articles!==1||mats.length>1||cats.length>1)throw Error('Podatke popravi na posameznem artiklu pred združitvijo.');
   for(const [field,value] of Object.entries(row.attributes)){
    const aliases={sku:['articleNumber','partNumber','manufacturerPartNumber'],brand:['manufacturer','znamka','proizvajalec'],model:['modelNumber','modelId','modelCode']};
    if(!Object.hasOwn(aliases,field)||typeof value!=='string'||!value.trim()||value.length>200)
     throw Error('Neveljaven popravek identitete.');
    if(field==='sku'&&[...materials,...catalog].some(x=>!mats.includes(x)&&!cats.includes(x)&&x.active!==false&&!x.mappedTo&&
       (!x.kind||x.kind==='MATERIAL')&&itemIdentity.describe(x).fields.sku===norm(value)))
     throw Error('Šifra že pripada drugemu artiklu. Primerjaj artikla pred spremembo.');
    for(const alias of aliases[field])if(Object.hasOwn(attributes,alias))attributes[alias]=value;
    attributes[field]=value;
   }
  }
  Object.assign(m,attributes);Object.assign(c,attributes);
  const aliasNames=[...new Set(mats.flatMap(x=>[x.name,...(x.aliasNames||[])]))].filter(n=>n!==row.name);
  const aliasIds=[...new Set(mats.flatMap(x=>[x.id,...(x.aliasIds||[])]))].filter(id=>id!==m.id);
  const history=cats.flatMap(x=>[...(x.priceHistory||[]),{price:x.activePrice??null,source:'material-merge-previous',catalogId:x.id,at:Date.now()}]);
  // Some older stock records never had a catalog entry, or still have a distinct manual price.
  for(const x of mats){
   const listed=cats.find(c=>c.materialId===x.id)?.activePrice;
   for(const previous of new Set([x.price,prices[x.id]])){
    if(previous!=null&&previous!==listed)history.push({price:previous,source:'material-stock-previous',materialId:x.id,at:Date.now()});
   }
  }
  Object.assign(m,{name:row.name,uom:row.uom,category:row.category,price,qty,lastFullQty,aliasNames,aliasIds,updatedAt:Date.now()});
  if(qty!==oldQty)adjustments.push({type:'inventory',materialId:m.id,name:m.name,uom:m.uom,qtyBefore:oldQty,qtyAfter:qty,qtyDelta:quantitySum([qty,-oldQty]),by:email,reason:'Potrjena inventurna uskladitev v pregledu materiala'});
  Object.assign(c,{name:row.name,uom:row.uom,category:row.category,materialId:m.id,activePrice:price,priceHistory:[...history,{price,by:email,at:Date.now(),source:'confirmed-material-review',materialIds:row.materialIds,catalogIds:row.catalogIds}]});
  for(const id of [m.id,...aliasIds]){
   if(typeof id!=='string'||id==='__proto__'||Object.hasOwn(materialAliases,id)||activeIds.has(id)&&!row.materialIds.includes(id))throw Error('Preveri stare povezave materiala.');
   materialAliases[id]=m.id;delete prices[id];
  }
  for(const x of cats){catalogAliases[x.id]=c.id;if(x.id!==c.id)archived.push({...x,mergedInto:c.id});}
  materials=materials.filter(x=>!row.materialIds.includes(x.id));materials.push(m);catalog=catalog.filter(x=>!row.catalogIds.includes(x.id));catalog.push(c);prices[m.id]=price;
 }
 return {materials,catalog,prices,materialAliases,catalogAliases,archived,adjustments};
}
module.exports={targets,revision,proposals,exactGroups,possibleMatches,identity,apply,fillMissing,assertPriceChoice,variant,analyze};
