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
 function render(){
  const rows=api.items();let category='';
  $('itemsCount').textContent=rows.length?rows.length+' '+(rows.length===1?'postavka':'postavk'):'';
  $('itemsBody').innerHTML=rows.map((row,i)=>{
   let group='';if(row.workCategory&&row.workCategory!==category){category=row.workCategory;group=`<tr class="item-group"><td colspan="6">${esc(category)}</td></tr>`;}else if(!row.workCategory)category='';
   const missing=row.qty==null||row.price==null||row.vat==null,result=api.calculate(row);
   return group+`<tr class="document-item-row" data-item-index="${i}">
    <td class="item-name-cell"><button type="button" class="item-open" data-edit-item="${i}"><span data-item-name>${esc(row.desc||'Neimenovana postavka')}</span>${row.detail?`<small>${esc(row.detail)}</small>`:''}</button>${missing?'<span class="item-incomplete">Dopolni podatke</span>':''}</td>
    <td data-label="Količina"><span data-item-qty>${row.qty==null?'—':qty(row.qty)}</span> <small>${esc(row.uom)}</small></td>
    <td data-label="Cena na enoto"><span data-item-price>${row.price==null?'—':money(row.price)}</span></td>
    <td data-label="Popust">${row.discount?qty(row.discount)+' %':'—'}</td>
    <td class="item-line-total" data-label="Skupaj brez DDV">${row.qty==null||row.price==null?'—':money(result.net)}</td>
    <td class="item-row-actions"><button type="button" class="icon-btn" data-remove-item="${i}" title="Izbriši postavko" aria-label="Izbriši ${esc(row.desc||'postavko')}"><i class="fa-solid fa-trash-can"></i></button><button type="button" class="icon-btn" data-edit-item="${i}" title="Uredi postavko" aria-label="Uredi ${esc(row.desc||'postavko')}"><i class="fa-solid fa-chevron-right"></i></button></td>
   </tr>`;
  }).join('')||'<tr><td colspan="6"><div class="items-empty"><i class="fa-regular fa-file-lines"></i><b>Dodaj prvo postavko</b><p>Vnesi delo ali material, količino in ceno.</p><button type="button" class="btn btn-primary" data-add-item><i class="fa-solid fa-plus"></i> Dodaj postavko</button></div></td></tr>';
 }
 window.HTDocumentItems={render,open,
  init(config){api=config;
   $('addItemBtn').onclick=()=>open();
   $('itemsBody').onclick=e=>{
    if(e.target.closest('[data-add-item]'))return open();
    const remove=e.target.closest('[data-remove-item]');if(remove){api.items().splice(Number(remove.dataset.removeItem),1);api.changed();return;}
    const row=e.target.closest('[data-item-index]');if(row)open(Number(row.dataset.itemIndex));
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
