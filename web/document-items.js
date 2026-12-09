(function(root){
 const $=id=>document.getElementById(id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const number=v=>v===''||v==null?null:Number(v),money=v=>new Intl.NumberFormat('sl-SI',{style:'currency',currency:'EUR'}).format(v),qty=v=>new Intl.NumberFormat('sl-SI',{maximumFractionDigits:4}).format(v);
 let api,draft,index,originalItems;
 const picker={open:false,input:null,mode:'row',active:0,hits:[],query:'',rowIndex:-1};
 function foldChar(ch){return String(ch||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');}
 function fold(value){return [...String(value||'')].map(foldChar).join('');}
 function searchCatalog(catalog, query){
  const q=fold(query).trim();
  const words=q.split(/[^a-z0-9]+/).filter(Boolean);
  if(!words.length) return [];
  const hits=[];
  for(const item of catalog||[]){
   const name=fold(item.desc||item.label||'');
   const category=fold(item.category||'');
   const unit=fold(item.uom||'');
   const hay=name+' '+category+' '+unit;
   if(!words.every(word=>hay.includes(word))) continue;
   const tokens=hay.split(/[^a-z0-9]+/).filter(Boolean);
   let band=1;
   if(name===q) band=4;
   else if(q && name.startsWith(q)) band=3;
   else if(words.every(word=>tokens.some(token=>token.startsWith(word)))) band=2;
   hits.push({item, band, words});
  }
  hits.sort((a,b)=>{
   if(b.band!==a.band) return b.band-a.band;
   const ar=a.item.usage?.lastRank??1e9, br=b.item.usage?.lastRank??1e9;
   if(ar!==br) return ar-br;
   const ac=Number(a.item.usage?.count)||0, bc=Number(b.item.usage?.count)||0;
   if(bc!==ac) return bc-ac;
   return fold(a.item.desc||'').localeCompare(fold(b.item.desc||''),'sl');
  });
  return hits;
 }
 function values(){return {...draft,desc:$('itemName').value.trim(),detail:$('itemDescription').value.trim(),workCategory:$('itemCategory').value.trim(),uom:$('itemUnit').value.trim(),qty:number($('itemQuantity').value),price:number($('itemPrice').value),discount:number($('itemDiscount').value)??0,vat:number($('itemVat').value),taxCategory:$('itemTaxCategory').value};}
 function totals(){
  const row=values(),valid=row.price!=null&&Number.isFinite(row.price),discounted=valid?row.price*(1-row.discount/100):null;
  $('itemDiscountedPrice').textContent=discounted==null?'—':money(discounted);
  $('itemTotal').textContent=discounted==null||row.qty==null?'—':money(row.qty*discounted);
 }
 function open(editIndex=null){
  originalItems=api.items();index=editIndex;
  draft=index==null?{id:crypto.randomUUID(),refKind:'manual',refId:'',desc:'',detail:'',workCategory:'',qty:1,uom:'kos',price:null,discount:0,vat:api.defaultVat(),taxCategory:''}:{...originalItems[index]};
  $('itemEditorForm').reset();$('itemPrice').min=draft.advanceDeduction?'':'0';$('itemEditorError').textContent='';
  $('itemEditorTitle').textContent=index==null?'Nova postavka':'Uredi postavko';$('itemEditorSave').textContent=index==null?'Dodaj postavko':'Shrani spremembe';
  const options=api.catalog();$('itemCatalog').innerHTML='<option value="">Ročni vnos</option>'+options.map((o,i)=>`<option value="${i}">${esc(o.label)}</option>`).join('');
  const catalogIndex=options.findIndex(o=>o.kind===draft.refKind&&o.id===draft.refId);$('itemCatalog').value=catalogIndex<0?'':String(catalogIndex);
  for(const [id,key]of Object.entries({itemName:'desc',itemDescription:'detail',itemCategory:'workCategory',itemUnit:'uom',itemQuantity:'qty',itemPrice:'price',itemDiscount:'discount',itemVat:'vat',itemTaxCategory:'taxCategory'}))$(id).value=draft[key]??'';
  $('itemEditorForm').querySelector('details').open=false;totals();$('itemEditor').showModal();$('itemName').focus();
 }
 function isSection(row){return row?.type==='section';}
 function lineName(row){return row?.name||row?.desc||'';}
 function lineDetail(row){return typeof row?.description==='string'?row.description:(row?.detail||'');}
 function lineNet(row){
  const net=Math.round(Number(row.qty)*Number(row.price)*(1-Number(row.discount||0)/100)*100)/100;
  if(!Number.isFinite(net)||!(Number(row.qty)>0)||(Number(row.price)<0&&!row.advanceDeduction)) return 0;
  return net;
 }
 function sectionGroups(items){
  const groups=[{id:'', name:'', lines:[]}];
  for(const row of items||[]){
   if(isSection(row)) groups.push({id:row.id, name:row.name||row.desc||'Sklop', header:row, lines:[]});
   else groups[groups.length-1].lines.push(row);
  }
  return groups;
 }
 function sectionSubtotals(items){
  return sectionGroups(items).map(group=>({name:group.name, net:Math.round(group.lines.reduce((sum,row)=>sum+lineNet(row),0)*100)/100}));
 }
 function blank(){return {id:crypto.randomUUID(),refKind:'manual',refId:'',name:'',desc:'',description:'',detail:'',qty:1,uom:'kos',price:null,discount:0,vat:api.defaultVat(),taxCategory:''};}
 function render(){
  const rows=api.items();
  const lineCount=rows.filter(row=>!isSection(row)).length;
  const subs=sectionSubtotals(rows).filter(group=>group.name);
  let sectionAt=0;
  $('itemsCount').textContent=lineCount?lineCount+' '+(lineCount===1?'postavka':'postavk'):'';
  $('itemsBody').innerHTML=rows.map((row,i)=>{
   if(isSection(row)){
    const sub=subs[sectionAt++]||{net:0};
    return `<tr class="item-section" data-item-index="${i}"><td colspan="7"><div class="section-row"><input data-section-name value="${esc(lineName(row)||'Sklop')}" aria-label="Naziv sklopa"><b class="section-sum">Vsota sklopa ${money(sub.net)}</b><button type="button" class="icon-btn" data-section-up="${i}" aria-label="Premakni sklop navzgor"><i class="fa-solid fa-arrow-up"></i></button><button type="button" class="icon-btn" data-section-down="${i}" aria-label="Premakni sklop navzdol"><i class="fa-solid fa-arrow-down"></i></button><button type="button" class="icon-btn" data-section-remove="${i}" aria-label="Izbriši sklop"><i class="fa-solid fa-trash-can"></i></button></div></td></tr>`;
   }
   const missing=row.price==null||row.price==='';
   const suggested=row.priceSuggested&&!row.priceConfirmed;
   return `<tr class="document-item-row${missing?' price-missing':''}${suggested?' price-suggested':''}" data-item-index="${i}">
    <td><input data-item-field="name" value="${esc(lineName(row))}" placeholder="Postavka" aria-label="Postavka" autocomplete="off" role="combobox" aria-expanded="false" aria-autocomplete="list"><textarea data-item-field="description" rows="2" placeholder="Opis" aria-label="Opis">${esc(lineDetail(row))}</textarea></td>
    <td><input data-item-field="qty" type="number" min="0" step="any" value="${row.qty??''}" aria-label="Količina"></td>
    <td><input data-item-field="uom" value="${esc(row.uom||'')}" aria-label="Enota"></td>
    <td><input data-item-field="price" type="number" step="0.0001" value="${row.price??''}" placeholder="Cena" aria-label="Cena"></td>
    <td><input data-item-field="discount" type="number" min="0" max="100" step="0.01" value="${row.discount??0}" aria-label="Popust"></td>
    <td><select data-item-field="vat" aria-label="DDV">${[22,9.5,5,0].map(rate=>`<option value="${rate}" ${Number(row.vat)===rate?'selected':''}>${String(rate).replace('.',',')} %</option>`).join('')}</select></td>
    <td><button type="button" class="icon-btn" data-save-catalog="${i}" title="Shrani ceno v cenik" aria-label="Shrani ceno v cenik"><i class="fa-solid fa-floppy-disk"></i></button><button type="button" class="icon-btn" data-remove-item="${i}" aria-label="Izbriši"><i class="fa-solid fa-trash-can"></i></button></td>
   </tr>`;
  }).join('')||'<tr><td colspan="7"><div class="items-empty"><b>Dodaj prvo postavko</b><p>Cena brez vnosa ostane prazna.</p><button type="button" class="btn btn-primary" data-add-item>Dodaj postavko</button></div></td></tr>';
 }
 function pickerEl(){
  let el=document.getElementById('catalogPicker');
  if(el) return el;
  el=document.createElement('div');
  el.id='catalogPicker';
  el.className='catalog-picker hidden';
  el.setAttribute('role','listbox');
  document.body.appendChild(el);
  el.addEventListener('mousedown',e=>{
   const button=e.target.closest('button');
   if(!button) return;
   e.preventDefault();
   choose(Number(button.dataset.index));
  });
  return el;
 }
 function closePicker(){
  picker.open=false;picker.input=null;picker.hits=[];
  const el=document.getElementById('catalogPicker');
  if(el){el.classList.add('hidden');el.replaceChildren();}
 }
 function highlightInto(parent, text, words){
  const pieces=[...String(text||'')].map(ch=>({ch, flat:foldChar(ch)}));
  const flat=pieces.map(p=>p.flat).join('');
  const start=[];
  let cursor=0;
  pieces.forEach(p=>{start.push(cursor);cursor+=p.flat.length;});
  const marks=pieces.map(()=>false);
  for(const word of words){
   let from=0;
   while(word){
    const at=flat.indexOf(word, from);
    if(at<0) break;
    const end=at+word.length;
    pieces.forEach((p,n)=>{const a=start[n], b=a+p.flat.length;if(b>at&&a<end)marks[n]=true;});
    from=at+word.length;
   }
  }
  const source=pieces.map(p=>p.ch);
  let buf='', marked=false;
  const flush=()=>{
   if(!buf) return;
   if(marked){const mark=document.createElement('mark');mark.className='catalog-match';mark.textContent=buf;parent.appendChild(mark);}
   else parent.appendChild(document.createTextNode(buf));
   buf='';
  };
  source.forEach((ch,n)=>{
   if(marks[n]!==marked){flush();marked=marks[n];}
   buf+=ch;
  });
  flush();
 }
 function priceText(option, qty){
  const pick=api.tierPrice?api.tierPrice(option, qty):{price:option.price??null};
  const price=pick?.price;
  if(price==null||price===''||!Number.isFinite(Number(price))||Number(price)===0) return 'brez cene';
  return money(price);
 }
 function paintPicker(){
  const el=pickerEl();
  el.replaceChildren();
  const words=fold(picker.query).split(/[^a-z0-9]+/).filter(Boolean);
  const rows=picker.hits.slice(0,12);
  if(!rows.length){
   const button=document.createElement('button');
   button.type='button';
   button.dataset.index='0';
   button.className=picker.active===0?'active':'';
   button.setAttribute('role','option');
   button.textContent='+ Dodaj "'+picker.query.trim()+'" v cenik';
   el.appendChild(button);
  }else rows.forEach((hit,n)=>{
   const button=document.createElement('button');
   button.type='button';
   button.dataset.index=String(n);
   button.className=n===picker.active?'active':'';
   button.setAttribute('role','option');
   const name=document.createElement('span');
   name.className='catalog-name';
   highlightInto(name, hit.item.desc||hit.item.label||'', words);
   const badge=document.createElement('span');
   badge.className='catalog-kind';
   badge.textContent=hit.item.kind==='material'?'Material':'Storitev';
   const meta=document.createElement('small');
   meta.className='catalog-meta';
   const qtyValue=picker.mode==='row'?api.items()[picker.rowIndex]?.qty:1;
   meta.textContent=[hit.item.uom||'kos', priceText(hit.item, qtyValue), hit.item.category].filter(Boolean).join(' · ');
   button.append(name, badge, meta);
   el.appendChild(button);
  });
  el.classList.remove('hidden');
  const active=el.querySelector('button.active');
  active?.scrollIntoView({block:'nearest'});
 }
 function placePicker(input){
  const el=pickerEl();
  const rect=input.getBoundingClientRect();
  const below=window.innerHeight-rect.bottom;
  el.style.left=Math.max(8, rect.left)+'px';
  el.style.width=Math.max(rect.width, 280)+'px';
  if(below<200 && rect.top>below){el.style.top='auto';el.style.bottom=(window.innerHeight-rect.top+4)+'px';}
  else{el.style.bottom='auto';el.style.top=(rect.bottom+4)+'px';}
 }
 function openPicker(input, query, mode, rowIndex){
  const text=String(query||'');
  if(!text.trim()){closePicker();return;}
  picker.open=true;picker.input=input;picker.mode=mode;picker.rowIndex=rowIndex;picker.query=text;
  picker.hits=searchCatalog(api.catalog(), text);
  picker.active=0;
  input.setAttribute('aria-expanded','true');
  placePicker(input);
  paintPicker();
 }
 function focusField(rowIndex, field){
  requestAnimationFrame(()=>{
   const el=document.querySelector(`tr[data-item-index="${rowIndex}"] [data-item-field="${field}"]`);
   el?.focus();
   if(field==='qty' && el) el.select?.();
  });
 }
 function applyOption(row, option){
  const pick=api.tierPrice?api.tierPrice(option, row.qty):{price:option.price??null, suggested:true};
  row.refKind=option.kind||'manual';
  row.refId=option.id||'';
  row.name=option.desc||option.label||'';
  row.desc=row.name;
  row.description=option.description&&option.description!==row.name?option.description:'';
  row.uom=option.uom||row.uom||'kos';
  row.price=pick.price==null||pick.price===''?null:Number(pick.price);
  row.priceSuggested=row.price!=null;
  row.priceConfirmed=false;
  row.vat=api.zeroVat?.()?0:(option.vat??row.vat);
  row.category=option.category||'';
 }
 function choose(choice){
  const query=picker.query.trim();
  const mode=picker.mode;
  const rowIndex=picker.rowIndex;
  const hit=picker.hits[choice];
  const input=picker.input;
  closePicker();
  if(input) input.setAttribute('aria-expanded','false');
  if(!hit){
   if(!query) return;
   let row, index;
   if(mode==='row'){row=api.items()[rowIndex];index=rowIndex;if(row){row.name=query;row.desc=query;row.refKind='manual';row.refId='';}}
   else{row=blank();row.name=query;row.desc=query;api.items().push(row);index=api.items().length-1;const quick=$('catalogQuickAdd');if(quick) quick.value='';}
   if(!row) return;
   api.changed();
   api.saveTier?.(row);
   focusField(index, row.price==null?'price':'qty');
   return;
  }
  if(mode==='add'){
   const row=blank();
   applyOption(row, hit.item);
   api.items().push(row);
   const quick=$('catalogQuickAdd');if(quick) quick.value='';
   api.changed();
   focusField(api.items().length-1, 'qty');
   return;
  }
  const row=api.items()[rowIndex];
  if(!row) return;
  applyOption(row, hit.item);
  api.changed();
  focusField(rowIndex, 'qty');
 }
 function movePicker(step){
  const count=picker.hits.length?Math.min(picker.hits.length,12):1;
  picker.active=(picker.active+step+count)%count;
  paintPicker();
 }
 function moveSection(index, dir){
  const items=api.items();
  const groups=[];
  let current=null;
  items.forEach(row=>{
   if(isSection(row)){current={header:row, lines:[]};groups.push(current);}
   else if(current) current.lines.push(row);
   else groups.push({loose:true, lines:[row]});
  });
  const from=groups.findIndex(group=>group.header&&items.indexOf(group.header)===index);
  const to=from+dir;
  if(from<0||to<0||to>=groups.length||!groups[to].header) return;
  const swap=groups[from]; groups[from]=groups[to]; groups[to]=swap;
  const next=[];
  groups.forEach(group=>{if(group.header) next.push(group.header); next.push(...group.lines);});
  items.splice(0, items.length, ...next);
  api.changed();
 }
 const exported={render,open,searchCatalog,lineName,lineDetail,sectionGroups,sectionSubtotals,
  init(config){api=config;
   $('addItemBtn').onclick=()=>{api.items().push(blank());api.changed();};
   $('addSectionBtn')?.addEventListener('click',()=>{const section={id:crypto.randomUUID(),type:'section',name:'Sklop',desc:'Sklop'};api.items().push(section);api.changed();});
   $('itemsBody').onclick=e=>{
    if(e.target.closest('[data-add-item]')){api.items().push(blank());api.changed();return;}
    const up=e.target.closest('[data-section-up]');if(up){moveSection(Number(up.dataset.sectionUp),-1);return;}
    const down=e.target.closest('[data-section-down]');if(down){moveSection(Number(down.dataset.sectionDown),1);return;}
    const drop=e.target.closest('[data-section-remove]');if(drop){api.items().splice(Number(drop.dataset.sectionRemove),1);api.changed();return;}
    const save=e.target.closest('[data-save-catalog]');if(save){api.saveTier?.(api.items()[Number(save.dataset.saveCatalog)]);return;}
    const remove=e.target.closest('[data-remove-item]');if(remove){api.items().splice(Number(remove.dataset.removeItem),1);api.changed();return;}
   };
   $('itemsBody').oninput=e=>{
    const section=e.target.closest('[data-section-name]');
    if(section){const row=api.items()[Number(section.closest('[data-item-index]').dataset.itemIndex)];if(!row)return;row.name=section.value;row.desc=section.value;api.changed({rerender:false});return;}
    const el=e.target.closest('[data-item-field]');if(!el)return;
    const row=api.items()[Number(el.closest('[data-item-index]').dataset.itemIndex)];if(!row)return;
    const field=el.dataset.itemField;
    if(field==='name'){const previous=lineName(row);row.name=el.value;row.desc=el.value;if(row.refId&&fold(el.value)!==fold(previous)){row.refKind='manual';row.refId='';}openPicker(el, el.value, 'row', Number(el.closest('[data-item-index]').dataset.itemIndex));}
    else if(field==='description')row.description=el.value;
    else if(field==='uom')row.uom=el.value;
    else if(field==='price'){row.price=el.value===''?null:Number(el.value);row.priceSuggested=false;row.priceConfirmed=true;}
    else row[field]=el.value===''?null:Number(el.value);
    el.closest('tr')?.classList.toggle('price-missing',row.price==null||row.price==='');
    api.changed({rerender:false});
   };
   document.addEventListener('keydown',e=>{
    const desc=e.target.closest?.('[data-item-field="name"]');
    const quick=e.target.id==='catalogQuickAdd'?e.target:null;
    const input=desc||quick;
    if(!input||input!==picker.input||!picker.open) return;
    if(e.key==='ArrowDown'){e.preventDefault();movePicker(1);}
    else if(e.key==='ArrowUp'){e.preventDefault();movePicker(-1);}
    else if(e.key==='Enter'){e.preventDefault();choose(picker.active);}
    else if(e.key==='Escape'){e.preventDefault();closePicker();input.setAttribute('aria-expanded','false');}
   });
   $('catalogQuickAdd')?.addEventListener('input',e=>openPicker(e.target, e.target.value, 'add', -1));
   document.addEventListener('mousedown',e=>{if(!picker.open)return;if(e.target.closest('#catalogPicker')||e.target===picker.input)return;closePicker();});
   window.addEventListener('scroll',()=>{if(picker.open&&picker.input)placePicker(picker.input);},true);
   $('itemEditorClose').onclick=$('itemEditorCancel').onclick=()=>$('itemEditor').close();
   $('itemEditorForm').oninput=totals;
   $('itemCatalog').onchange=()=>{
    const option=$('itemCatalog').value===''?null:api.catalog()[Number($('itemCatalog').value)];
    if(!option){draft.refKind='manual';draft.refId='';return;}
    draft.refKind=option.kind;draft.refId=option.id;$('itemName').value=option.desc;$('itemUnit').value=option.uom;$('itemPrice').value=option.price??'';$('itemVat').value=api.zeroVat()?0:option.vat??'';$('itemTaxCategory').value=option.kind==='material'?'goods':'service';totals();
   };
   $('itemEditorForm').onsubmit=e=>{
    e.preventDefault();const row=values();
    if(api.items()!==originalItems)return $('itemEditorError').textContent='Dokument se je med urejanjem spremenil. Zapri obrazec in ponovno odpri postavko.';
    if(!row.desc||!row.uom||!Number.isFinite(row.qty)||row.qty<=0||row.price==null||!Number.isFinite(row.price)||(row.price<0&&!row.advanceDeduction)||!Number.isFinite(row.discount)||row.discount<0||row.discount>100||row.vat==null)return $('itemEditorError').textContent='Preveri ime, enoto, količino, ceno, popust in DDV.';
    if(index==null)api.items().push(row);else api.items()[index]=row;
    $('itemEditor').close();api.changed();
   };
  }
 };
 root.HTDocumentItems=exported;
 if(typeof module==='object'&&module.exports) module.exports=exported;
})(typeof window!=='undefined'?window:globalThis);
