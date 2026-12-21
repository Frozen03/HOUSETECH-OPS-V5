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
    if((group==='hours'||group==='materials')&&row.billable&&row.id){
      const select=el('input');select.type='checkbox';select.dataset.invoiceRow=row.id;
      box.appendChild(field('Na račun',select));
    }
    const who=el('details',null,'obracun-context');
    who.appendChild(el('summary','Za izpis posameznika'));
    who.appendChild(field('E-pošta osebe',control('input',row.personEmail||row.email,group,'personEmail','email')));
    box.appendChild(who);
    return box;
  }
  function render(host, doc){
    if(!host) return;
    const source=doc&&typeof doc==='object'?doc:{};
    host.replaceChildren();
    const chooser=byId('chooseEditorInvoice');
    if(chooser)chooser.hidden=source.mode==='people';
    const mode=MODES.find(([id])=>id===source.mode);
    if(mode)host.appendChild(el('h3',mode[1]));
    clearPreview();
    host._record=source;
    host._owner=source;
    status(source.number?[source.number,source.status].filter(Boolean).join(' · '):'');
    initExport(source);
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
    if(!locked(source)){
      const actions=el('div','','row-actions');
      for(const [group,label,row] of [['hours','+ Delo',{person:'',description:'',hours:0,purchaseUnit:0,saleUnit:0,billable:true}],['materials','+ Material',{description:'',qty:0,uom:'kos',purchaseUnit:0,saleUnit:0,billable:true}],['additions','+ Dodatek / odbitek',{kind:'dodatek',person:'',description:'',amount:0}],['fixedPayments','+ Fiksno plačilo',{person:'',description:'',amount:0}]]){
        const b=el('button',label,'btn');b.type='button';b.onclick=()=>{const parsed=read(host);if(!parsed.ok){document.getElementById('obracunEditorError').textContent=parsed.error;return;}const baseline=host._savedValue,owner=host._owner;render(host,{...source,...parsed.value,[group]:[...parsed.value[group],row]});host._savedValue=baseline;host._owner=owner;};actions.append(b);
      }
      host.append(actions);
      host.querySelectorAll('[data-row-group]').forEach(box=>{const b=el('button','Odstrani vrstico','btn');b.type='button';b.onclick=()=>{box.remove();host.oninput();};box.append(b);});
    }
    const notes=document.createElement('textarea');
    notes.dataset.field='notes';
    notes.value=source.notes||'';
    if(api?.canSeeNotes?.()!==false)host.appendChild(field('Opombe', notes));
    const totals=preview(source);
    const summary=el('p', 'Nabavni znesek '+totals.purchaseTotal.toFixed(2)+' € · Prodajni znesek '+totals.saleTotal.toFixed(2)+' € · Marža '+totals.margin.toFixed(2)+' €');
    summary.id='obracunTotals';
    host.appendChild(summary);
    host._savedValue=JSON.stringify(read(host).value);
    host.oninput=event=>{
      clearPreview();
      const parsed=read(host);
      if(api?.canSeeNotes&&parsed.ok&&(!event||['person','personEmail'].includes(event.target?.dataset?.field)))fillRecipients(parsed.value);
      if(parsed.ok){const t=preview(parsed.value);const extras=parsed.value.additions.reduce((sum,r)=>sum+(r.kind==='odbitek'?-1:1)*r.amount,0)+parsed.value.fixedPayments.reduce((sum,r)=>sum+r.amount,0);summary.textContent='Nabavni znesek '+t.purchaseTotal.toFixed(2)+' € · Prodajni znesek '+t.saleTotal.toFixed(2)+' € · Dodatki / fiksna plačila '+extras.toFixed(2)+' €';}};
    if(locked(source)){
      host.appendChild(el('p', 'Izdan ali arhiviran obračun je nespremenljiv.'));
      host.querySelectorAll('input,select,textarea').forEach(node=>{if(!node.dataset.invoiceRow)node.disabled=true;});
    }
  }
  const byId=id=>document.getElementById(id);
  function outputProfile(){
    return byId('obracunProfile').value==='third'?byId('obracunRecipient').value:byId('obracunProfile').value;
  }
  function updateExport(reset=false){
    const profile=outputProfile(),external=profile==='external',individual=profile==='individual';
    const admin=api.canSeeNotes();
    const parts=byId('obracunExport').querySelectorAll('[data-obr-part]');
    const names=byId('obracunNames'),prices=byId('obracunPrices');
    if(reset){names.checked=false;prices.checked=false;byId('obracunGroup').value='none';}
    names.closest('label').hidden=prices.closest('label').hidden=!external;
    byId('obracunRecipient').closest('label').hidden=!external&&!individual;
    byId('obracunPerson').closest('label').hidden=!individual;
    const mayName=!external||names.checked;
    const group=byId('obracunGroup');
    group.querySelector('[value=person]').disabled=!mayName;
    if(!mayName&&group.value==='person')group.value='none';
    for(const input of parts){
      const key=input.dataset.obrPart;
      input.disabled=key==='notes'&&(!admin||individual||profile==='accounting')
        ||key==='adjustments'&&external||key==='people'&&(!mayName||group.value==='person');
      input.closest('label').hidden=input.disabled;
      if(reset)input.checked=!external||['work','summary'].includes(key);
    }
    const hints={
      ceo:'Owner in CEO vidita nabavo, prodajo, maržo in interne opombe.',
      accounting:'Računovodstvo vidi finančne podatke brez internih opomb.',
      individual:'Vključene so le vrstice, povezane z izbrano e-pošto. Nabavne cene in marža so skrite.',
      external:'Imena in prodajne cene so privzeto skriti. Pred deljenjem preglej tudi prosto besedilo.'
    };
    byId('obracunAccessHint').textContent=hints[profile];
    clearPreview();
  }
  function fillRecipients(source){
    const select=byId('obracunPerson'),before=select.value;
    const people=new Map();
    for(const row of ['hours','materials','additions','fixedPayments'].flatMap(key=>source[key]||[])){
      const email=String(row.personEmail||'').trim().toLowerCase();
      if(email)people.set(email,[row.person,email].filter(Boolean).join(' · '));
    }
    select.replaceChildren(new Option(people.size?'Izberi osebo':'V vrstici dopolni e-pošto',''));
    for(const [email,label] of people)select.add(new Option(label,email));
    if(people.has(before))select.value=before;
  }
  function initExport(source){
    if(!api?.canSeeNotes)return;
    const panel=byId('obracunExport'),admin=api.canSeeNotes();
    const key=source.id||'new';
    const reset=panel.dataset.record!==key;
    panel.dataset.record=key;
    const profile=byId('obracunProfile');
    profile.querySelector('[value=ceo]').disabled=!admin;
    if(reset){
      profile.value=admin?'ceo':'accounting';
      byId('obracunRecipient').value='external';
      byId('obracunPerson').value='';
    }
    fillRecipients(source);
    panel.onchange=event=>updateExport(['obracunProfile','obracunRecipient'].includes(event.target.id));
    updateExport(reset);
  }
  function exportParams(){
    const profile=outputProfile();
    const params=new URLSearchParams({profile,groupBy:byId('obracunGroup').value});
    const parts=[...byId('obracunExport').querySelectorAll('[data-obr-part]:checked')].filter(n=>!n.disabled).map(n=>n.dataset.obrPart);
    if(!parts.length)throw Error('Izberi vsaj en del izpisa.');
    params.set('parts',parts.join(','));
    if(profile==='individual'){
      const email=byId('obracunPerson').value;
      if(!email)throw Error('Izberi osebo. Vrstice morajo vsebovati njeno e-pošto.');
      params.set('personEmail',email);
    }else if(profile==='external'){
      const flags={showHours:parts.includes('work'),showMaterials:parts.includes('material'),
        showNotes:parts.includes('notes'),showPrices:byId('obracunPrices').checked,showPeopleNames:byId('obracunNames').checked};
      for(const [flag,value] of Object.entries(flags))params.set(flag,value?'1':'0');
      if(!flags.showHours&&!flags.showMaterials)throw Error('Za zunanji izpis izberi delo ali material.');
    }
    return params;
  }
  function read(host){
    try{
      const source=host._record||{},meta={mode:source.mode||'custom',periodFrom:document.getElementById('settleFrom').value,periodTo:document.getElementById('settleTo').value,people:source.people||[],projects:source.projects||[],sites:source.sites||[]};
      host.querySelectorAll('[data-row="meta"], textarea[data-field="notes"], select[data-field="mode"]').forEach(node=>{meta[node.dataset.field]=node.value;});
      const grouped=(group, fields)=>[...host.querySelectorAll('[data-row-group="'+group+'"]')].map(box=>{
        const row={...box._source,id:box.dataset.rowId||'', sourceJobId:box.dataset.sourceJobId||''};
        box.querySelectorAll('[data-row="'+group+'"]').forEach(node=>{row[node.dataset.field]=node.type==='checkbox'?node.checked:node.value;});
        if(row.person!==box._source.person&&row.personEmail===box._source.personEmail)row.personEmail='';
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
    const params=exportParams();
    const body=document.getElementById('obracunEditorBody');
    const parsed=read(body);
    if(!parsed.ok)throw Error(parsed.error);
    const changed=!current?.id||JSON.stringify(parsed.value)!==body._savedValue;
    if(changed&&kind!=='preview')throw Error('Pred prenosom shrani spremembe obračuna.');
    if(kind==='preview')clearPreview();
    const request=previewRequest;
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
  function locked(record){
    return record?.issued||record?.archived||['Izdano','Arhivirano'].includes(record?.status);
  }
  function canLeave(){
    const record=api?.document?.()?.obracun,host=byId('obracunEditorBody');
    if(!record||!host?._record||locked(record))return true;
    const parsed=read(host);
    const changed=!parsed.ok||JSON.stringify(parsed.value)!==host._savedValue;
    return !changed||confirm('V obračunu so neshranjene spremembe. Jih želiš zavreči?');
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
    const choose=document.getElementById('chooseEditorInvoice');
    if(choose)choose.onclick=()=>{
      const record=api.document()?.obracun, host=byId('obracunEditorBody'), parsed=read(host);
      if(!record?.id||!parsed.ok||JSON.stringify(parsed.value)!==host._savedValue){
        byId('obracunEditorError').textContent='Pred pripravo računa shrani obračun.';
        return;
      }
      api.billFromSettlement(record.id);
    };
    const invoice=document.getElementById('obracunEditorInvoice');
    if(invoice&&invoice.dataset.bound!=='1'){
      invoice.dataset.bound='1';
      invoice.addEventListener('click', async()=>{
        const error=document.getElementById('obracunEditorError');
        const current=api.document()?.obracun;
        const parsed=read(document.getElementById('obracunEditorBody'));
        if(!current?.id){if(error) error.textContent='Najprej shrani obračun.'; return;}
        if(!parsed.ok){if(error) error.textContent=parsed.error; return;}
        const host=document.getElementById('obracunEditorBody');
        if(JSON.stringify(parsed.value)!==host._savedValue){error.textContent='Pred pripravo računa shrani spremembe.';return;}
        const selected=[...host.querySelectorAll('[data-invoice-row]:checked')];
        if(!selected.length){error.textContent='Pri želenih zaračunljivih postavkah označi »Na račun«.';return;}
        if(invoice.disabled)return;
        invoice.disabled=true;
        try{
          const itemIds=selected.map(box=>box.dataset.invoiceRow);
          const body={itemIds,revision:current.updatedAt??current.createdAt};
          const doc=current.mode==='people'
            ?await api.fetchJSON('/finance/settlement-editor/'+encodeURIComponent(current.id)+'/create-invoice',{method:'POST',body})
            :await api.createInvoice(current.id,body);
          api.invoiceCreated(doc);
          if(api.document()?.obracun!==current)return;
          if(error)error.textContent='';
          selected.forEach(box=>box.checked=false);
          status('Osnutek je v Računih. Pred izdajo preveri stranko in DDV.');
          api.toast('Osnutek računa je pripravljen.');
        }catch(failure){if(error)error.textContent=failure.message||'Računa ni mogoče pripraviti.';}
        finally{invoice.disabled=false;}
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
      if(locked(current)){if(error) error.textContent='Izdan ali arhiviran obračun je nespremenljiv.'; return;}
      try{
        const saved=current?.id?await api.fetchJSON('/finance/settlement-editor/'+encodeURIComponent(current.id),{method:'PUT',body:parsed.value}):await api.fetchJSON('/finance/settlement-editor',{method:'POST',body:parsed.value});
        if(error) error.textContent='';
        const panel=byId('obracunExport');
        if(panel)panel.dataset.record=saved.id;
        api.assign(saved);
        api.toast('Obračun shranjen.');
      }catch(failure){if(error) error.textContent=failure.message||'Shranjevanje ni uspelo.';}
    });
  }
  window.HTObracunEditor={render, read, preview, bind, clearPreview, canLeave, modes:MODES};
})();
