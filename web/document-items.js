(function(root){
 const $=id=>document.getElementById(id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const number=v=>v===''||v==null?null:Number(v),money=v=>new Intl.NumberFormat('sl-SI',{style:'currency',currency:'EUR'}).format(v),qty=v=>new Intl.NumberFormat('sl-SI',{maximumFractionDigits:4}).format(v);
 let api,draft,index,originalItems;
 const picker={open:false,input:null,mode:'row',active:0,hits:[],query:'',rowIndex:-1};
 function foldChar(ch){return String(ch||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');}
 function fold(value){return [...String(value||'')].map(foldChar).join('');}
 function alternativeName(value){
  const name=typeof value==='string'?value.trim():'';
  return /^(undefined|null)$/i.test(name)?'':name;
 }
 function alternativeCatalogFields(item){
  const name=alternativeName(item?.desc)||alternativeName(item?.name)||alternativeName(String(item?.label??'').replace(/^\s*\[(?:M|S)\]\s*/i,''));
  const description=typeof item?.description==='string'?item.description:typeof item?.detail==='string'?item.detail:'';
  const price=item?.price==null||item.price===''?'':String(item.price);
  return {name,description,price};
 }
 function fillAlternativeCatalog(item,fields){
  const data=alternativeCatalogFields(item);
  if(!data.name)return null;
  fields.name.value=data.name;fields.description.value=data.description;fields.price.value=data.price;
  if(fields.search)fields.search.value=data.name;
  return data;
 }
 function resolveAlternativeName(value,selected){
  return alternativeName(value)||alternativeCatalogFields(selected).name;
 }
 function searchCatalog(catalog, query){
  const q=fold(query).trim();
  const words=q.split(/[^a-z0-9]+/).filter(Boolean);
  if(!words.length) return [];
  const hits=[];
  for(const item of catalog||[]){
   const name=fold(item.desc||item.name||item.label||'');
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
 function parseAmount(value){
  if(value==null||value==='') return null;
  const n=Number(String(value).trim().replace(/\s/g,'').replace(',','.'));
  return Number.isFinite(n)?n:null;
 }
 function lineNet(row){
  const qty=parseAmount(row?.qty), price=parseAmount(row?.price), discount=parseAmount(row?.discount)??0;
  const net=Math.round(Number(qty)*Number(price)*(1-Number(discount)/100)*100)/100;
  if(!Number.isFinite(net)||!(qty>0)||(price<0&&!row.advanceDeduction)) return 0;
  return net;
 }
 function lineAmount(row){
  if(row?.price==null||row.price==='') return null;
  return lineNet(row);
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
 function blockEnd(items, index){
  let end=index+1;
  while(end<items.length&&!isSection(items[end])) end++;
  return end;
 }
 function moveLine(items, index, dir){
  const next=(items||[]).slice();
  const to=index+dir;
  if(index<0||to<0||to>=next.length||isSection(next[index])) return next;
  const [row]=next.splice(index,1);
  next.splice(to,0,row);
  return next;
 }
 function moveSectionBlock(items, index, dir){
  const list=items||[];
  if(!isSection(list[index])) return list.slice();
  const end=blockEnd(list, index);
  const block=list.slice(index, end);
  if(dir<0){
   let prev=index-1;
   while(prev>=0&&!isSection(list[prev])) prev--;
   if(prev<0) return list.slice();
   return list.slice(0, prev).concat(block, list.slice(prev, index), list.slice(end));
  }
  if(end>=list.length||!isSection(list[end])) return list.slice();
  const nextEnd=blockEnd(list, end);
  return list.slice(0, index).concat(list.slice(end, nextEnd), block, list.slice(nextEnd));
 }
 function placeEntry(items, fromIndex, toIndex){
  const list=items||[];
  if(fromIndex<0||fromIndex>=list.length) return list.slice();
  const moving=isSection(list[fromIndex]);
  const start=fromIndex;
  const end=moving?blockEnd(list, fromIndex):fromIndex+1;
  if(toIndex>=start&&toIndex<=end) return list.slice();
  const block=list.slice(start, end);
  const rest=list.slice(0, start).concat(list.slice(end));
  let insertAt=toIndex>start?toIndex-(end-start):toIndex;
  if(insertAt<0) insertAt=0;
  if(insertAt>rest.length) insertAt=rest.length;
  rest.splice(insertAt, 0, ...block);
  return rest;
 }
 function blank(){return {id:crypto.randomUUID(),refKind:'manual',refId:'',name:'',desc:'',description:'',detail:'',qty:1,uom:'kos',price:null,discount:0,vat:api.defaultVat(),taxCategory:''};}
 function evidence(row){
  if(!row.sourceText)return '';
  const source=row.matchSource==='confirmed-alias'?'Potrjena povezava podjetja':row.matchSource==='company-material'?'Material podjetja':row.matchSource==='company-catalog'?'Cenik podjetja':'Ročni pregled';
  const suggestions=(Array.isArray(row.suggestions)?row.suggestions:[]).slice(0,3).map(item=>[item.name,item.model,item.sku,item.uom].filter(Boolean).join(' · '));
  const origin=String(row.source||'Zapisek');
  const title=[origin,row.sourceLine?'vrstica '+row.sourceLine:'',row.possibleDuplicate?'Možen dvojnik':'',source,row.priceSource==='manual'?'ročna cena':row.priceSource==='company-catalog'?'cena iz cenika':''].filter(Boolean).join(' · ');
  const decision=row.agreementDecision,choice=({pzi:'PZI',note:'zapisek',both:'obe postavki'})[decision?.choice];
  const explanation=choice?'<div>Izbira · '+esc(choice)+'</div><div>Popis · '+esc(decision.pziText)+'</div><div>Zapisek · '+esc(decision.noteText)+'</div>':'';
  const remember=row.manualSelection&&row.catalogId&&row.sourceAlias&&!row.learningRuleId&&fold(row.sourceAlias)!==fold(lineName(row))?
    '<button type="button" class="text-btn" data-confirm-alias>Zapomni si povezavo</button>':'';
  return '<details class="kb-evidence"><summary>'+esc(title)+'</summary><div>Vrstica '+esc(row.sourceLine)+' · '+esc(row.sourceText)+'</div>'+explanation+
    (suggestions.length?'<div>Možnosti iz kataloga</div><ul>'+suggestions.map(v=>'<li>'+esc(v)+'</li>').join('')+'</ul>':'')+remember+'</details>';
 }
 function render(){
  const rows=api.items();
  const lineCount=rows.filter(row=>!row.advanceDeduction&&!isSection(row)).length;
  const subs=sectionSubtotals(rows.filter(row=>!row.advanceDeduction)).filter(group=>group.name);
  let sectionAt=0, zap=0;
  absorbSectionAlternatives(rows);
  $('itemsCount').textContent=lineCount?lineCount+' '+(lineCount===1?'postavka':'postavk'):'';
  $('itemsBody').innerHTML=rows.map((row,i)=>{
   if(row.advanceDeduction)return '';
   if(isSection(row)){
    const sub=subs[sectionAt++]||{net:0};
    return `<tr class="item-section" data-item-index="${i}"><td colspan="10"><div class="section-row"><button type="button" class="drag-handle" draggable="true" data-drag-handle tabindex="0" aria-label="Premakni sklop" title="Premakni sklop">⋮⋮</button><input data-section-name value="${esc(lineName(row)||'Sklop')}" aria-label="Naziv sklopa"><b class="section-sum">Vsota sklopa ${money(sub.net)}</b><span class="section-actions"><button type="button" class="icon-btn" data-section-up="${i}" aria-label="Premakni sklop navzgor"><i class="fa-solid fa-arrow-up"></i></button><button type="button" class="icon-btn" data-section-down="${i}" aria-label="Premakni sklop navzdol"><i class="fa-solid fa-arrow-down"></i></button><button type="button" class="icon-btn" data-section-remove="${i}" aria-label="Izbriši sklop"><i class="fa-solid fa-trash-can"></i></button></span></div></td></tr>`;
   }
   const missing=row.price==null||row.price==='';
   const suggested=row.priceSuggested&&!row.priceConfirmed;
   const amount=lineAmount(row);
   const detail=lineDetail(row);
   const alts=altBits(row, i);
   const actions=`<button type="button" class="icon-btn" data-line-up="${i}" aria-label="Premakni postavko navzgor"><i class="fa-solid fa-arrow-up"></i></button><button type="button" class="icon-btn" data-line-down="${i}" aria-label="Premakni postavko navzdol"><i class="fa-solid fa-arrow-down"></i></button><button type="button" class="icon-btn" data-save-catalog="${i}" title="Shrani ceno v cenik" aria-label="Shrani ceno v cenik"><i class="fa-solid fa-floppy-disk"></i></button><button type="button" class="icon-btn" data-remove-item="${i}" aria-label="Izbriši"><i class="fa-solid fa-trash-can"></i></button>`;
   zap+=1;
   return `<tr class="document-item-row${missing?' price-missing':''}${suggested?' price-suggested':''}" data-item-index="${i}">
    <td class="col-drag" data-label="Premakni"><button type="button" class="drag-handle" draggable="true" data-drag-handle tabindex="0" aria-label="Premakni postavko" title="Premakni postavko">⋮⋮</button></td>
    <td class="item-no" data-label="Zap.">${zap}</td>
    <td class="item-name-cell" data-label="Postavka"><div class="name-line"><input data-item-field="name" value="${esc(lineName(row))}" placeholder="Postavka" aria-label="Postavka" autocomplete="off" role="combobox" aria-expanded="false" aria-autocomplete="list">${detail?'':`<button type="button" class="text-btn alt-link" data-add-description aria-label="Dodaj opis">+ Opis</button>`}${alts.add}</div><textarea class="item-opis${detail?' has-text':''}" data-item-field="description" rows="1" placeholder="Opis" aria-label="Opis">${esc(detail)}</textarea>${alts.chips?`<div class="alt-list">${alts.chips}</div>`:''}${evidence(row)}</td>
    <td data-label="Količina"><input data-item-field="qty" inputmode="decimal" value="${row.qty??''}" aria-label="Količina"></td>
    <td data-label="EM"><input data-item-field="uom" value="${esc(row.uom||'')}" aria-label="Enota"></td>
    <td data-label="Cena"><input data-item-field="price" inputmode="decimal" value="${row.price??''}" placeholder="Cena" aria-label="Cena"></td>
    <td data-label="Popust %"><input data-item-field="discount" inputmode="decimal" value="${row.discount??0}" aria-label="Popust"></td>
    <td data-label="DDV"><select data-item-field="vat" aria-label="DDV">${[22,9.5,5,0].map(rate=>`<option value="${rate}" ${Number(row.vat)===rate?'selected':''}>${String(rate).replace('.',',')} %</option>`).join('')}</select></td>
    <td class="item-amount" data-label="Znesek">${amount==null?'—':money(amount)}</td>
    <td class="item-row-actions" data-label="Dejanja"><span class="item-actions-wide">${actions}</span><details class="item-actions-menu"><summary class="icon-btn" aria-label="Dejanja">⋯</summary><span class="item-actions-pop">${actions}</span></details></td>
   </tr>`;
  }).join('')||'<tr class="items-empty-row"><td colspan="10"><div class="items-empty"><b>Dodaj prvo postavko</b><p>Cena brez vnosa ostane prazna.</p><button type="button" class="btn btn-primary" data-add-item>Dodaj postavko</button></div></td></tr>';
  $('itemsBody').querySelectorAll('textarea.item-opis.has-text').forEach(growOpis);
 }
 function growOpis(el){
  el.style.height='36px';
  el.style.height=Math.max(36, el.scrollHeight)+'px';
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
  if(price==null||price===''||!Number.isFinite(Number(price))) return 'brez cene';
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
  row.detail=row.description;row.catalogId=option.catalogId||'';
  row.uom=option.uom||row.uom||'kos';
  row.price=pick.price==null||pick.price===''?null:Number(pick.price);
  if(row.sourceText){
   delete row.learningRuleId;row.manualSelection=true;row.matchSource='company-catalog';row.suggestions=[];
   row.priceSource=row.price==null?null:'company-catalog';
  }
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
  if(input)input.value=row.name;
  api.changed();
  focusField(rowIndex, 'qty');
 }
 function movePicker(step){
  const count=picker.hits.length?Math.min(picker.hits.length,12):1;
  picker.active=(picker.active+step+count)%count;
  paintPicker();
 }
 function sameOrder(left, right){return left.length===right.length&&left.every((row,index)=>row===right[index]);}
 function commitOrder(next, focusRow){
  const items=api.items();
  if(sameOrder(items, next)) return;
  const focusIndex=focusRow?next.indexOf(focusRow):-1;
  items.splice(0, items.length, ...next);
  api.changed();
  if(focusIndex<0) return;
  requestAnimationFrame(()=>{document.querySelector(`#itemsBody tr[data-item-index="${focusIndex}"] [data-drag-handle]`)?.focus();});
 }
 function fitLogoPixels(width, height){
  const w=Number(width), h=Number(height);
  if(!Number.isFinite(w)||!Number.isFinite(h)||w<=0||h<=0) return {width:1, height:1};
  const scale=Math.min(152/w, 138/h);
  return {width:Math.max(1, Math.round(w*scale)), height:Math.max(1, Math.round(h*scale))};
 }
 function roundedLineNet(item){
  const net=Math.round(Number(item.qty)*Number(item.price)*(1-Number(item.discount||0)/100)*100)/100;
  return Number.isFinite(net)?net:0;
 }
 function rateTotals(items){
  const groups=new Map();
  for(const item of items||[]){
   if(!item||item.type==='section') continue;
   const reverse=item.reverseCharge===true||item.tax?.mode==='reverse';
   const rate=Number(reverse?(item.tax?.underlyingRate??item.underlyingRate??item.vat):item.vat);
   const key=(reverse?'rc:':'vat:')+String(rate);
   const group=groups.get(key)||{rate, net:0, reverse};
   group.net+=roundedLineNet(item);
   groups.set(key, group);
  }
  const vatBreakdown=[...groups.values()].map(group=>{
   const net=Math.round(group.net*100)/100;
   const vat=group.reverse?0:Math.round(net*group.rate)/100;
   return {rate:group.rate, net, vat};
  });
  const net=Math.round(vatBreakdown.reduce((sum,row)=>sum+row.net,0)*100)/100;
  const vat=Math.round(vatBreakdown.reduce((sum,row)=>sum+row.vat,0)*100)/100;
  return {net, vat, gross:Math.round((net+vat)*100)/100, vatBreakdown};
 }
 function followingLines(items, index){
  const lines=[];
  for(let i=index+1;i<items.length;i++){
   if(items[i]?.type==='section') break;
   lines.push(items[i]);
  }
  return lines;
 }
 function absorbSectionAlternatives(items){
  const list=items||[];
  for(let i=0;i<list.length;i++){
   const row=list[i];
   if(!isSection(row)||!Array.isArray(row.alternatives)||!row.alternatives.length) continue;
   const line=followingLines(list, i)[0];
   if(line) line.alternatives=[...(Array.isArray(line.alternatives)?line.alternatives:[]), ...row.alternatives.map(alt=>({...alt}))];
   delete row.alternatives;
  }
  return list;
 }
 function loadFinanceCalc(){
  if(root.HTFinanceCalc&&typeof root.HTFinanceCalc.alternativeQuote==='function') return root.HTFinanceCalc;
  return require('./finance-calc');
 }
 function choiceGroups(items){
  const groups=[];
  const calc=loadFinanceCalc();
  (items||[]).forEach((row, index)=>{
   if(isSection(row)) return;
   const options=(Array.isArray(row?.alternatives)?row.alternatives:[]).filter(alt=>alt&&String(alt.name||'').trim());
   if(!options.length) return;
   const quoted=options.map(alt=>({alt, quote:calc.alternativeQuote(row, alt)}));
   groups.push({
    index, kind:row.type==='section'?'section':'line', label:lineName(row)||(row.type==='section'?'Sklop':'Postavka'), baseNet:quoted[0].quote.baseLineNet,
    options:quoted.map(({alt, quote})=>({
     id:alt.id||'', name:String(alt.name), description:String(alt.description||''),
     price:quote.unitPrice, qty:quote.qty, discount:quote.discount, lineNet:quote.altLineNet, baseNet:quote.baseLineNet,
     surcharge:quote.deltaNet, deltaNet:quote.deltaNet, qtyLabel:quote.qtyLabel, unitLabel:quote.unitLabel, deltaLabel:quote.deltaLabel
    }))
   });
  });
  groups.forEach((group, index)=>{group.letter=String.fromCharCode(65+index);});
  return groups;
 }
 function copyItems(items){
  return (items||[]).map(row=>({...row, alternatives:Array.isArray(row.alternatives)?row.alternatives.map(alt=>({...alt})):row.alternatives}));
 }
 function applyConfiguration(items, picks){
  const list=copyItems(items);
  absorbSectionAlternatives(list);
  const selected=choiceGroups(list).map(group=>{
   const choice=picks&&Object.prototype.hasOwnProperty.call(picks, group.index)?Number(picks[group.index]):-1;
   return {group, choice};
  }).filter(entry=>entry.choice>=0&&entry.group.options[entry.choice]).sort((a,b)=>b.group.index-a.group.index);
  selected.forEach(({group, choice})=>{
   const alt=group.options[choice];
   const row=list[group.index]||{};
   if(isSection(row)) return;
   const option=row.alternatives?.find(a=>a.id===alt.id)||row.alternatives?.[choice];
   list[group.index]={...row, name:alt.name, desc:alt.name, description:alt.description||'', detail:alt.description||'', qty:alt.qty, price:alt.price, discount:alt.discount,
    catalogId:option?.catalogId||'',refId:option?.refId||'',uom:option?.uom||row.uom,
    matchSource:option?.matchSource||null,priceSource:option?.priceSource||null,
    learningRuleId:option?.learningRuleId,suggestions:option?.suggestions||[]};
  });
  list.forEach(row=>{if(row) delete row.alternatives;});
  return list;
 }
 function configurationQuotes(items){
  const prepared=copyItems(items);
  absorbSectionAlternatives(prepared);
  const groups=choiceGroups(prepared);
  if(!groups.length) return {groups, mode:'none', rows:[], note:''};
  const count=groups.reduce((total,group)=>total*(group.options.length+1),1);
  const rowFor=(picks,label)=>{
   const totals=rateTotals(applyConfiguration(prepared, picks));
   const configurationLabel=groups.map(group=>{
    const choice=Object.prototype.hasOwnProperty.call(picks,group.index)?Number(picks[group.index]):-1;
    return group.options[choice]?.name||group.label;
   }).join(' + ');
   return {label, configurationLabel, net:totals.net, vat:totals.vat, gross:totals.gross};
  };
  if(count>16){
   return {groups, mode:'impacts', note:'Kombinacij je več kot 16. Prikazan je vpliv posamezne možnosti, ne vsota vseh kombinacij.', rows:groups.flatMap(group=>group.options.map((opt,index)=>rowFor({[group.index]:index}, group.options.length===1?group.letter:group.letter+(index+1))))};
  }
  const rows=[];
  const total=count;
  const sizes=groups.map(group=>group.options.length+1);
  for(let n=0;n<total;n++){
   let cursor=n; const picks={}; const labels=[];
   groups.forEach((group,index)=>{
    const choice=cursor%sizes[index];
    cursor=Math.floor(cursor/sizes[index]);
    if(choice>0){picks[group.index]=choice-1; labels.push(group.options.length===1?group.letter:group.letter+choice);}
   });
   rows.push(rowFor(picks, labels.length?labels.join(' + '):'Osnovna'));
  }
  return {groups, mode:'combinations', rows, note:''};
 }
 const swapColumnHeaders=['Zamenja','Alternativna oprema','Opis','Kol.','Cena/enoto neto','Doplačilo neto'];
 const swapTotalHeaders=['Konfiguracija','Neto','DDV','Z DDV'];
 function swapHeading(doc, text){
  const title=doc.createElement('h3');
  title.className='sheet-swap-title';
  title.textContent=text;
  return title;
 }
 function swapTable(doc, headers, rows, numeric){
  const table=doc.createElement('table');
  table.className='sheet-lines sheet-swap';
  const thead=doc.createElement('thead');
  const head=doc.createElement('tr');
  headers.forEach((label, index)=>{
   const th=doc.createElement('th');
   if(numeric.includes(index)) th.className='num';
   th.textContent=label;
   head.appendChild(th);
  });
  thead.appendChild(head);
  table.appendChild(thead);
  const tbody=doc.createElement('tbody');
  rows.forEach(cells=>{
   const tr=doc.createElement('tr');
   cells.forEach((value, index)=>{
    const td=doc.createElement('td');
    if(numeric.includes(index)) td.className='num';
    td.textContent=value==null?'':String(value);
    tr.appendChild(td);
   });
   tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  return table;
 }
 function appendSwapPreview(parent, items){
  const doc=parent&&parent.ownerDocument;
  if(!parent||!doc||typeof doc.createElement!=='function') return;
  const quotes=configurationQuotes(items||[]);
  if(!quotes.groups||!quotes.groups.length) return;
  const calc=loadFinanceCalc();
  const section=doc.createElement('section');
  section.className='sheet-swaps';
  section.appendChild(swapHeading(doc, '2. Možnosti zamenjave opreme'));
  const body=[];
  quotes.groups.forEach(group=>group.options.forEach(opt=>body.push([group.label, opt.name, opt.description||'', opt.qtyLabel, opt.unitLabel, opt.deltaLabel])));
  section.appendChild(swapTable(doc, swapColumnHeaders, body, [3,4,5]));
  section.appendChild(swapHeading(doc, '3. Končni zneski glede na izbiro'));
  section.appendChild(swapTable(doc, swapTotalHeaders, (quotes.rows||[]).map(row=>[row.configurationLabel||row.label, calc.formatEur(row.net), calc.formatEur(row.vat), calc.formatEur(row.gross)]), [1,2,3]));
  if(quotes.note){const note=doc.createElement('p');note.className='sheet-note';note.textContent=quotes.note;section.appendChild(note);}
  parent.appendChild(section);
 }
 function altBits(row, index){
  const alts=Array.isArray(row.alternatives)?row.alternatives:[];
  const chips=alts.map((alt,n)=>{const amount=alt.price==null?'brez cene':(Number(alt.qty)>0?qty(alt.qty)+' × ':'')+money(Number(alt.price)||0)+' / enoto';return `<span class="alt-chip"><button type="button" class="text-btn" data-edit-alternative="${index}" data-alt-index="${n}">${esc(alt.name||'Alternativa')} · ${amount}</button> <button type="button" data-remove-alternative="${index}" data-alt-index="${n}" aria-label="Odstrani alternativo">×</button></span>`;}).join('');
  const add=!isSection(row)&&api&&api.allowAlternatives?.()?`<button type="button" class="text-btn alt-link" data-add-alternative="${index}">+ Alternativa</button>`:'';
  return {chips, add, list:(chips||add)?`<div class="alt-list">${chips}${add}</div>`:''};
 }
 let dragFrom=null;
 function paintAmounts(){
  if(!api) return;
  const subs=sectionSubtotals(api.items()).filter(group=>group.name);
  let sectionAt=0;
  $('itemsBody')?.querySelectorAll('tr').forEach(tr=>{
   if(tr.classList.contains('item-section')){const el=tr.querySelector('.section-sum');if(el)el.textContent='Vsota sklopa '+money(subs[sectionAt++]?.net||0);}
   else if(tr.classList.contains('document-item-row')){const row=api.items()[Number(tr.dataset.itemIndex)];const cell=tr.querySelector('.item-amount');if(cell&&row){const amount=lineAmount(row);cell.textContent=amount==null?'—':money(amount);}}
  });
 }
 function readItemField(el){
  const row=api.items()[Number(el.closest('[data-item-index]')?.dataset.itemIndex)];if(!row)return;
  const field=el.dataset.itemField;
  const tr=el.closest('tr');
  if(row.sourceText&&((field==='name'&&fold(el.value)!==fold(lineName(row)))||(field==='uom'&&fold(el.value)!==fold(row.uom)))){
   if(row.priceSource==='company-catalog'){
    row.price=null;row.priceSource=null;
    const price=tr?.querySelector('[data-item-field="price"]');if(price)price.value='';
   }
   row.refKind='manual';row.refId='';row.catalogId='';row.matchSource=null;row.manualSelection=false;row.suggestions=[];
   delete row.learningRuleId;
  }
  if(field==='name'){const previous=lineName(row);row.name=el.value;row.desc=el.value;if(row.refId&&fold(el.value)!==fold(previous)){row.refKind='manual';row.refId='';}if(el===document.activeElement)openPicker(el, el.value, 'row', Number(el.closest('[data-item-index]').dataset.itemIndex));}
  else if(field==='description'){row.description=el.value;row.detail=el.value;el.classList.toggle('has-text',!!el.value);const line=el.closest('tr')?.querySelector('.name-line');let add=line?.querySelector('[data-add-description]');if(el.value){add?.remove();growOpis(el);}else{if(line&&!add){add=document.createElement('button');add.type='button';add.className='text-btn alt-link';add.setAttribute('data-add-description','');add.setAttribute('aria-label','Dodaj opis');add.textContent='+ Opis';line.insertBefore(add,line.querySelector('[data-add-alternative]'));}el.style.height='';}}
  else if(field==='uom')row.uom=el.value;
  else if(field==='vat')row.vat=parseAmount(el.value);
  else{row[field]=parseAmount(el.value);if(field==='price'){row.priceSuggested=false;row.priceConfirmed=row[field]!=null;if(row.sourceText)row.priceSource=row.priceConfirmed?'manual':null;}}
  const proof=tr?.querySelector('.kb-evidence');
  if(proof&&['name','uom','price'].includes(field))proof.outerHTML=evidence(row);
  el.closest('tr')?.classList.toggle('price-missing',row.price==null||row.price==='');
  paintAmounts();
  api.changed({rerender:false});
 }
 const exported={render,open,searchCatalog,alternativeCatalogFields,fillAlternativeCatalog,resolveAlternativeName,lineName,lineDetail,sectionGroups,sectionSubtotals,moveLine,moveSectionBlock,placeEntry,fitLogoPixels,choiceGroups,applyConfiguration,configurationQuotes,appendSwapPreview,swapColumnHeaders,parseAmount,lineNet,lineAmount,absorbSectionAlternatives,
  init(config){api=config;
   $('addItemBtn').onclick=()=>{api.items().push(blank());api.changed();};
   $('addSectionBtn')?.addEventListener('click',()=>{const section={id:crypto.randomUUID(),type:'section',name:'Sklop',desc:'Sklop'};api.items().push(section);api.changed();});
   $('itemsBody').onclick=e=>{
    const remember=e.target.closest('[data-confirm-alias]');
    if(remember){
     const row=api.items()[Number(remember.closest('[data-item-index]').dataset.itemIndex)];
     if(row?.manualSelection&&api.confirmAlias){
      remember.disabled=true;
      api.confirmAlias(row).finally(()=>{remember.disabled=false;});
     }
     return;
    }
    if(e.target.closest('[data-add-item]')){api.items().push(blank());api.changed();return;}
    const up=e.target.closest('[data-section-up]');if(up){const index=Number(up.dataset.sectionUp);const row=api.items()[index];commitOrder(moveSectionBlock(api.items(), index, -1), row);return;}
    const down=e.target.closest('[data-section-down]');if(down){const index=Number(down.dataset.sectionDown);const row=api.items()[index];commitOrder(moveSectionBlock(api.items(), index, 1), row);return;}
    const lineUp=e.target.closest('[data-line-up]');if(lineUp){const index=Number(lineUp.dataset.lineUp);const row=api.items()[index];commitOrder(moveLine(api.items(), index, -1), row);return;}
    const lineDown=e.target.closest('[data-line-down]');if(lineDown){const index=Number(lineDown.dataset.lineDown);const row=api.items()[index];commitOrder(moveLine(api.items(), index, 1), row);return;}
    const drop=e.target.closest('[data-section-remove]');if(drop){api.items().splice(Number(drop.dataset.sectionRemove),1);api.changed();return;}
    const save=e.target.closest('[data-save-catalog]');if(save){api.saveTier?.(api.items()[Number(save.dataset.saveCatalog)]);return;}
    const remove=e.target.closest('[data-remove-item]');if(remove){api.items().splice(Number(remove.dataset.removeItem),1);api.changed();return;}
    const addDescription=e.target.closest('[data-add-description]');if(addDescription){const el=addDescription.closest('tr')?.querySelector('[data-item-field="description"]');if(el){el.focus();growOpis(el);}return;}
    const addAlt=e.target.closest('[data-add-alternative]');if(addAlt){const index=Number(addAlt.dataset.addAlternative);if(!isSection(api.items()[index]))api.editAlternative?.(index);return;}
    const editAlt=e.target.closest('[data-edit-alternative]');if(editAlt){api.editAlternative?.(Number(editAlt.dataset.editAlternative),Number(editAlt.dataset.altIndex));return;}
    const dropAlt=e.target.closest('[data-remove-alternative]');if(dropAlt){const row=api.items()[Number(dropAlt.dataset.removeAlternative)];row?.alternatives?.splice(Number(dropAlt.dataset.altIndex),1);api.changed();return;}
   };
   function onItemEdit(e){
    const section=e.target.closest('[data-section-name]');
    if(section){const row=api.items()[Number(section.closest('[data-item-index]').dataset.itemIndex)];if(!row)return;row.name=section.value;row.desc=section.value;api.changed({rerender:false});return;}
    const el=e.target.closest('[data-item-field]');if(!el||!el.isConnected||!$('itemsBody').contains(el))return;
    readItemField(el);
    if(e.type==='change'&&['qty','price','discount'].includes(el.dataset.itemField)){const n=parseAmount(el.value);if(n!=null)el.value=String(n);}
   }
   $('itemsBody').oninput=onItemEdit;
   $('itemsBody').addEventListener('change',onItemEdit);
   $('itemsBody').addEventListener('focusout',e=>{const el=e.target.closest?.('[data-item-field]');if(el?.dataset.itemField==='description'&&!el.value)el.style.height='';if(el&&['qty','price','discount'].includes(el.dataset.itemField))onItemEdit({target:el,type:'change'});});
   $('itemsBody').addEventListener('dragstart',e=>{
    const handle=e.target.closest('[data-drag-handle]');
    if(!handle){e.preventDefault();return;}
    dragFrom=Number(handle.closest('tr')?.dataset.itemIndex);
    e.dataTransfer.effectAllowed='move';
    e.dataTransfer.setData('text/plain', String(dragFrom));
    handle.closest('tr')?.classList.add('dragging');
   });
   $('itemsBody').addEventListener('dragover',e=>{
    const tr=e.target.closest('tr[data-item-index]');
    if(!tr||dragFrom==null) return;
    e.preventDefault();
    e.dataTransfer.dropEffect='move';
    $('itemsBody').querySelectorAll('.drop-target').forEach(row=>row.classList.remove('drop-target'));
    tr.classList.add('drop-target');
   });
   $('itemsBody').addEventListener('drop',e=>{
    const tr=e.target.closest('tr[data-item-index]');
    $('itemsBody').querySelectorAll('.drop-target,.dragging').forEach(row=>row.classList.remove('drop-target','dragging'));
    if(!tr||dragFrom==null) return;
    e.preventDefault();
    const fromRow=api.items()[dragFrom];
    const rect=tr.getBoundingClientRect();
    let to=Number(tr.dataset.itemIndex)+(e.clientY>rect.top+rect.height/2?1:0);
    commitOrder(placeEntry(api.items(), dragFrom, to), fromRow);
    dragFrom=null;
   });
   $('itemsBody').addEventListener('dragend',()=>{dragFrom=null;$('itemsBody').querySelectorAll('.drop-target,.dragging').forEach(row=>row.classList.remove('drop-target','dragging'));});
   document.addEventListener('keydown',e=>{
    if(e.altKey&&(e.key==='ArrowUp'||e.key==='ArrowDown')&&!picker.open){
     const tr=e.target.closest?.('#itemsBody tr[data-item-index]');
     if(tr){
      e.preventDefault();
      const index=Number(tr.dataset.itemIndex);
      const dir=e.key==='ArrowUp'?-1:1;
      const row=api.items()[index];
      const next=isSection(row)?moveSectionBlock(api.items(), index, dir):moveLine(api.items(), index, dir);
      commitOrder(next, row);
      return;
     }
    }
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
