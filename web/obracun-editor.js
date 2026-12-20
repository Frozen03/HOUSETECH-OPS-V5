(function(){
  const MODES=[['people','Ljudje'],['project','Projekti'],['site','Objekti'],['custom','Po meri']];
  function el(tag, text, className){
    const node=document.createElement(tag);
    if(className) node.className=className;
    if(text!=null) node.textContent=text;
    return node;
  }
  function field(label, control){
    const wrap=el('label','','field');
    wrap.appendChild(el('span', label));
    wrap.appendChild(control);
    return wrap;
  }
  function control(tag, value, row, name, type){
    const node=document.createElement(tag);
    if(tag==='input'){node.type=type||'text'; if(type==='number'){node.min='0'; node.step='0.01';} if(type==='checkbox') node.checked=value===true;}
    node.value=value==null?'':String(value);
    node.dataset.row=row;
    node.dataset.field=name;
    return node;
  }
  function round(value){return Math.round((value+Number.EPSILON)*100)/100;}
  function amount(value){
    if(value==='') return null;
    const number=Number(String(value).replace(',','.'));
    return Number.isFinite(number)?number:NaN;
  }
  function preview(doc){
    const hours=Array.isArray(doc.hours)?doc.hours:[];
    const materials=Array.isArray(doc.materials)?doc.materials:[];
    const hoursPurchase=round(hours.reduce((sum,row)=>sum+Number(row.hours||0)*Number(row.purchaseUnit||0),0));
    const hoursSale=round(hours.reduce((sum,row)=>sum+Number(row.hours||0)*Number(row.saleUnit||0),0));
    const materialPurchase=round(materials.reduce((sum,row)=>sum+Number(row.qty||0)*Number(row.purchaseUnit||0),0));
    const materialSale=round(materials.reduce((sum,row)=>sum+Number(row.qty||0)*Number(row.saleUnit||0),0));
    const purchaseTotal=round(hoursPurchase+materialPurchase);
    const saleTotal=round(hoursSale+materialSale);
    return {hoursPurchase, hoursSale, materialPurchase, materialSale, purchaseTotal, saleTotal, margin:round(saleTotal-purchaseTotal)};
  }
  function rowBox(group, title, cells, row){
    const box=el('div','','obracun-row');
    box.dataset.rowGroup=group;
    box.dataset.rowId=row?.id||'';
    box.dataset.sourceJobId=row?.sourceJobId||'';box._source={...row};
    box.appendChild(el('strong', title));
    cells.forEach(cell=>box.appendChild(cell));
    return box;
  }
  function render(host, doc){
    if(!host) return;
    const source=doc&&typeof doc==='object'?doc:{};
    host.replaceChildren();
    const mode=MODES.find(([id])=>id===source.mode);
    if(mode)host.appendChild(el('h3',mode[1]));
    clearPreview();
    host._record=source;
    status(source.number?[source.number,source.status].filter(Boolean).join(' · '):'');
    const profile=document.createElement('select');
    profile.id='obracunProfile';
    [['','Celoten obračun'],['ceo','CEO'],['accounting','Računovodstvo'],['individual','Posameznik'],['external','Zunanji']].forEach(([value,label])=>{
      const option=document.createElement('option');
      option.value=value;
      option.textContent=label;
      profile.appendChild(option);
    });
    host.appendChild(field('Profil', profile));
    const group=document.createElement('select');
    group.id='obracunGroup';
    [['none','Brez grupiranja'],['person','Po osebi'],['project','Po projektu'],['site','Po objektu'],['date','Po datumu']].forEach(([value,label])=>{
      const option=document.createElement('option');
      option.value=value;
      option.textContent=label;
      group.appendChild(option);
    });
    host.appendChild(field('Grupiranje', group));
    host.appendChild(field('Oseba za posameznika', control('input', '', 'profile', 'personEmail')));
    const external=el('div','','obracun-external');
    [['showHours','Prikaži ure'],['showMaterials','Prikaži material'],['showPrices','Prikaži prodajne cene'],['showNotes','Prikaži opombe'],['showPeopleNames','Prikaži imena']].forEach(([key,label])=>{
      const box=document.createElement('input');
      box.type='checkbox';
      box.dataset.external=key;
      if(key==='showHours') box.checked=true;
      const wrap=el('label','');
      wrap.appendChild(box);
      wrap.appendChild(el('span', label));
      external.appendChild(wrap);
    });
    host.appendChild(field('Zunanji profil', external));
    host.appendChild(el('h3', 'Ure'));
    (source.hours||[]).forEach(row=>host.appendChild(rowBox('hours', 'Vrstica ur', [
      field('Oseba', control('input', row.person, 'hours', 'person')),
      field('Ure', control('input', row.hours, 'hours', 'hours', 'number')),
      field('Nabavna cena', control('input', row.purchaseUnit, 'hours', 'purchaseUnit', 'number')),
      field('Prodajna cena', control('input', row.saleUnit, 'hours', 'saleUnit', 'number')),
      field('Opis dela', control('textarea', row.description, 'hours', 'description')),
      field('Zaračunljivo', control('input', row.billable, 'hours', 'billable', 'checkbox'))
    ], row)));
    host.appendChild(el('h3', 'Material'));
    (source.materials||[]).forEach(row=>host.appendChild(rowBox('materials', 'Vrstica materiala', [
      field('Material', control('input', row.description, 'materials', 'description')),
      field('Količina', control('input', row.qty, 'materials', 'qty', 'number')),
      field('Enota',control('input',row.uom||'kos','materials','uom')),
      field('Nabavna cena', control('input', row.purchaseUnit, 'materials', 'purchaseUnit', 'number')),
      field('Prodajna cena', control('input', row.saleUnit, 'materials', 'saleUnit', 'number')),
      field('Zaračunljivo', control('input', row.billable, 'materials', 'billable', 'checkbox'))
    ], row)));
    host.appendChild(el('h3', 'Dodatki in odbitki'));
    (source.additions||[]).forEach(row=>{
      const kind=document.createElement('select');
      kind.dataset.row='additions';
      kind.dataset.field='kind';
      [['dodatek','Dodatek'],['odbitek','Odbitek']].forEach(([value,label])=>{
        const option=document.createElement('option');
        option.value=value;
        option.textContent=label;
        if((row.kind||'dodatek')===value) option.selected=true;
        kind.appendChild(option);
      });
      kind.value=row.kind||'dodatek';
      host.appendChild(rowBox('additions', 'Dodatek ali odbitek', [
        field('Vrsta', kind),
        field('Oseba', control('input', row.person, 'additions', 'person')),
        field('Opis', control('input', row.description, 'additions', 'description')),
        field('Znesek', control('input', row.amount, 'additions', 'amount', 'number'))
      ], row));
    });
    host.appendChild(el('h3', 'Fiksna plačila'));
    (source.fixedPayments||[]).forEach(row=>host.appendChild(rowBox('fixedPayments', 'Fiksno plačilo', [
      field('Oseba', control('input', row.person, 'fixedPayments', 'person')),
      field('Opis', control('input', row.description, 'fixedPayments', 'description')),
      field('Znesek', control('input', row.amount, 'fixedPayments', 'amount', 'number'))
    ], row)));
    if(!source.issued&&!source.archived&&!['Izdano','Arhivirano'].includes(source.status)){
      const actions=el('div','','row-actions');
      for(const [group,label,row] of [['hours','+ Delo',{person:'',description:'',hours:0,purchaseUnit:0,saleUnit:0,billable:true}],['materials','+ Material',{description:'',qty:0,uom:'kos',purchaseUnit:0,saleUnit:0,billable:true}],['additions','+ Dodatek / odbitek',{kind:'dodatek',person:'',description:'',amount:0}],['fixedPayments','+ Fiksno plačilo',{person:'',description:'',amount:0}]]){
        const b=el('button',label,'btn');b.type='button';b.onclick=()=>{const parsed=read(host);if(!parsed.ok){document.getElementById('obracunEditorError').textContent=parsed.error;return;}const baseline=host._savedValue;render(host,{...source,...parsed.value,[group]:[...parsed.value[group],row]});host._savedValue=baseline;};actions.append(b);
      }
      host.append(actions);
      host.querySelectorAll('[data-row-group]').forEach(box=>{const b=el('button','Odstrani vrstico','btn');b.type='button';b.onclick=()=>{box.remove();host.oninput();};box.append(b);});
    }
    const notes=document.createElement('textarea');
    notes.dataset.field='notes';
    notes.value=source.notes||'';
    host.appendChild(field('Opombe', notes));
    const totals=preview(source);
    const summary=el('p', 'Nabavni znesek '+totals.purchaseTotal.toFixed(2)+' € · Prodajni znesek '+totals.saleTotal.toFixed(2)+' € · Marža '+totals.margin.toFixed(2)+' €');
    summary.id='obracunTotals';
    host.appendChild(summary);
    host._savedValue=JSON.stringify(read(host).value);
    host.oninput=()=>{clearPreview();const parsed=read(host);if(parsed.ok){const t=preview(parsed.value);const extras=parsed.value.additions.reduce((sum,r)=>sum+(r.kind==='odbitek'?-1:1)*r.amount,0)+parsed.value.fixedPayments.reduce((sum,r)=>sum+r.amount,0);summary.textContent='Nabavni znesek '+t.purchaseTotal.toFixed(2)+' € · Prodajni znesek '+t.saleTotal.toFixed(2)+' € · Dodatki / fiksna plačila '+extras.toFixed(2)+' €';}};
    if(source.status==='Izdano'||source.status==='Arhivirano'||source.issued||source.archived){
      host.appendChild(el('p', 'Izdan ali arhiviran obračun je nespremenljiv.'));
      host.querySelectorAll('input,select,textarea').forEach(node=>{node.disabled=true;});
    }
  }
  function names(value){
    return String(value||'').split(',').map(item=>item.trim()).filter(Boolean).map(name=>({name}));
  }
  function read(host){
    try{
      const source=host._record||{},meta={mode:source.mode||'custom',periodFrom:document.getElementById('settleFrom').value,periodTo:document.getElementById('settleTo').value,people:source.people||[],projects:source.projects||[],sites:source.sites||[]};
      host.querySelectorAll('[data-row="meta"], textarea[data-field="notes"], select[data-field="mode"]').forEach(node=>{meta[node.dataset.field]=node.value;});
      const grouped=(group, fields)=>[...host.querySelectorAll('[data-row-group="'+group+'"]')].map(box=>{
        const row={...box._source,id:box.dataset.rowId||'', sourceJobId:box.dataset.sourceJobId||''};
        box.querySelectorAll('[data-row="'+group+'"]').forEach(node=>{row[node.dataset.field]=node.type==='checkbox'?node.checked:node.value;});
        fields.forEach(name=>{if(!(name in row)) row[name]='';});
        return row;
      });
      const hours=grouped('hours', ['hours','purchaseUnit','saleUnit']).map(row=>({...row, hours:amount(row.hours), purchaseUnit:amount(row.purchaseUnit), saleUnit:amount(row.saleUnit)}));
      const materials=grouped('materials', ['qty','purchaseUnit','saleUnit']).map(row=>({...row, qty:amount(row.qty), purchaseUnit:amount(row.purchaseUnit), saleUnit:amount(row.saleUnit)}));
      const additions=grouped('additions', ['amount']).map(row=>({...row, amount:amount(row.amount)}));
      const fixedPayments=grouped('fixedPayments', ['amount']).map(row=>({...row, amount:amount(row.amount)}));
      const invalid=[...hours, ...materials, ...additions, ...fixedPayments].some(row=>Object.values(row).some(value=>Number.isNaN(value)||(typeof value==='number'&&value<0)));
      if(invalid||!meta.periodFrom||!meta.periodTo||meta.periodFrom>meta.periodTo) return {ok:false, error:'Preveri obdobje, ure in cene. Nabavna in prodajna cena ostaneta ločeni.'};
      return {ok:true, value:{mode:meta.mode, periodFrom:meta.periodFrom, periodTo:meta.periodTo, people:meta.people, projects:meta.projects, sites:meta.sites,title:source.title, hours, materials, additions, fixedPayments, notes:meta.notes||''}};
    }catch(error){
      return {ok:false, error:error.message||'Obračuna ni mogoče prebrati.'};
    }
  }
  let api=null;
  function status(message){
    const node=document.getElementById('obracunEditorStatus');
    if(node) node.textContent=message||'';
  }
  let previewUrl='',previewRequest=0;
  function clearPreview(){
    ++previewRequest;
    const frame=document.getElementById('obracunEditorFrame');
    if(frame){frame.hidden=true;frame.removeAttribute?.('src');}
    if(previewUrl){URL.revokeObjectURL(previewUrl);previewUrl='';}
  }
  async function download(kind){
    const error=document.getElementById('obracunEditorError');
    const current=api.document()?.obracun;
    if(!current?.id&&kind!=='preview'){if(error) error.textContent='Najprej shrani obračun.'; return;}
    if(error) error.textContent='';
    const profile=document.getElementById('obracunProfile');
    const group=document.getElementById('obracunGroup');
    const params=new URLSearchParams();
    if(profile&&profile.value) params.set('profile', profile.value);
    if(group&&group.value&&group.value!=='none') params.set('groupBy', group.value);
    const body=document.getElementById('obracunEditorBody');
    const parsed=read(body);
    if(!parsed.ok)throw Error(parsed.error);
    const changed=!current?.id||JSON.stringify(parsed.value)!==body._savedValue;
    if(changed&&kind!=='preview')throw Error('Pred prenosom shrani spremembe obračuna.');
    if(kind==='preview')clearPreview();
    const request=previewRequest;
    const person=body?.querySelector('[data-field="personEmail"]');
    if(profile&&profile.value==='individual'&&person&&person.value) params.set('personEmail', person.value);
    body?.querySelectorAll('[data-external]').forEach(node=>{if(node.checked) params.set(node.dataset.external,'1');});
    const query=params.toString()?'?'+params.toString():'';
    const path=changed?'preview':encodeURIComponent(current.id)+'/'+kind;
    const headers=api.headers?api.headers():{};
    const response=await fetch('/finance/settlement-editor/'+path+query,{
      credentials:'same-origin',headers:changed?{...headers,'Content-Type':'application/json'}:headers,
      ...(changed?{method:'POST',body:JSON.stringify(parsed.value)}:{})
    });
    if(!response.ok){
      const reason=await response.json().catch(()=>({}));
      if(error&&request===previewRequest)error.textContent=reason.message||reason.error||'Prenos ni uspel.';
      return;
    }
    const blob=await response.blob();
    if(request!==previewRequest||current!==api.document()?.obracun)return;
    const url=URL.createObjectURL(blob);
    if(kind==='preview'){
      const frame=document.getElementById('obracunEditorFrame');
      previewUrl=url;
      if(frame){frame.hidden=false; frame.src=url;}
      status('Predogled je pripravljen.');
      return;
    }
    const link=document.createElement('a');
    link.href=url;
    link.download=(current.number||'obracun')+(kind==='excel'?'.xlsx':'.pdf');
    link.click();
    status(kind==='excel'?'Excel je pripravljen.':'PDF je pripravljen.');
    setTimeout(()=>URL.revokeObjectURL(url),2000);
  }
  function bind(next){
    api=next;
    for(const id of ['settleFrom','settleTo'])document.getElementById(id)?.addEventListener('input',clearPreview);
    const button=document.getElementById('obracunEditorSave');
    [['obracunEditorPreview','preview'],['obracunEditorPdf','pdf'],['obracunEditorExcel','excel']].forEach(([id,kind])=>{
      const node=document.getElementById(id);
      if(!node||node.dataset.bound==='1') return;
      node.dataset.bound='1';
      node.addEventListener('click',()=>download(kind).catch(failure=>{const error=document.getElementById('obracunEditorError'); if(error) error.textContent=failure.message||'Prenos ni uspel.';}));
    });
    const invoice=document.getElementById('obracunEditorInvoice');
    if(invoice&&invoice.dataset.bound!=='1'){
      invoice.dataset.bound='1';
      invoice.addEventListener('click', async()=>{
        const error=document.getElementById('obracunEditorError');
        const current=api.document()?.obracun;
        const parsed=read(document.getElementById('obracunEditorBody'));
        if(!current?.id){if(error) error.textContent='Najprej shrani obračun.'; return;}
        if(!parsed.ok){if(error) error.textContent=parsed.error; return;}
        const itemIds=[...parsed.value.hours, ...parsed.value.materials].filter(row=>row.billable).map(row=>row.id).filter(Boolean);
        try{
          const doc=await api.fetchJSON('/finance/settlement-editor/'+encodeURIComponent(current.id)+'/create-invoice',{method:'POST',body:{itemIds}});
          if(error) error.textContent='';
          status('Račun '+ (doc.no||'osnutek') +' je ustvarjen iz izbranih postavk.');
          api.toast('Račun je ustvarjen.');
        }catch(failure){if(error) error.textContent=failure.message||'Računa ni mogoče ustvariti.';}
      });
    }
    if(!button||button.dataset.bound==='1') return;
    button.dataset.bound='1';
    button.addEventListener('click', async()=>{
      const host=document.getElementById('obracunEditorBody');
      const error=document.getElementById('obracunEditorError');
      const parsed=read(host);
      if(!parsed.ok){if(error) error.textContent=parsed.error; return;}
      if(!parsed.value.hours.length&&!parsed.value.materials.length&&!parsed.value.additions.length&&!parsed.value.fixedPayments.length){if(error)error.textContent='Dodaj vsaj eno postavko.';return;}
      const current=api.document()?.obracun;
      if(current&&(current.status==='Izdano'||current.status==='Arhivirano'||current.issued||current.archived)){if(error) error.textContent='Izdan ali arhiviran obračun je nespremenljiv.'; return;}
      try{
        const saved=current?.id?await api.fetchJSON('/finance/settlement-editor/'+encodeURIComponent(current.id),{method:'PUT',body:parsed.value}):await api.fetchJSON('/finance/settlement-editor',{method:'POST',body:parsed.value});
        if(error) error.textContent='';
        api.assign(saved);
        api.toast('Obračun shranjen.');
      }catch(failure){if(error) error.textContent=failure.message||'Shranjevanje ni uspelo.';}
    });
  }
  window.HTObracunEditor={render, read, preview, bind, clearPreview, modes:MODES};
})();
