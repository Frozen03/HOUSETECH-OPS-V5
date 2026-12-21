const crypto=require('crypto');
const itemIdentity=require('./item-identity');
const {numeric}=require('./review-core');
const {assertOwner}=require('./knowledge-context');
const storedPrice=value=>require('./knowledge-matching').price({activePrice:value});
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
function comparison(mats,cats){
 const articles=new Map(mats.map(m=>[m.id,[m]]));
 for(const c of cats){
  if(articles.has(c.materialId))articles.get(c.materialId).push(c);
  else articles.set('catalog:'+c.id,[c]);
 }
 const groups=[...articles.values()].map(group=>Object.assign({},...group.map(r=>itemIdentity.describe(r).fields)));
 const missing=[];
 if(groups.length>1){
  for(const key of ['model','sku','gtin','brand']){
   if(groups.some(g=>g[key])&&groups.some(g=>!g[key]))missing.push(key);
  }
  if([...mats,...cats].some(x=>!unit(x.uom)))missing.push('enota');
 }
 return {missing,articles:groups.length,prices:[...new Set([...mats.map(m=>m.price),...cats.map(c=>c.activePrice)].map(storedPrice).filter(p=>p!=null))]};
}
function targets(mats,cats){
 const rows=[];
 for(const m of mats){
  const linked=cats.filter(c=>c.materialId===m.id);
  if(!linked.length)rows.push({key:'m:'+m.id,materialId:m.id,name:m.name,price:storedPrice(m.price)});
  for(const c of linked)rows.push({key:'c:'+c.id,materialId:m.id,catalogId:c.id,name:m.name,price:storedPrice(c.activePrice??m.price)});
 }
 for(const c of cats)if(!mats.some(m=>m.id===c.materialId))
   rows.push({key:'c:'+c.id,catalogId:c.id,name:c.name,price:storedPrice(c.activePrice)});
 return rows;
}
function proposals(raw,materials,catalog){
 if(!Array.isArray(raw))throw new Error('Neveljaven predlog AI.');
 const seen=new Set();return raw.map(r=>{
  const materialIds=[...new Set(r.materialIds||[])],catalogIds=[...new Set(r.catalogIds||[])];
  const mats=materialIds.map(id=>materials.find(m=>m.id===id)),cats=catalogIds.map(id=>catalog.find(c=>c.id===id&&c.kind==='MATERIAL'));
  if(!materialIds.length&&!catalogIds.length||mats.some(m=>!m)||cats.some(c=>!c))throw new Error('AI je predlagal neobstoječ material.');
  // Include every link so publishing never leaves a second active catalog for the same stock item.
  for(const c of cats)if(c.materialId&&!materialIds.includes(c.materialId)){const m=materials.find(m=>m.id===c.materialId);if(m){materialIds.push(m.id);mats.push(m);}}
  for(const c of catalog)if(c.kind==='MATERIAL'&&materialIds.includes(c.materialId)&&!catalogIds.includes(c.id)){catalogIds.push(c.id);cats.push(c);}
  const records=[...mats,...cats];if(new Set(records.map(x=>unit(x.uom||'kos'))).size!==1)throw new Error('Združitev različnih merskih enot ni dovoljena.');
  itemIdentity.assertNoConflicts(records);
  for(const id of [...materialIds.map(id=>'m:'+id),...catalogIds.map(id=>'c:'+id)]){if(seen.has(id))throw new Error('Ista postavka je v več predlogih.');seen.add(id);}
  const name=String(r.name||records[0].name).trim();if(!name||name.length>300)throw new Error('Neveljaven naziv materiala.');
  itemIdentity.assertNoConflicts([...records,{name}]);
  if(r.priceCatalogId&&!cats.some(c=>c.id===r.priceCatalogId))throw new Error('Predlagana cena nima veljavnega izvora.');
  const chosen=cats.find(c=>c.id===r.priceCatalogId)||cats[0];
  const price=storedPrice(chosen?.activePrice??(mats.find(m=>m.id===chosen?.materialId)||mats[0])?.price);
  const {qty,stockIssue}=stockSummary(mats);
  return {id:crypto.randomUUID(),materialIds,catalogIds,name,uom:records[0].uom||'kos',category:String(r.category||records[0].category||'MATERIAL').slice(0,100),
   price:price==null?null:Number(price),priceCatalogId:chosen?.id||null,reason:String(r.reason||'Preglej naziv in povezavo s cenikom.').slice(0,1500),
   targets:targets(mats,cats),comparison:comparison(mats,cats),variants:records.map(x=>({id:x.id,name:x.name,...itemIdentity.properties(x),uom:x.uom,qty:x.qty??null,price:storedPrice(x.activePrice??x.price)})),qty,...(stockIssue?{stockIssue}:{}),selected:false};
 });
}
// Conservative local matching: normalize punctuation and dimension formatting,
 // never remove model numbers, brands, electrical ratings or decimal values.
