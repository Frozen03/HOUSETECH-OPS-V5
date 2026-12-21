const crypto=require('node:crypto');
const itemIdentity=require('./item-identity');
const kb=require('./knowledge-housetech');
const norm=s=>String(s||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const {quantity,workKind}=require('./field-notes');
const {createMatcher,price}=require('./knowledge-matching');
function category(s){
 const n=norm(s);
 if(/kamer|bulletcam|domecam|turretcam|videonadzor|nvr|sd kartic/.test(n))return 'Videonadzor';
 if(/ajax|alarm|fibra|vlom/.test(n))return 'Alarmni sistem';
 if(/domofon|dom enot/.test(n))return 'Domofonski sistem';
 if(/poe|switch|utp|cat6|nym|kanal|montazni material/.test(n))return 'Omrežje in inštalacijski material';
 if(/zaluz|sencil/.test(n))return 'Žaluzije in senčila';
 if(/polnilnic|polnilc|wallbox/.test(n))return 'Polnilnice';
 if(/ubiquiti|unifi|wifi|omrez|switch|router/.test(n))return 'Omrežje';
 if(/svetil|razsvet|dali|led trak/.test(n))return 'Razsvetljava';
 if(/knx|shelly|pametn/.test(n))return 'Pametne inštalacije';
 if(/kabel|vodnik|vticnic|doz|varovalk|stikal/.test(n))return 'Elektroinštalacije';
 return 'Ostala dela in material';
}
// Use loose wording only to flag a possible duplicate. Never use it to
// identify a catalog item, change quantities or infer a price.
function reviewIdentity(name,item){
 const plain=norm(name);
 if(item.phase==='installation' && !item.catalogId && (!item.uom||item.uom==='kos') &&
    /^(?:predpriprava|predprirpava|priprava) (?:za )?(?:ev )?(?:polnilnic[aeo]|polnilc[aeo]|wallbox)$/.test(plain)){
  return ['ev-preparation',null];
 }
 return [item.catalogId||itemIdentity.nameKey(name),item.uom];
}
function prepare(text,catalog=[],materials=[],rules=[],lookup=createMatcher(catalog,materials,rules)){
 const questions=new Set(),groups=new Map(),optionalItems=[],seen=new Map(),id=()=>crypto.randomUUID();
 const lines=String(text).split(/\r?\n|;/).map((text,index)=>({text:text.trim(),number:index+1})).filter(line=>line.text);
 if(lines.length>2000)throw new Error('Razdeli spisek na največ 2000 vrstic.');
 let explicit='',globalInstall=null,optionalSection='';
 const supplyInstall=/\bdobav[ao]\s*(?:in|&|\+)\s*monta[zž][ao]\b/i;
 function group(name){
  if(!groups.has(name))groups.set(name,{name,rows:[],install:null});
  return groups.get(name);
 }
 function row(name,kind,qty,uom,source,status='required',allowPrice=true){
  const match=allowPrice?lookup({name,kind,uom}):{suggestions:[]};
  const item=match.item, amount=price(item);
  if(item)kind=item.kind;
  if(!item && match.suggestions.length)questions.add('Preveri podobne postavke za '+name+' — '+match.suggestions.map(s=>s.name).join(', ')+'.');
  if(!item && !match.suggestions.length)questions.add('Ni zanesljivega ujemanja v ceniku za '+name+'.');
  const description=item?.name||name;
  const unit=itemIdentity.unitKey(uom||item?.uom)||null;
  const warnings=kb.getDependencyWarnings({text:name,models:[description],lengthM:unit==='m'?qty:null});
  for(const w of warnings.warnings)questions.add(w.warning);
  return {id:id(),description,detail:'',kind,qty,uom:unit,price:amount,catalogId:item?.id||'',
    refId:item?.materialId||item?.serviceId||item?.id||'',taxCategory:kind==='MATERIAL'?'goods':'service',
    status,phase:warnings.phase,confirmed:false,sourceText:source.text,sourceLine:source.number,
    sourceAlias:allowPrice&&name.length<=200?name:null,sourceUnit:uom||null,sourceKind:kind,
    priceSource:amount==null?null:'company-catalog',matchSource:match.source||null,
    suggestions:match.suggestions,...(match.ruleId?{learningRuleId:match.ruleId}:{})};
 }
 for(const source of lines){
  let line=source.text.replace(/^[-•]\s*/,'');
  const optional=line.match(/^(opcijsk[oaie]|opcija|dodatna možnost|po želji|predlog|predlagano)\b\s*[:–-]?\s*(.*)$/i);
  if(/^(?:obvezno|zahtevano|sklop)\b\s*[:–-]/i.test(line))optionalSection='';
  if(optional || optionalSection){
   const status=optional?(/^pred/i.test(optional[1])?'proposed':'optional'):optionalSection;
   const content=optional?optional[2]:line;
   if(!content){optionalSection=status;continue;}
   const q=quantity(content);
   optionalItems.push({sourceText:source.text,sourceLine:source.number,description:content,status,
     qty:q.qty,uom:q.uom,price:null,confirmed:false});
   continue;
  }
  line=line.replace(/^(obvezno|zahtevano)\s*[:–-]\s*/i,'');
  if(!line){explicit='';continue;}
  if(/^(?:sklop\s*[:–-]\s*)/i.test(line)||/^[^:]{1,100}:$/.test(line)){
   explicit=line.replace(/^sklop\s*[:–-]\s*/i,'').replace(/:$/,'').trim();continue;
  }
  const install=supplyInstall.test(line);
  if(install){
   line=line.replace(supplyInstall,'').replace(/^[\s:,.!-]+|[\s:,.!-]+$/g,'');
   if(!line){if(explicit)group(explicit).install=source;else globalInstall=source;continue;}
  }
  const {name:raw,qty,uom}=require('./quote-sources').noteQuantity(line);
  if(!raw)throw new Error('V vrstici '+source.number+' manjka naziv postavke.');
  let name=raw.replace(/\bdahu\b/ig,'Dahua').replace(/\bdom enota\b/ig,'domofonska enota');
  const alternatives=[],details=[];
  name=name.replace(/\(([^()]*)\)/g,(_,p)=>{
   if(/^(ali\b|alternativa\b)/i.test(p))alternatives.push(p.replace(/^(?:ali|alternativa\s*:?)\s*/i,'').trim());
   else details.push(p);
   return ' ';
  }).trim();
  // Only an explicit choice introduces an alternative. An unverified qualifier
  // (colour, model, voltage...) must not be stripped to obtain a catalog price.
  name=name.replace(/\b(\d+)\s*(?:\/|ali)\s*(\d+)\s*MP\b/i,'$1 MP ali $2 MP');
  const parts=qty==null&&/^\d+\s+ali\s+\d+/.test(name)?[name]:name.split(/\s+ali\s+/i).map(s=>s.trim()).filter(Boolean);
  name=parts.shift()||line;
  alternatives.push(...parts.map(a=>/^\d+\s*MP$/i.test(a)&&/\d+\s*MP$/i.test(name)?name.replace(/\d+\s*MP$/i,a):a));
  const extra=/\s+\+\s+monta[zž]ni material$/i.test(name);
  if(extra)name=name.replace(/\s+\+\s+monta[zž]ni material$/i,'');
  const kind=workKind(name),g=group(explicit||category(name));
  const item=row(name,kind,qty,uom,source,'required',!details.length);
  if(details.length){item.detail=details.join('; ');questions.add('Preveri opis in izvedbo za '+source.text+'.');}
  const fingerprint=JSON.stringify([explicit,...reviewIdentity(name,item),item.kind,item.detail]);
  if(seen.has(fingerprint)){
   const first=seen.get(fingerprint);
   questions.add('Možen dvojnik v vrsticah '+first.sourceLine+' in '+source.number+' — '+name+'. Obe vrstici sta ohranjeni.');
   first.possibleDuplicate=item.possibleDuplicate=true;
  }else seen.set(fingerprint,item);
  if(alternatives.length){
   item.alternatives=[...new Set(alternatives.filter(Boolean))].map(a=>{
    const alt=row(a,workKind(a),qty,uom,source,'alternative',!details.length);
    return {...alt,name:alt.description,description:alt.detail};
   });
   questions.add('Preveri izbiro za '+source.text+'. Alternative se ne prištejejo.');
  }
  g.rows.push(item);
  if(extra)g.rows.push(row('Drobni montažni material','MATERIAL',null,null,source));
  if(install)g.install=source;
 }
 const items=[];
 for(const g of groups.values()){
  if(!g.rows.length)continue;
  if((globalInstall||g.install)&&g.rows.some(i=>i.kind==='MATERIAL')&&!g.rows.some(i=>i.kind!=='MATERIAL'&&/monta|priklop|izvedb/i.test(i.description))){
   g.rows.push(row('Montaža '+g.name,'STORITVE',null,null,g.install||globalInstall));
  }
  items.push({id:id(),type:'section',description:g.name,name:g.name},...g.rows);
 }
 const rows=items.filter(i=>i.type!=='section');
 if(rows.length>2000)throw new Error('Preveč postavk v predlogu.');
 const modelNames=rows.filter(i=>!i.alternatives).map(i=>i.description);
 for(const warning of kb.getDependencyWarnings({models:modelNames}).warnings){
  if(warning.id!=='led-length-meters')questions.add(warning.warning);
 }
 if(rows.some(i=>i.qty==null||i.price==null||!i.uom))questions.add('Dopolni manjkajoče količine, enote in cene.');
 if(rows.some(i=>i.alternatives?.some(a=>a.price==null)))questions.add('Dopolni cene alternativ.');
 for(const item of optionalItems)questions.add('Ni vključeno v obvezne postavke ('+(item.status==='optional'?'opcijsko':'predlagano')+'): '+item.description+'. Dodaj ročno po potrditvi.');
 return {items,optionalItems,questions:[...questions]};
}
module.exports={prepare};
