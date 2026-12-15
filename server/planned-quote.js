const crypto=require('node:crypto');
const norm=s=>String(s||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const tokens=s=>norm(s).split(' ').filter(Boolean);
const unit=s=>({kom:'kos',m2:'m²',m3:'m³',ur:'h',x:'kos'}[s]||s);
const service=s=>/^(monta[zž]|vezav|vrtan|program|merit|izvedb|priklop|demonta[zž]|servis)/i.test(s);
function match(name,catalog,kind){
 const a=tokens(name), n=norm(name);
 const ranked=catalog.filter(i=>i.kind===kind).map(i=>{
 const b=tokens(i.name), exact=norm(i.name)===n;
 const overlap=a.filter(t=>b.includes(t)).length;
 const conflict=a.filter(t=>/\d/.test(t)).some(t=>!b.includes(t))||b.filter(t=>/\d/.test(t)).some(t=>!a.includes(t));
 return {i,score:exact?1:conflict?0:overlap/Math.max(a.length,b.length,1)};
 }).sort((a,b)=>b.score-a.score);
 const first=ranked[0],second=ranked[1];
 return {item:first&&first.score>=.75&&(!second||first.score-second.score>=.12)?first.i:null,suggestion:first&&first.score>=.45?first.i.name:null};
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
function prepare(text,catalog=[],materials=[]){
 const questions=[],groups=[],id=()=>crypto.randomUUID();
 const linked=new Set(catalog.filter(i=>i.kind==='MATERIAL').map(i=>String(i.materialId||'')));
 const pool=[...catalog,...materials.filter(m=>!linked.has(String(m.id))&&!catalog.some(i=>i.kind==='MATERIAL'&&norm(i.name)===norm(m.name))).map(m=>({name:m.name,kind:'MATERIAL',materialId:m.id,uom:m.uom,activePrice:null}))];
 let explicit='',globalInstall=false;
 const lines=String(text).split(/\r?\n|;/).map(s=>s.trim().replace(/^[-•]\s*/, '')).filter(Boolean);
 const installOnly=/^dobav[ao]\s*(?:in|&|\+)\s*monta[zž][ao][.!]?$/i;
 if(lines.length&&installOnly.test(lines[lines.length-1])){globalInstall=true;lines.pop();}
 function group(name){let g=groups.find(g=>g.name===name);if(!g){g={name,rows:[],install:false};groups.push(g);}return g;}
 function row(name,kind,qty,uom){
 const m=match(name,pool,kind),item=m.item;
 if(!item)questions.push((m.suggestion?'Preveri podobno postavko: '+m.suggestion+' za ':'Ni zanesljivega ujemanja v ceniku: ')+name);
 return {id:id(),description:item?.name||name,detail:item&&norm(item.name)!==norm(name)?name:'',kind,qty,uom:unit(uom||item?.uom||'kos'),price:item?.activePrice??null,catalogId:item?.id||'',refId:item?.materialId||item?.serviceId||item?.id||'',taxCategory:kind==='MATERIAL'?'goods':'service',confirmed:false};
 }
 for(let line of lines){
 if(installOnly.test(line)){if(explicit)group(explicit).install=true;else globalInstall=true;continue;}
 if(/^(?:sklop\s*[:–-]\s*)/i.test(line)||/^[^:]{1,100}:$/.test(line)){explicit=line.replace(/^sklop\s*[:–-]\s*/i,'').replace(/:$/,'').trim();continue;}
 let install=/\bdobav[ao]\s*(?:in|&|\+)\s*monta[zž][ao]\b/i.test(line);
 line=line.replace(/\bdobav[ao]\s*(?:in|&|\+)\s*monta[zž][ao]\b/ig,'').replace(/^[\s:,-]+|[\s:,-]+$/g,'');
 if(!line)continue;
 const q=line.match(/^(\d+(?:[.,]\d+)?)\s*(kos|kom|kpl|m²|m2|m³|m3|m|h|ur|x)\s*(?=\S)(.+)$/i)||null;
 const tail=!q&&line.match(/^(.+?)\s+(\d+(?:[.,]\d+)?)\s*(kos|kom|kpl|m²|m2|m³|m3|m|h|ur)$/i);
 let name=(q?q[3]:tail?tail[1]:line).replace(/\bdahu\b/ig,'Dahua').replace(/\bdom enota\b/ig,'domofonska enota'),qty=q?Number(q[1].replace(',','.')):tail?Number(tail[2].replace(',','.')):null,uom=q?q[2]:tail?tail[3]:null;
 let alternatives=[],detail='';
 name=name.replace(/\(([^()]*)\)/g,(_,p)=>{const a=p.replace(/^(?:ali|alternativa\s*:?)\s*/i,'').trim();if(/^(ali\b|alternativa\b)/i.test(p)||match(a,pool,'MATERIAL').item){alternatives.push(a);}else{detail+=(detail?'; ':'')+p;if(!/^\d|^(?:barva|dimenzija|opomba|tip)\b/i.test(p))questions.push('Preveri, ali je oklepaj alternativa ali opomba: '+p);}return ' ';});
 const parts=name.split(/\s+ali\s+/i).map(s=>s.trim()).filter(Boolean);name=parts.shift()||line;alternatives.push(...parts.map(a=>/^\d+\s*MP$/i.test(a)&&/\d+\s*MP$/i.test(name)?name.replace(/\d+\s*MP$/i,a):a));
 const extra=/\s+\+\s+monta[zž]ni material$/i.test(name);if(extra)name=name.replace(/\s+\+\s+monta[zž]ni material$/i,'');
 const kind=service(name)?'STORITVE':'MATERIAL',g=group(explicit||category(name)),item=row(name,kind,qty,uom);
 if(detail)item.detail=[item.detail,detail].filter(Boolean).join('; ');
 if(alternatives.length)item.alternatives=[...new Set(alternatives)].map(a=>{const alt=row(a,kind,qty,uom);return {id:id(),name:alt.description,description:alt.detail||alt.description,price:alt.price==null||qty==null?null:Math.round(alt.price*qty*100)/100,refId:alt.refId,catalogId:alt.catalogId};});
 g.rows.push(item);if(extra)g.rows.push(row('Drobni montažni material','MATERIAL',null,'kpl'));if(install)g.install=true;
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
 return {items,questions:[...new Set(questions)]};
}
module.exports={prepare};
