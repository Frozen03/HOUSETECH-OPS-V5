const crypto=require('node:crypto');
const itemIdentity=require('./item-identity');
const kb=require('./knowledge-housetech');
const norm=s=>String(s||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const tokens=s=>norm(s).split(' ').filter(Boolean);
const unit=s=>({kom:'kos',pcs:'kos',m2:'m²',m3:'m³',ur:'h',x:'kos',meter:'m',met:'m'}[String(s||'').trim().toLowerCase()]||String(s||'').trim().toLowerCase());
const service=s=>/^(delo\b|priprava|monta[zž]|vezav|vrtan|program|merit|izvedb|priklop|demonta[zž]|servis)/i.test(s)||['installation','mounting','commissioning'].includes(kb.classifyPhase(s));
function signature(s){
 return String(s||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
 .replace(/(\d),(\d)/g,'$1.$2').replace(/×/g,'x')
 .replace(/(\d)\s*x\s*(\d+(?:\.\d+)?)/g,' $1x$2 ')
 .replace(/mm\s*[²2](?!\w)/g,' ').replace(/nym[\s-]*j/g,'nymj')
 .replace(/\b(nik|p)\s*-?\s*(\d+)\b/g,'$1 $2')
 .replace(/([a-z])(\d)/g,'$1 $2').replace(/(\d)([a-z])/g,'$1 $2')
 .replace(/[^a-z0-9.]+/g,' ').trim().split(/\s+/).filter(Boolean);
}
function match(name,catalog,kind,uom,identities){
 const a=signature(name),key=a.slice().sort().join(' ');
 const cable=s=>{const n=String(s).toLowerCase().replace(/×/g,'x').replace(/,/g,'.');const m=n.match(/\b(\d+)\s*x\s*(\d+(?:\.\d+)?)/);return m?m[1]+'x'+Number(m[2]):null;};
 const spec=cable(name),nym=/\bnym[\s-]*j\b/i.test(name);
 const consumable=s=>{const n=norm(s);return /\bmaterial\b/.test(n)&&/\b(drobni|potrosni|montazni)\b/.test(n)&&n.split(' ').every(t=>['drobni','potrosni','montazni','material','in'].includes(t));};
 const numbers=a.filter(t=>/\d/.test(t)),requested=itemIdentity.describe({name,uom});
 const ranked=catalog.map(i=>{
 const b=signature(i.name), exact=key===b.slice().sort().join(' ');
 const evidence=itemIdentity.compareDescriptions(requested,identities?.get(i)||itemIdentity.describe(i));
 const compatible=!evidence.conflicts.length&&(!uom||!i.uom||itemIdentity.unitKey(uom)===itemIdentity.unitKey(i.uom));
 const same=i.kind===kind||(kind==='STORITVE'&&['DELO','MERITVE','PROGRAMIRANJE','PREVOZ'].includes(i.kind));
 let score=0;
 if(compatible){
 if(nym&&spec){if(/\bnym[\s-]*j\b/i.test(i.name)&&cable(i.name)===spec&&same)score=exact?1:.94;}
 else if(consumable(name)&&consumable(i.name)&&same)score=exact?1:.86;
 else if(!numbers.some(t=>!b.includes(t))){const overlap=a.filter(t=>b.includes(t)).length;score=exact&&same?1:same?Math.min(.74,overlap/Math.max(a.length,b.length,1)):0;}
 // A similar item with unspecified technical attributes is a suggestion, not a quoted price.
 if((uom&&!i.uom)||evidence.unverified.some(k=>k!=='unit'&&k!=='kind'))score=Math.min(score,.74);
 }
 return {i,score};
 }).sort((a,b)=>b.score-a.score);
 const first=ranked[0],second=ranked[1];
 return {item:first&&first.score>=.75&&(!second||first.score-second.score>=.10)?first.i:null,suggestion:first&&first.score>=.45?first.i.name:null};
}
function category(s){
 const n=norm(s);
 if(/ajax|alarm|fibra|vlom/.test(n))return 'Alarmni sistem';
 if(/domofon|dom enot/.test(n))return 'Domofonski sistem';
 if(/poe|switch|utp|cat6|nym|kanal|montazni material/.test(n))return 'Omrežje in inštalacijski material';
 if(/kamera|videonadzor|nvr|sd kartic/.test(n))return 'Videonadzor';
 if(/ubiquiti|unifi|wifi|omrez|switch|router/.test(n))return 'Omrežje';
 if(/svetil|razsvet|dali|led trak/.test(n))return 'Razsvetljava';
 if(/knx|shelly|pametn/.test(n))return 'Pametne inštalacije';
 if(/kabel|vodnik|vticnic|doz|varovalk|stikal/.test(n))return 'Elektroinštalacije';
 return 'Ostala dela in material';
}
function prepare(text,catalog=[],materials=[],rules=[]){
 const questions=[],groups=[],optionalItems=[],id=()=>crypto.randomUUID();
 const linked=new Set(catalog.filter(i=>i.kind==='MATERIAL').map(i=>String(i.materialId||'')));
 const pool=[...catalog,...materials.filter(m=>!linked.has(String(m.id))&&!catalog.some(i=>i.kind==='MATERIAL'&&norm(i.name)===norm(m.name))).map(m=>({name:m.name,kind:'MATERIAL',materialId:m.id,uom:m.uom,activePrice:null}))];
 const identities=new Map(pool.map(i=>[i,itemIdentity.describe(i)]));
 let explicit='',globalInstall=false,optionalSection=false;
 const lines=String(text).split(/\r?\n|;/).map(s=>s.trim().replace(/^[-•]\s*/, '')).filter(Boolean);
 const installOnly=/^dobav[ao]\s*(?:in|&|\+)\s*monta[zž][ao][.!]?$/i;
 if(lines.length&&installOnly.test(lines[lines.length-1])&&!lines.some(line=>/^(opcijsk[oaie]|opcija|dodatna možnost|po želji|predlog|predlagano)\b/i.test(line))){globalInstall=true;lines.pop();}
 function group(name){let g=groups.find(g=>g.name===name);if(!g){g={name,rows:[],install:false};groups.push(g);}return g;}
 function row(name,kind,qty,uom){
 const m=match(name,pool,kind,uom,identities),learned=m.item?null:require('./confirmed-learning').resolve(rules,name,catalog,kind,uom),item=m.item||learned?.item;
 if(item)kind=item.kind;
 if(!item)questions.push((m.suggestion?'Preveri podobno postavko: '+m.suggestion+' za ':'Ni zanesljivega ujemanja v ceniku: ')+name);
 return {id:id(),description:item?.name||name,detail:'',kind,qty,uom:unit(uom||item?.uom||'kos'),price:item?.activePrice??null,catalogId:item?.id||'',refId:item?.materialId||item?.serviceId||item?.id||'',taxCategory:kind==='MATERIAL'?'goods':'service',confirmed:false,sourceText:name,priceSource:item?.activePrice!=null?'company-catalog':null,...(learned?{learningRuleId:learned.ruleId}:{})};
 }
 for(let line of lines){
 const optional=line.match(/^(opcijsk[oaie]|opcija|dodatna možnost|po želji|predlog|predlagano)\b\s*[:–-]?\s*(.*)$/i);
 if(optional){optionalSection=!optional[2];if(optional[2])optionalItems.push({sourceText:line,description:optional[2],status:/^predlog|^predlagano/i.test(optional[1])?'proposed':'optional',qty:null,price:null,confirmed:false});continue;}
 if(optionalSection){if(/^(?:obvezno|zahtevano|sklop)\b\s*[:–-]/i.test(line)){optionalSection=false;}else{optionalItems.push({sourceText:line,description:line,status:'optional',qty:null,price:null,confirmed:false});continue;}}
 if(installOnly.test(line)){if(explicit)group(explicit).install=true;else globalInstall=true;continue;}
 if(/^(?:sklop\s*[:–-]\s*)/i.test(line)||/^[^:]{1,100}:$/.test(line)){explicit=line.replace(/^sklop\s*[:–-]\s*/i,'').replace(/:$/,'').trim();continue;}
 let install=/\bdobav[ao]\s*(?:in|&|\+)\s*monta[zž][ao]\b/i.test(line);
 line=line.replace(/\bdobav[ao]\s*(?:in|&|\+)\s*monta[zž][ao]\b/ig,'').replace(/^[\s:,-]+|[\s:,-]+$/g,'');
 if(!line)continue;
 const q=line.match(/^(\d+(?:[.,]\d+)?)\s*(kos|kom|kpl|m²|m2|m³|m3|m|h|ur|x)\s*(?=\S)(.+)$/i)||null;
 const tail=!q&&line.match(/^(.+?)\s+(\d+(?:[.,]\d+)?)\s*(kos|kom|kpl|m²|m2|m³|m3|m|h|ur)$/i);
 let name=(q?q[3]:tail?tail[1]:line).replace(/\bdahu\b/ig,'Dahua').replace(/\bdom enota\b/ig,'domofonska enota'),qty=q?Number(q[1].replace(',','.')):tail?Number(tail[2].replace(',','.')):null,uom=q?q[2]:tail?tail[3]:null;
 let alternatives=[],detail='';
 name=name.replace(/\(([^()]*)\)/g,(_,p)=>{const a=p.replace(/^(?:ali|alternativa\s*:?)\s*/i,'').trim();if(/^(ali\b|alternativa\b)/i.test(p)||match(a,pool,'MATERIAL',null,identities).item){alternatives.push(a);}else{detail+=(detail?'; ':'')+p;if(!/^\d|^(?:barva|dimenzija|opomba|tip)\b/i.test(p))questions.push('Preveri, ali je oklepaj alternativa ali opomba: '+p);}return ' ';});
 const parts=name.split(/\s+ali\s+/i).map(s=>s.trim()).filter(Boolean);name=parts.shift()||line;alternatives.push(...parts.map(a=>/^\d+\s*MP$/i.test(a)&&/\d+\s*MP$/i.test(name)?name.replace(/\d+\s*MP$/i,a):a));
 const extra=/\s+\+\s+monta[zž]ni material$/i.test(name);if(extra)name=name.replace(/\s+\+\s+monta[zž]ni material$/i,'');
 const kind=service(name)?'STORITVE':'MATERIAL',g=group(explicit||category(name)),item=row(name,kind,qty,uom);
 item.sourceText=line;
 for(const warning of kb.getDependencyWarnings(name).warnings)questions.push(warning.warning);
 if(detail)item.detail=[item.detail,detail].filter(Boolean).join('; ');
 if(alternatives.length)item.alternatives=[...new Set(alternatives)].map(a=>{const alt=row(a,kind,qty,uom);return {id:id(),name:alt.description,description:alt.detail||'',price:alt.price==null?null:alt.price,refId:alt.refId,catalogId:alt.catalogId};});
 g.rows.push(item);if(extra)g.rows.push(row('Drobni montažni material','MATERIAL',null,null));if(install)g.install=true;
 }
 const items=[];
 for(const g of groups){
 if(!g.rows.length)continue;
 if((globalInstall||g.install)&&g.rows.some(i=>i.kind==='MATERIAL')&&!g.rows.some(i=>i.kind==='STORITVE'&&/monta|priklop|izvedb/i.test(i.description))){
 const labour=row('Montaža '+g.name,'STORITVE',null,null);g.rows.push(labour);
 }
 items.push({id:id(),type:'section',description:g.name,name:g.name},...g.rows);
 }
 if(items.some(i=>i.type!=='section'&&(i.qty==null||i.price==null)))questions.push('Dopolni manjkajoče načrtovane količine in cene.');
 if(items.some(i=>i.alternatives?.some(a=>a.price==null)))questions.push('Dopolni cene alternativ.');
 for(const item of optionalItems)questions.push('Ni vključeno v obvezne postavke ('+(item.status==='optional'?'opcijsko':'predlagano')+'): '+item.description+'. Dodaj ročno po potrditvi.');
 return {items,optionalItems,questions:[...new Set(questions)]};
}
module.exports={prepare};
