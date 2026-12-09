(function(){
 const $=id=>document.getElementById(id),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const number=v=>v===''||v==null?null:Number(v),money=v=>new Intl.NumberFormat('sl-SI',{style:'currency',currency:'EUR'}).format(v),qty=v=>new Intl.NumberFormat('sl-SI',{maximumFractionDigits:4}).format(v);
 let api,draft,index,originalItems;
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
 function blank(){return {id:crypto.randomUUID(),refKind:'manual',refId:'',desc:'',detail:'',qty:1,uom:'kos',price:null,discount:0,vat:api.defaultVat(),taxCategory:''};}
 function render(){
  const rows=api.items(),options=api.catalog();
  $('itemsCount').textContent=rows.length?rows.length+' '+(rows.length===1?'postavka':'postavk'):'';
  $('itemsBody').innerHTML=rows.map((row,i)=>{
   const missing=row.price==null||row.price==='';
   const catalog=options.map((option,n)=>`<option value="${n}" ${option.kind===row.refKind&&String(option.id)===String(row.refId)?'selected':''}>${esc(option.label)}</option>`).join('');
   const suggested=row.priceSuggested&&!row.priceConfirmed;
   return `<tr class="document-item-row${missing?' price-missing':''}${suggested?' price-suggested':''}" data-item-index="${i}">
    <td><select data-item-field="catalog" aria-label="Cenik"><option value="">Iz cenika</option>${catalog}</select><input data-item-field="desc" value="${esc(row.desc||'')}" placeholder="Opis"></td>
    <td><input data-item-field="qty" type="number" min="0" step="any" value="${row.qty??''}" aria-label="Količina"></td>
    <td><input data-item-field="uom" value="${esc(row.uom||'')}" aria-label="Enota"></td>
    <td><input data-item-field="price" type="number" step="0.0001" value="${row.price??''}" placeholder="Cena" aria-label="Cena"></td>
    <td><input data-item-field="discount" type="number" min="0" max="100" step="0.01" value="${row.discount??0}" aria-label="Popust"></td>
    <td><select data-item-field="vat" aria-label="DDV">${[22,9.5,5,0].map(rate=>`<option value="${rate}" ${Number(row.vat)===rate?'selected':''}>${String(rate).replace('.',',')} %</option>`).join('')}</select></td>
    <td><button type="button" class="icon-btn" data-save-catalog="${i}" title="Shrani ceno v cenik" aria-label="Shrani ceno v cenik"><i class="fa-solid fa-floppy-disk"></i></button><button type="button" class="icon-btn" data-remove-item="${i}" aria-label="Izbriši"><i class="fa-solid fa-trash-can"></i></button></td>
   </tr>`;
  }).join('')||'<tr><td colspan="7"><div class="items-empty"><b>Dodaj prvo postavko</b><p>Cena brez vnosa ostane prazna.</p><button type="button" class="btn btn-primary" data-add-item>Dodaj postavko</button></div></td></tr>';
 }
 window.HTDocumentItems={render,open,
  init(config){api=config;
   $('addItemBtn').onclick=()=>{api.items().push(blank());api.changed();};
   $('itemsBody').onclick=e=>{
    if(e.target.closest('[data-add-item]')){api.items().push(blank());api.changed();return;}
    const save=e.target.closest('[data-save-catalog]');if(save){api.saveTier?.(api.items()[Number(save.dataset.saveCatalog)]);return;}
    const remove=e.target.closest('[data-remove-item]');if(remove){api.items().splice(Number(remove.dataset.removeItem),1);api.changed();return;}
   };
   $('itemsBody').oninput=e=>{
    const el=e.target.closest('[data-item-field]');if(!el)return;
    const row=api.items()[Number(el.closest('[data-item-index]').dataset.itemIndex)];if(!row)return;
    const field=el.dataset.itemField;
    if(field==='catalog'){
     const option=el.value===''?null:api.catalog()[Number(el.value)];
     if(!option){row.refKind='manual';row.refId='';}
     else{const pick=api.tierPrice?api.tierPrice(option,row.qty):{price:option.price,suggested:false};row.refKind=option.kind;row.refId=option.id;row.desc=option.desc||'';row.uom=option.uom||row.uom;row.price=pick.price==null?null:pick.price;row.priceSuggested=!!pick.suggested;row.priceConfirmed=!pick.suggested;row.vat=option.vat??row.vat;}
     api.changed();return;
    }
    if(field==='desc'||field==='uom')row[field]=el.value;
    else if(field==='price'){row.price=el.value===''?null:Number(el.value);row.priceSuggested=false;row.priceConfirmed=true;}
    else row[field]=el.value===''?null:Number(el.value);
    el.closest('tr')?.classList.toggle('price-missing',row.price==null||row.price==='');
    api.changed({rerender:false});
   };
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
})();