function identity(name){
 return norm(name).replace(/[×✕]/g,'x').replace(/(\d)\s*x\s*(?=\d)/g,'$1x').replace(/(\d),(?=\d)/g,'$1.').replace(/\s*mm[²2]\b/g,' mm2').replace(/\s+/g,' ').trim();
}
function unitConflicts(materials,catalog){
 const byId=new Map(materials.map(m=>[m.id,m]));
 return catalog.filter(c=>c.kind==='MATERIAL'&&byId.has(c.materialId)).flatMap(c=>{const m=byId.get(c.materialId);return unit(m.uom||'kos')===unit(c.uom||'kos')?[]:[{left:{id:m.id,name:m.name,uom:m.uom,kind:'material'},right:{id:c.id,name:c.name,uom:c.uom,kind:'catalog'},reason:'Različni merski enoti – ročno uskladi material in cenik; združitev ni dovoljena.'}];});
}
function linkedIdentityConflicts(materials,catalog){
 const byId=new Map(materials.map(m=>[m.id,m]));
 return catalog.filter(c=>c.kind==='MATERIAL'&&byId.has(c.materialId)).flatMap(c=>{const m=byId.get(c.materialId),keys=itemIdentity.compare(m,c).conflicts.filter(k=>k!=='unit');return keys.length?[{left:{id:m.id,name:m.name,uom:m.uom,kind:'material'},right:{id:c.id,name:c.name,uom:c.uom,kind:'catalog'},reason:'Različni identiteti ('+keys.join(', ')+') – združitev ni dovoljena.'}]:[];});
}
function exactGroups(materials,catalog){
 const groups=new Map(),byId=new Map(materials.map(m=>[m.id,m]));
 const keyFor=(name,uom)=>identity(name)+'|'+unit(uom||'kos');
 const ensure=(key,name)=>{if(!groups.has(key))groups.set(key,{materialIds:[],catalogIds:[],name});return groups.get(key);};
 for(const m of materials)ensure(keyFor(m.name,m.uom),m.name).materialIds.push(m.id);
 for(const c of catalog.filter(c=>c.kind==='MATERIAL')){
  const m=byId.get(c.materialId);
  const sameUnit=m&&unit(m.uom||'kos')===unit(c.uom||'kos');
  ensure(keyFor(sameUnit?m.name:c.name,c.uom),c.name).catalogIds.push(c.id);
 }
 const conflicts=[...unitConflicts(materials,catalog),...linkedIdentityConflicts(materials,catalog)],blockedM=new Set(conflicts.map(p=>p.left.id)),blockedC=new Set(conflicts.map(p=>p.right.id));
 for(const c of catalog)if(blockedM.has(c.materialId))blockedC.add(c.id);
 const byCatalog=new Map(catalog.map(c=>[c.id,c]));
 return [...groups.values()].filter(g=>!g.materialIds.some(id=>blockedM.has(id))&&!g.catalogIds.some(id=>blockedC.has(id))&&!itemIdentity.conflictsIn([...g.materialIds.map(id=>byId.get(id)),...g.catalogIds.map(id=>byCatalog.get(id))]).length).sort((a,b)=>norm(a.name).localeCompare(norm(b.name),'sl')).map(g=>({...g,reason:g.materialIds.length>1||g.catalogIds.length>1?'Ujemanje normaliziranega naziva in enote. Pred združitvijo preveri proizvajalca, model, mere in cene.':'Uskladitev povezave materiala in cenika.'}));
}
function possibleMatches(materials,catalog){
 const materialIds=new Set(materials.map(m=>m.id));
 const entries=[...materials.map(m=>({id:m.id,name:m.name,uom:m.uom,kind:'material'})),...catalog.filter(c=>c.kind==='MATERIAL'&&!materialIds.has(c.materialId)).map(c=>({id:c.id,name:c.name,uom:c.uom,kind:'catalog'}))];
 const byRecord=new Map([...materials.map(m=>['material:'+m.id,m]),...catalog.map(c=>['catalog:'+c.id,c])]);
 const buckets=new Map(),pairs=[...unitConflicts(materials,catalog),...linkedIdentityConflicts(materials,catalog)],seen=new Set();
 const tokens=s=>identity(s).match(/[a-zčšž0-9.]+/g)||[];
 const signature=s=>tokens(s).filter(t=>/\d/.test(t)).sort().join('|');
 for(const e of entries){
  const words=[...new Set(tokens(e.name))].sort();
  const key=unit(e.uom||'kos')+'|'+signature(e.name)+'|'+words.join(' ');
  const bucket=buckets.get(key)||[];
  for(const other of bucket.slice(0,30)){
   if(identity(other.name)===identity(e.name)){
    const fields=itemIdentity.compare(byRecord.get(other.kind+':'+other.id),byRecord.get(e.kind+':'+e.id)).conflicts;
    if(fields.length){pairs.push({left:other,right:e,reason:'Različni identiteti ('+fields.join(', ')+') – združitev ni dovoljena.'});if(pairs.length>=300)return pairs;}
    continue;
   }
   const pair=[other.kind+':'+other.id,e.kind+':'+e.id].sort().join('|');if(seen.has(pair))continue;seen.add(pair);
   pairs.push({left:other,right:e,reason:'Enake besede in tehnične številke v drugačnem vrstnem redu; potreben ročni pregled.'});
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
  if(typeof row.uom!=='string'||!unit(row.uom)||[...mats,...cats].some(x=>typeof x.uom!=='string'||unit(x.uom)!==unit(row.uom)))
   throw Error('Preveri merske enote izbranih artiklov.');
  itemIdentity.assertNoConflicts([...mats,...cats,{name:row.name,uom:row.uom}]);
  const check=comparison(mats,cats);
  if(check.missing.length)throw new Error('Dopolni identiteto pred združitvijo ('+check.missing.join(', ')+').');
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
module.exports={targets,revision,proposals,exactGroups,possibleMatches,identity,apply};
