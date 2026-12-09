(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.HTWorklist=factory();})(typeof globalThis!=='undefined'?globalThis:this,function(){
 function fold(value){return [...String(value||'')].map(ch=>String(ch).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')).join('');}
 function num(value){const n=Number(String(value).replace(',','.'));return Number.isFinite(n)?n:null;}
 const objects={
  vticnica:{keys:['vticnic'], unit:'kos'},
  kabel:{keys:['kabel','kabla'], unit:'m'},
  luc:{keys:['luc','svetil'], unit:'kos'},
  stikalo:{keys:['stikal'], unit:'kos'}
 };
 function defaultRules(){
  return {
   addons:{material:true, travel:true},
   templates:{
    vticnica:{dobava:'Dobava vtičnice {brand} 230 V/16 A, vključno z nosilcem in okvirjem', montaza:'Montaža in priklop vtičnice'},
    kabel:{dobava:'Dobava instalacijskega kabla {section}', vleka:'Vleka in polaganje instalacijskega kabla'},
    luc:{dobava:'Dobava nadgradne LED stropne svetilke', demontaza:'Demontaža obstoječega svetila', montaza:'Montaža in priklop novega svetila'},
    stikalo:{dobava:'Dobava stikala {brand}', montaza:'Montaža in priklop stikala', demontaza:'Demontaža obstoječega stikala'}
   },
   addonLines:[
    {key:'material', name:'Drobni montažni in vezni material', qty:1, uom:'kpl'},
    {key:'travel', name:'Prevoz in prihod na objekt', qty:1, uom:'kpl'}
   ]
  };
 }
 function rulesOf(custom){
  const base=defaultRules();
  const extra=custom&&typeof custom==='object'?custom:{};
  return {
   addons:{...base.addons, ...(extra.addons||{})},
   templates:{...base.templates, ...(extra.templates||{})},
   addonLines:Array.isArray(extra.addonLines)&&extra.addonLines.length?extra.addonLines:base.addonLines
  };
 }
 function maskSection(text){
  const sections=[];
  const masked=String(text).replace(/(\d+)\s*[x×]\s*(\d+(?:[.,]\d+)?)/gi,(all,a,b)=>{sections.push(a+' × '+String(b).replace('.',',')+' mm²');return ' ';});
  return {text:masked, section:sections[0]||''};
 }
 function takeQty(text){
  const patterns=[[/(\d+(?:[.,]\d+)?)\s*kos\b/i,'kos'],[/cca\s*(\d+(?:[.,]\d+)?)\s*m\b/i,'m'],[/(\d+(?:[.,]\d+)?)\s*m\b/i,'m'],[/(\d+(?:[.,]\d+)?)\s*x\b/i,'kos']];
  for(const [re,uom] of patterns){
   const match=text.match(re);
   if(!match) continue;
   return {qty:num(match[1]), uom, rest:text.replace(match[0],' ')};
  }
  return {qty:1, uom:'', rest:text};
 }
 function objectKey(folded){
  if(/vticnic/.test(folded)) return 'vticnica';
  if(/(^| )kabel|(^| )kabla/.test(folded)) return 'kabel';
  if(/stikal/.test(folded)) return 'stikalo';
  if(/(^| )luc|svetil/.test(folded)) return 'luc';
  return '';
 }
 function worksOf(folded, key){
  const found=[];
  const add=name=>{if(!found.includes(name)) found.push(name);};
  if(/dobav/.test(folded)) add('dobava');
  if(/montaz|priklop/.test(folded)) add('montaza');
  if(/demontaz|starih/.test(folded)) add('demontaza');
  if(/vlek|polagan/.test(folded)) add('vleka');
  if(/programir/.test(folded)) add('programiranje');
  if(/menjav/.test(folded)){add('dobava');add('demontaza');add('montaza');}
  if(key==='kabel'&&found.includes('vleka')) add('dobava');
  return ['dobava','demontaza','montaza','vleka','programiranje'].filter(name=>found.includes(name));
 }
 function tidyBrand(text){
  return String(text||'').replace(/vtičnic\w*|kabl\w*|luč\w*|luc\w*|svetil\w*|stikal\w*/ig,' ').replace(/\s+/g,' ').trim().split(' ').filter(Boolean).map(word=>fold(word)==='tem'?'TEM':word.charAt(0).toUpperCase()+word.slice(1)).join(' ');
 }
 function fill(template, ctx){
  return String(template||'').replaceAll('{brand}', ctx.brand?ctx.brand+' ':'').replaceAll('{section}', ctx.section||'').replace(/\s+/g,' ').trim();
 }
 function phraseOf(raw){return fold(raw).replace(/\d+(?:[.,]\d+)?/g,' ').replace(/[^a-z0-9]+/g,' ').replace(/\s+/g,' ').trim();}
 function learnedFor(memory, phrase, slot){
  return (memory||[]).find(row=>row&&fold(row.phrase)&&phrase.includes(fold(row.phrase))&&(!row.slot||row.slot===slot));
 }
 function catalogHit(search, catalog, name){
  if(typeof search!=='function') return null;
  const hits=search(catalog||[], name)||[];
  return hits[0]&&hits[0].item?hits[0].item:null;
 }
 function priceOf(item){const value=item&&(item.price??item.activePrice);return value==null||value===''||!Number.isFinite(Number(value))?null:Number(value);}
 function fromCatalog(base, item){
  if(!item) return {...base, confidence:base.confidence??85, price:null, priceSuggested:true};
  return {...base, name:item.desc||item.label||base.name, uom:item.uom||base.uom, price:priceOf(item), refId:item.id||'', refKind:item.kind||'manual', confidence:92, priceSuggested:true};
 }
 function recipeLines(item, qty, catalog, recipes){
  const recipe=(recipes||[]).find(row=>row&&row.confirmed&&item&&row.catalogId===item.id);
  if(!recipe) return null;
  const lines=(recipe.parts||[]).map(part=>{
   const found=(catalog||[]).find(row=>row.id===part.catalogId);
   if(!found) return null;
   return {name:found.desc||found.label||found.name||'', qty:Math.round(qty*Number(part.perUnit||1)*1000)/1000, uom:found.uom||'kos', price:priceOf(found), refId:found.id, refKind:found.kind||'manual', confidence:94, slot:'sestava', generated:true, priceSuggested:true};
  }).filter(Boolean);
  return lines.length?lines:null;
 }
 function predmet(keys){
  const bits=[];
  if(keys.has('vticnica')) bits.push('dobava in montaža vtičnic');
  if(keys.has('kabel')) bits.push('izvedba kabelske povezave');
  if(keys.has('luc')) bits.push('menjava stropnih svetil');
  if(keys.has('stikalo')) bits.push('dobava in montaža stikal');
  if(!bits.length) return '';
  const body=bits.length===1?bits[0]:bits.slice(0,-1).join(', ')+' ter '+bits.at(-1);
  return body.charAt(0).toUpperCase()+body.slice(1)+'.';
 }
 function parseLine(raw){
  const original=String(raw||'').trim();
  if(!original) return null;
  const masked=maskSection(original);
  const paren=masked.text.match(/\(([^)]*)\)/);
  const body=paren?masked.text.replace(paren[0],' '):masked.text;
  const qty=takeQty(body);
  const folded=fold(original);
  const key=objectKey(folded);
  const works=worksOf(folded, key);
  return {original, phrase:phraseOf(original), key, works, qty:qty.qty||1, uom:qty.uom||(objects[key]&&objects[key].unit)||'kos', brand:tidyBrand(qty.rest), section:masked.section};
 }
 function lineFrom(parsed, slot, template, memory, search, catalog){
  const known=learnedFor(memory, parsed.phrase, slot);
  const name=known?known.name:fill(template, parsed);
  const base={name, desc:name, qty:parsed.qty, uom:known&&known.uom?known.uom:parsed.uom, price:known&&known.price!=null?known.price:null, discount:0, vat:null, generated:true, generatedPhrase:parsed.phrase, generatedSlot:slot, generatedName:name, confidence:known?96:85, priceSuggested:true, refId:known&&known.catalogId||''};
  if(known&&known.catalogId) return base;
  return fromCatalog(base, catalogHit(search, catalog, name));
 }
 function prepare(text, options={}){
  const rules=rulesOf(options.rules);
  const search=options.search;
  const catalog=options.catalog||[];
  const recipes=options.recipes||[];
  const memory=options.memory||[];
  const groups=[];
  const keys=new Set();
  String(text||'').split(/\r?\n/).map(line=>line.trim()).filter(Boolean).forEach(raw=>{
   const parsed=parseLine(raw);
   if(!parsed) return;
   if(parsed.key) keys.add(parsed.key);
   let lines;
   const objectQuery={vticnica:'vtičnica',kabel:'kabel',luc:'svetilka',stikalo:'stikalo'};
   const main=catalogHit(search, catalog, objectQuery[parsed.key]||parsed.original);
   const fromRecipe=recipeLines(main, parsed.qty, catalog, recipes);
   if(fromRecipe) lines=fromRecipe.map(row=>({...row, generatedPhrase:parsed.phrase, generatedName:row.name}));
   else if(parsed.key&&parsed.works.length){
    const templates=rules.templates[parsed.key]||{};
    lines=parsed.works.filter(slot=>templates[slot]).map(slot=>lineFrom(parsed, slot, templates[slot], memory, search, catalog));
   }else lines=[{name:parsed.original, desc:parsed.original, qty:parsed.qty, uom:parsed.uom, price:null, discount:0, vat:null, generated:true, generatedPhrase:parsed.phrase, generatedSlot:'', generatedName:parsed.original, confidence:40, priceSuggested:true}];
   groups.push({source:raw, lines});
  });
  const lines=groups.flatMap(group=>group.lines);
  rules.addonLines.forEach(addon=>{
   if(rules.addons[addon.key]===false) return;
   const base={name:addon.name, desc:addon.name, qty:addon.qty, uom:addon.uom, price:null, discount:0, vat:null, generated:true, generatedPhrase:'', generatedSlot:addon.key, generatedName:addon.name, confidence:80, priceSuggested:true};
   const row=fromCatalog(base, catalogHit(search, catalog, addon.name));
   row.confidence=row.refId?88:80;
   lines.push(row);
   groups.push({source:'', lines:[row]});
  });
  return {subject:predmet(keys), groups, lines};
 }
 return {fold, parseLine, prepare, defaultRules, predmet};
});
