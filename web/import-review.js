'use strict';
// The server owns the source rows and the user's draft. A confirmation always
// applies just the visible row. Selecting several rows only builds a queue.
(function(){
  const esc=v=>String(v??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const amount=v=>typeof v==='number'?v.toLocaleString('sl-SI',{minimumFractionDigits:2,maximumFractionDigits:12,useGrouping:false}):String(v??'');
  const present=v=>v!=null&&v!=='';
  const money=(v,currency='EUR')=>present(v)?amount(v)+' '+(currency==='EUR'?'€':currency):'brez cene';
  const labels={
    name:'Naziv',sku:'Šifra (SKU)',kind:'Vrsta postavke',uom:'Merska enota',proposedPrice:'Cena brez DDV (€)',
    vatId:'Davčna številka',address:'Naslov',post:'Pošta',email:'E-pošta',phone:'Telefon',
    type:'Vrsta dokumenta',no:'Številka',customerName:'Stranka',customerVatId:'Davčna številka stranke',customerAddress:'Naslov stranke',
    date:'Datum izdaje',dueDate:'Datum zapadlosti',serviceDate:'Datum storitve',net:'Osnova',vatAmount:'DDV',amount:'Skupaj',
    paymentStatus:'Status na izvirniku',paidDate:'Datum plačila',vatMode:'Obračun DDV',reverseChargeVat:'Informativni DDV',
    duplicateAction:'Ukrep pri dvojniku',documentKind:'Vrsta na izvirniku',supplier:'Dobavitelj',currency:'Valuta izvirnika',
    iban:'IBAN',reference:'Sklic',category:'Kategorija',fxRate:'Enote tuje valute za 1 EUR',fxDate:'Datum tečaja',fxSource:'Vir tečaja'
  };
  const choices={
    type:{'':'Izberi vrsto',invoice:'Račun',offer:'Ponudba',proforma:'Predračun',advance:'Avansni račun',credit:'Dobropis',internal:'Obračun'},
    kind:{MATERIAL:'Material',STORITVE:'Storitev',DELO:'Delo',PREVOZ:'Prevoz',MERITVE:'Meritev',PROGRAMIRANJE:'Programiranje',OSTALO:'Ostalo'},
    documentKind:{'':'Preveri vrsto',invoice:'Račun',receipt:'Blagajniški račun'},
    vatMode:{standard:'Običajen',reverse:'Obrnjena davčna obveznost'},
    paymentStatus:{'':'Izberi status',Izdano:'Izdano',Plačano:'Plačano',Stornirano:'Stornirano'},
    duplicateAction:{'':'Uvozi, če ni dvojnik',attach:'Poveži PDF z obstoječim dokumentom',skip:'Zaključi kot dvojnik brez uvoza'}
  };
  const columns={
    catalog:['name','sku','kind','uom','proposedPrice'],
    customers:['name','vatId','address','post','email','phone'],
    received:['supplier','vatId','no','documentKind','date','serviceDate','dueDate','currency','net','vatAmount','amount','iban','reference','category'],
    'issued-documents':['type','no','customerName','customerVatId','customerAddress','date','dueDate','paymentStatus','paidDate',
      'vatMode','reverseChargeVat','net','vatAmount','amount','duplicateAction']
  };
  const lineLabels={desc:'Opis',uom:'Enota',qty:'Količina',price:'Cena brez DDV',discount:'Popust (%)',vat:'Stopnja DDV (%)'};
  const decisions={imported:'Potrjene',existing:'Že obstoječe',attached:'Povezane',rejected:'Zavrnjene',skipped:'Preskočene',failed:'Neuspešne'};
  const rowStates={imported:'Potrjeno',existing:'Že obstaja',attached:'PDF povezan',rejected:'Zavrnjeno',skipped:'Preskočeno',failed:'Preveri napako',open:'Za pregled'};
  function sourceLabel(r){
    return [r.sourceFile,r.sourceSheet&&r.sourceSheet!=='CSV'&&'list '+r.sourceSheet,r.sourceRow!=null&&'vrstica '+r.sourceRow].filter(Boolean).join(' · ');
  }
  function open(r,purpose){return !r.applied&&!r.rejected&&(!r.duplicate||purpose==='issued-documents');}
  function title(r){return r.name||[r.supplier||r.customerName,r.no].filter(Boolean).join(' · ')||r.sourceFile||'Brez naziva';}
  function note(r){
    const issues=(r.reviewIssues||[]).map(i=>(labels[i.field]?labels[i.field]+' · ':'')+i.message);
    return [...new Set([r.note?.includes(r.priceIssue)?'':r.priceIssue,r.note,r.analysisError,...(r.warnings||[]),...issues].filter(Boolean))].join(' ');
  }
  function issue(r){return !!(r.needsReview||r.duplicate||r.duplicateDoc||r.analysisError||r.priceIssue||r.reviewIssues?.length||r.warnings?.length);}
  function lineItem(line){
    return '<div class="ir-line" data-review-item>'+Object.entries(lineLabels).map(([field,label])=>
      `<label class="field"><span>${label}</span><input data-line-key="${field}" ${['uom','desc'].includes(field)?'':'inputmode="decimal"'} value="${esc(line[field])}"></label>`
    ).join('')+'<button type="button" class="btn" data-remove-item>Odstrani postavko</button></div>';
  }
  function input(key,source,row,materialsOnly){
    const original=source.original?.[key]??(key==='proposedPrice'?source.sourcePrice:key==='sku'?source.originalSku:null)??source[key];
    const value=row[key]??'';
    const numeric=['net','vatAmount','amount','reverseChargeVat','fxRate','proposedPrice'].includes(key);
    const shown=numeric?amount(value):value;
    const attr='data-review-key="'+key+'" data-field="'+key+'"';
    // Keep an untouched numeric workbook cell numeric, including three-place prices.
    const number=typeof value==='number'?' data-raw-number="'+value+'"':'';
    const field=choices[key]?
      '<select '+attr+(materialsOnly&&key==='kind'?' disabled':'')+'>'+Object.entries(choices[key]).map(([v,label])=>
        '<option value="'+esc(v)+'" '+(value===v?'selected':'')+'>'+esc(label)+'</option>').join('')+'</select>':
      '<input '+attr+number+' type="'+(/date$/i.test(key)?'date':'text')+'" '+(numeric?'inputmode="decimal"':'')+' value="'+esc(shown)+'">';
    const sourceValue=choices[key]?.[original]??(numeric?amount(original):original);
    return '<label class="field ir-'+key+'"><span>'+labels[key]+'</span>'+field+
      (key==='duplicateAction'||key.startsWith('fx')?'':'<small data-source-value>Izvirnik · '+esc(present(sourceValue)?sourceValue:'—')+'</small>')+'</label>';
  }
  function effect(r,batch){
    if(batch.purpose==='catalog'){
      const current=r.existingId?[r.currentName||r.name,r.currentSku,r.currentUom,money(r.currentPrice)].filter(Boolean).join(' · '):'Povezava z obstoječim artiklom ni potrjena.';
      const stock=r.kind==='MATERIAL'?[
        present(r.sourceStock)&&'V datoteki '+r.sourceStock+' '+(r.uom||''),
        present(r.currentStock)&&'Na zalogi '+r.currentStock+' '+(r.currentUom||r.uom||''),'Zaloga ostane nespremenjena.'
      ].filter(Boolean).join(' · '):'';
      return '<b>V ceniku</b> · '+esc(current)+(stock?'<p>'+esc(stock)+'</p>':'')+
        '<small>'+esc([r.brand,r.model,r.gtin&&'GTIN '+r.gtin].filter(Boolean).join(' · '))+'</small>';
    }
    if(batch.purpose==='issued-documents'){
      const d=r.duplicateDoc;
      return '<b>Zgodovinski dokument</b> · Brez ponovne izdaje. Prodajne cene potrdiš ločeno.'+
        (d?'<p><b>Možen dvojnik</b> · '+esc([d.no,d.customerName,d.date,'osnova '+money(d.net),'DDV '+money(d.vatAmount),'skupaj '+money(d.amount)].join(' · '))+
          '</p><p>'+(d.canAttach?'Podatki izvirnika se ujemajo. Za povezavo PDF izberi ustrezen ukrep.':'Pred povezavo PDF uskladi številko, stranko, datum in vse zneske.')+'</p>':'');
    }
    if(batch.purpose==='received')return '<b>Prejeti račun</b> · Nabavne cene ostanejo pri dokumentu. '+
      (present(r.balanceDue)?'Za plačilo po izvirniku · '+esc(money(r.balanceDue,r.currency)):'');
    return r.duplicate?'Stranka že obstaja. Njen zapis bo ostal nespremenjen.':'Nova stranka. Obstoječi zapisi se ne prepišejo.';
  }
  function additional(source,row,purpose){
    if(purpose==='received'){
      const legal=source.legalReview;
      return '<fieldset class="ir-fx" data-fx><legend>Zgodovinski tečaj</legend><div class="ir-fields">'+
        ['fxRate','fxDate','fxSource'].map(k=>input(k,source,row)).join('')+'</div><output data-fx-preview></output></fieldset>'+
        '<details><summary>Nabavne postavke ('+(source.purchaseLines?.length||0)+')</summary>'+
        (source.purchaseLines||[]).map(r=>'<p>'+esc([r.name,r.qty??'—',r.uom,'×',r.price??'—','· DDV',r.vat??'—','%'].join(' '))+'</p>').join('')+'</details>'+
        (legal?'<details><summary>Pregled DDV in izvirnika</summary><p>'+esc(legal.uncertainty||'Preveri podatke na izvirniku.')+'</p><p>'+esc(legal.excerpt)+'</p><small>'+esc(legal.source)+'</small></details>':'');
    }
    if(purpose==='issued-documents'){
      const lines=row.items?.length?row.items:open(source,purpose)?[{discount:0}]:[];
      return '<h4>Postavke izvirnika</h4><p>Preveri vsote. Pri obrnjeni obveznosti vnesi informativno stopnjo DDV.</p>'+
        '<div data-review-items>'+lines.map(lineItem).join('')+'</div><button type="button" class="btn" data-review-add>Dodaj postavko</button>';
    }
    return '';
  }
  function values(detail){
    const edits={};
    for(const input of detail.querySelectorAll('[data-review-key]')){
      const key=input.dataset.reviewKey;
      let value=input.value;
      if(input.dataset.rawNumber!=null&&value===input.defaultValue)value=Number(input.dataset.rawNumber);
      else if(['amount','net','vatAmount'].includes(key)&&/^[+-]?\d+,\d+$/.test(value))value=value.replace(',','.');
      edits[key]=value;
    }
    if(detail.querySelector('[data-review-items]'))edits.items=[...detail.querySelectorAll('[data-review-item]')].map(el=>
      Object.fromEntries([...el.querySelectorAll('[data-line-key]')].map(input=>[input.dataset.lineKey,input.value])));
    return edits;
  }
  function showFx(detail){
    const box=detail.querySelector('[data-fx]');
    if(!box)return;
    const row=values(detail);
    box.hidden=!row.currency||row.currency.toUpperCase()==='EUR';
    if(box.hidden)return;
    const out=box.querySelector('output');
    try{out.textContent='Računovodska vrednost '+amount(HTFinanceFX.convert(row).amount)+' EUR · plačilo in provizijo potrdi v Banki.';}
    catch(e){out.textContent=e.message;}
  }
  function create({api,call,openBatch,updated}){
    const root=document.getElementById('inboundPreview');
    const find=selector=>root.querySelector(selector);
    const mobile=matchMedia('(max-width:780px)');
    let batch=null,active=null,selected,skipped,failed,edits,filter,query,visible,page,detailStep;
    let dirty=false,working=false,generation=0,saving=null,listScroll=0,windowScroll=0;
    const size=60;
    const isOpen=r=>open(r,batch.purpose);
    const rowData=r=>({...r,...r.confirmedEdits,...edits[r.id]});
    const status=r=>r.rejected?'rejected':r.applied?r.importDecision||'imported':!isOpen(r)?'existing':
      failed.has(r.id)?'failed':skipped.has(r.id)?'skipped':'open';
    const available=r=>isOpen(r)&&!skipped.has(r.id);
    function notice(text,error=false){
      const el=find('[data-review-status]');
      if(!el)return;
      el.textContent=text;
      el.classList.toggle('ir-error',error);
    }
    function show(next,{rowId}={}){
      generation++;
      batch=next;
      dirty=false;working=false;saving=null;
      root.inert=false;
      root.removeAttribute('aria-busy');
      root.replaceChildren();
      root.classList.toggle('import-review',!!batch);
      if(!batch){
        active=selected=skipped=failed=edits=visible=null;
        query=filter='';
        return;
      }
      const draft=batch.draft||{};
      const ids=new Set(batch.rows.filter(isOpen).map(r=>r.id));
      selected=new Set((draft.selectedIds||[]).filter(id=>ids.has(id)));
      skipped=new Set((draft.skippedIds||[]).filter(id=>ids.has(id)));
      edits=Object.fromEntries(Object.entries(draft.edits||{}).filter(([id])=>ids.has(id)));
      failed=new Set();
      filter=ids.size?'open':'all';query='';page=0;listScroll=0;windowScroll=0;
      const requested=rowId||draft.activeRowId;
      active=batch.rows.find(r=>r.id===requested)||batch.rows.find(available)||batch.rows.find(isOpen)||batch.rows[0];
      if(active&&!isOpen(active))filter='all';
      detailStep=!!rowId;
      root.innerHTML=`
        <div id="importReviewSummary" aria-live="polite"></div>
        <div data-review-status role="status"></div>
        <div class="ir-layout">
          <aside class="ir-list" aria-label="Vrstice za pregled">
            <label class="field"><span>Poišči vrstico</span><input id="importRowSearch" type="search" placeholder="Naziv, šifra ali številka"></label>
            <label class="field"><span>Prikaži</span><select id="importRowFilter">
              <option value="open">Odprte vrstice</option><option value="all">Vse vrstice</option>
              <option value="issues">S težavami</option><option value="selected">Označene</option>
              <option value="skipped">Za pozneje</option><option value="closed">Zaključene</option>
            </select></label>
            <div class="ir-buttons"><button type="button" class="btn" id="inboundSelect">Označi prikazane</button><button type="button" class="btn" id="inboundReject">Zavrni označene</button></div>
            <p data-selection-count></p><div data-review-list></div><div class="ir-buttons" data-review-pages></div>
          </aside>
          <article id="importReviewDetail" aria-label="Podrobnosti vrstice"></article>
        </div>
        <div data-related-batches></div>`;
      render();
      if(rowId&&active?.id===rowId)focusDetail();
    }
    function summary(){
      const counts={imported:0,existing:0,attached:0,rejected:0,skipped:0,failed:batch.errors?.length||0,open:0};
      const remaining=batch.rows.filter(isOpen).length,total=batch.rows.length,done=total-remaining;
      for(const row of batch.rows)counts[status(row)]++;
      const text=remaining?'Zaključene vrstice · '+done+' od '+total:total?'Pregled zaključen · '+done+' od '+total:'Paket nima vrstic';
      const metrics=Object.entries(decisions).map(([k,label])=>'<span data-count="'+k+'">'+label+' · '+counts[k]+'</span>').join('');
      find('#importReviewSummary').innerHTML=`<div class="ir-progress"><strong>${text}</strong><progress value="${done}" max="${total||1}" aria-label="Zaključene vrstice"></progress></div>
        <div class="ir-counts">${metrics}</div>`+(batch.errors||[]).map(e=>'<p class="ir-error">'+esc([e.file,e.error].filter(Boolean).join(' · '))+'</p>').join('');
      find('[data-related-batches]').innerHTML=batch.relatedBatchIds?.length?
        '<h3>Ločena odločitev o prodajnih cenah</h3><p>Predloge preveri posebej. Cenik še ni spremenjen.</p>'+
        batch.relatedBatchIds.map((id,i)=>'<button type="button" class="btn" data-sale-review="'+esc(id)+'">Preglej postavke računa '+(i+1)+'</button>').join(''):'';
    }
    function matches(r){
      if(filter==='open'&&!isOpen(r)||filter==='selected'&&!selected.has(r.id)||filter==='issues'&&!issue(r)&&!failed.has(r.id)||
         filter==='skipped'&&!skipped.has(r.id)||filter==='closed'&&isOpen(r))return false;
      const v=rowData(r);
      return !query||[title(v),r.sourceFile,v.sku,v.model,v.vatId,v.no].join(' ').toLocaleLowerCase('sl').includes(query);
    }
    function renderList(reveal=false){
      visible=batch.rows.filter(matches);
      if(reveal&&active&&visible.includes(active))page=Math.floor(visible.indexOf(active)/size);
      page=Math.max(0,Math.min(page,Math.ceil(visible.length/size)-1));
      const list=find('[data-review-list]');
      const rows=visible.slice(page*size,(page+1)*size);
      const inView=rows.filter(isOpen),checked=inView.filter(r=>selected.has(r.id)).length;
      find('#importRowFilter').value=filter;
      find('[data-selection-count]').textContent='Prikazane vrstice · '+rows.length+' od '+visible.length+' · Označene · '+selected.size+
        (selected.size>checked?' (skrite · '+(selected.size-checked)+')':'');
      find('#inboundSelect').disabled=!inView.length;
      find('#inboundSelect').textContent=checked&&checked===inView.length?'Odstrani oznake':'Označi prikazane';
      find('#inboundReject').disabled=!selected.size;
      list.innerHTML=rows.map(r=>{
        const v=rowData(r),name=title(v),state=status(r);
        const subtitle=[v.sku||v.no,v.uom,present(v.proposedPrice)?money(v.proposedPrice):present(v.amount)?money(v.amount,v.currency):''].filter(Boolean).join(' · ');
        return `<div data-import-row="${esc(r.id)}" class="ir-row ${r===active?'is-current':''}">
          <label><input type="checkbox" data-select aria-label="Označi ${esc(name)}" ${selected.has(r.id)?'checked':''} ${isOpen(r)?'':'disabled'}></label>
          <button type="button" data-open-row="${esc(r.id)}" aria-current="${r===active}">
            <strong>${esc(name)}</strong><small>${esc(subtitle)}</small>
            <span class="ir-state ${state==='failed'||state==='open'&&issue(r)?'ir-warning':''}">${state==='open'&&issue(r)?'Preveri podatke':rowStates[state]}</span>
          </button></div>`;
      }).join('')||'<p class="muted">Ni vrstic za izbrani filter.</p>';
      find('[data-review-pages]').innerHTML=visible.length>size?
        `<button class="btn" type="button" data-page="-1" ${page?'':'disabled'}>Prejšnje</button><span>${page+1} / ${Math.ceil(visible.length/size)}</span><button class="btn" type="button" data-page="1" ${(page+1)*size>=visible.length?'disabled':''}>Naslednje</button>`:'';
    }
    function renderDetail(){
      const detail=find('#importReviewDetail');
      root.classList.toggle('ir-detail-step',!!active&&detailStep);
      if(!active){detail.innerHTML='<p class="muted">Izberi vrstico za ogled podrobnosti.</p>';return;}
      const source=active,row=rowData(source),editable=isOpen(source),id=esc(source.id);
      const fields=columns[batch.purpose]||columns.catalog;
      const manager=batch.purpose==='catalog'&&row.kind==='MATERIAL'&&api.managerLink?.({from:'imports'});
      const info=note(source);
      const current=batch.rows.indexOf(source)+1;
      detail.innerHTML=`
        <button type="button" class="btn" data-review-back>← Nazaj na seznam</button>
        <header data-review-id="${id}"><small>Vrstica ${current} od ${batch.rows.length} · ${rowStates[status(source)]}</small>
          <h3 tabindex="-1">${esc(title(row))}</h3>
          <div class="ir-origin"><span>${esc(sourceLabel(source))}</span>${source.hasOriginal?'<button type="button" class="btn" data-review-original>Izvirnik</button>':''}</div>
        </header>
        <div class="ir-effect">${effect(source,batch)}${manager?'<button type="button" class="btn" data-import-material>Primerjaj v Manager PRO</button>':''}</div>
        ${editable&&info?'<p class="ir-advice">'+esc(info)+'</p>':''}
        <fieldset class="ir-edit" ${editable?'':'disabled'}>
          <legend>${editable?'Preveri predlog':'Zaključena vrstica'}</legend>
          <div class="ir-fields">${fields.map(key=>input(key,source,row,batch.materialsOnly)).join('')}</div>
          ${additional(source,row,batch.purpose)}
        </fieldset>
        <p data-review-error role="alert" tabindex="-1"></p>
        ${editable?`<div class="ir-buttons ir-actions">
          <button type="button" class="btn" data-review-save id="inboundSaveDraft">Shrani osnutek</button>
          <button type="button" class="btn" data-review-skip>Preskoči</button>
          <button type="button" class="btn btn-primary" data-review-confirm id="inboundApply">Potrdi in pojdi naprej</button>
        </div>`:''}`;
      showFx(detail);
    }
    function render(){
      const list=find('[data-review-list]'),scroll=list.scrollTop;
      summary();renderList(true);renderDetail();
      list.scrollTop=scroll;
    }
    function focusDetail(){
      const h=find('#importReviewDetail h3');
      h?.focus({preventScroll:true});
      if(mobile.matches)find('#importReviewDetail').scrollIntoView({block:'start'});
    }
    function modified(){
      dirty=true;
      notice('Osnutek vsebuje neshranjene spremembe.');
    }
    function remember(){
      if(!active||!isOpen(active))return;
      edits[active.id]=values(find('#importReviewDetail'));
      failed.delete(active.id);
      modified();
      showFx(find('#importReviewDetail'));
    }
    async function save(){
      if(saving)return saving;
      if(!batch||!dirty)return;
      const current=generation;
      const body={selectedIds:[...selected],skippedIds:[...skipped],activeRowId:active?.id,edits};
      const request=async()=>{
        const {draft}=await call('/batches/'+encodeURIComponent(batch.id)+'/draft',body);
        if(current!==generation)return;
        batch.draft=draft;
        dirty=false;
        notice('Osnutek je shranjen.');
        await updated(batch,{committed:false});
      };
      saving=request();
      try{await saving;}finally{if(generation===current)saving=null;}
    }
    async function flush(){
      if(working)throw Error('Počakaj na zaključek trenutnega opravila.');
      if(!dirty&&!saving)return;
      const current=generation;
      root.inert=true;
      try{await save();}
      catch(error){notice('Osnutek ni shranjen. '+error.message,true);throw error;}
      finally{if(generation===current)root.inert=false;}
    }
    function chooseNext(after){
      const anchor=batch.rows.findIndex(r=>r.id===after);
      const ordered=[...batch.rows.slice(anchor+1),...batch.rows.slice(0,anchor+1)];
      const next=ordered.find(r=>selected.has(r.id)&&available(r))||ordered.find(r=>available(r)&&matches(r))||ordered.find(available);
      active=next||ordered.find(isOpen)||batch.rows[anchor]||batch.rows[0];
      detailStep=!!next&&detailStep;
      if(!next)filter=skipped.size?'skipped':'all';
      if(active&&!matches(active)){
        query='';find('#importRowSearch').value='';
        filter=isOpen(active)?'open':'all';
      }
    }
    async function publish(reject){
      const ids=reject?[...selected]:[active?.id];
      if(!ids.length||!reject&&(!active||!isOpen(active)))return;
      if(reject){
        const marked=batch.rows.filter(r=>selected.has(r.id));
        if(marked.some(r=>!matches(r))){
          find('#importRowSearch').value=query='';
          filter='selected';page=0;renderList();
          notice('Prikazane so vse označene vrstice. Preveri jih pred zavrnitvijo.',true);
          return;
        }
        if(!confirm('Zavrnem označene vrstice ('+ids.length+')? Izvirniki ostanejo shranjeni.'))return;
      }
      const current=generation,id=active?.id||ids[0];
      if(!reject)remember();
      await save();
      if(current!==generation)return;
      const payload={selectedIds:ids,confirmed:true};
      let next;
      try{
        if(reject)next=await call('/batches/'+encodeURIComponent(batch.id)+'/reject',payload);
        else next=(await call('/apply',{...payload,batchId:batch.id,edits:{[id]:edits[id]}})).batch;
      }catch(error){
        if(current===generation){
          ids.forEach(key=>failed.add(key));
          summary();renderList();
        }
        throw error;
      }
      if(current!==generation||batch.id!==next?.id)return;
      batch=next;
      for(const key of ids){
        selected.delete(key);skipped.delete(key);failed.delete(key);delete edits[key];
      }
      if(!reject||ids.includes(id))chooseNext(id);
      else active=batch.rows.find(r=>r.id===id);
      render();
      notice(reject?'Označene vrstice so zavrnjene.':rowStates[status(batch.rows.find(r=>r.id===id))]+'.');
      try{await updated(batch,{committed:true});}
      catch{notice('Odločitev je shranjena. Seznama ni bilo mogoče osvežiti. Osveži stran.',true);}
      if(current===generation&&detailStep)focusDetail();
    }
    async function manager(){
      const row=active;
      const item=api.catalog().find(c=>c.kind==='MATERIAL'&&c.active!==false&&!c.archived&&!c.archivedAt&&!c.mappedTo&&c.id===(row.existingId||row.knowledge?.catalogId));
      const url=api.managerLink({from:'imports',batchId:batch.id,rowId:row.id,catalogId:item?.id,materialId:item?.materialId});
      if(!url)return;
      await save();
      history.replaceState(null,'','#imports?'+new URLSearchParams({batchId:batch.id,rowId:row.id}));
      location.assign(url);
    }
    async function original(){
      const row=active;
      try{
        const blob=await api.download('/finance/v5/imports/batches/'+encodeURIComponent(batch.id)+'/original/'+encodeURIComponent(row.id));
        if(!blob?.size)throw Error();
        HTDocumentExport.save(blob,String(row.sourceFile||'izvirnik').split(/[\\/]/).at(-1));
      }catch{throw Error('Izvirnika ni mogoče prenesti. Preveri povezavo ali dostop in poskusi znova.');}
    }
    async function action(run){
      if(working||saving)return;
      const current=generation;
      working=true;
      const area=find('[data-review-error]');
      if(area)area.textContent='';
      root.inert=true;
      root.setAttribute('aria-busy','true');
      try{await run();}
      catch(error){
        if(generation!==current)return;
        const message=error.message==='Failed to fetch'?'Povezava je prekinjena. Pred ponovitvijo preveri stanje paketa.':error.message;
        notice(message,true);
        const target=find('[data-review-error]');
        if(target){target.textContent=message;target.scrollIntoView({block:'nearest'});}
      }finally{
        if(generation===current){
          root.inert=false;
          root.removeAttribute('aria-busy');
          working=false;
        }
      }
    }
    function filterRows(){
      page=0;
      renderList();
      if(!visible.includes(active)){
        active=visible[0];detailStep=false;
        renderList();renderDetail();
      }
    }
    root.addEventListener('input',event=>{
      if(working||!batch)return;
      const input=event.target;
      if(input.id==='importRowSearch'){
        query=input.value.toLocaleLowerCase('sl').trim();filterRows();
      }else if(input.closest('.ir-edit'))remember();
    });
    root.addEventListener('change',event=>{
      if(working||!batch)return;
      const input=event.target;
      if(input.id==='importRowFilter'){filter=input.value;filterRows();}
      else if(input.matches('[data-select]')){
        const id=input.closest('[data-import-row]').dataset.importRow;
        if(input.checked){selected.add(id);skipped.delete(id);}else selected.delete(id);
        modified();filterRows();summary();
        find('[data-import-row="'+CSS.escape(id)+'"] [data-select]')?.focus({preventScroll:true});
      }else if(input.closest('.ir-edit')){remember();renderList();}
    });
    root.addEventListener('click',event=>{
      const button=event.target.closest('button');
      if(!button||button.disabled||working||saving||!batch)return;
      const data=button.dataset;
      if(data.openRow){
        windowScroll=window.scrollY;listScroll=find('[data-review-list]').scrollTop;
        active=batch.rows.find(r=>r.id===data.openRow);
        detailStep=true;render();focusDetail();
      }else if('reviewBack' in data){
        detailStep=false;render();
        find('[data-review-list]').scrollTop=listScroll;
        find('[data-open-row="'+CSS.escape(active.id)+'"]')?.focus({preventScroll:true});
        window.scrollTo({top:windowScroll,behavior:'instant'});
      }else if(data.page){
        page+=Number(data.page);renderList();find('[data-review-list]').scrollTop=0;
      }else if(button.id==='inboundSelect'){
        const rows=visible.slice(page*size,(page+1)*size).filter(isOpen);
        const clear=rows.every(r=>selected.has(r.id));
        for(const row of rows){
          if(clear)selected.delete(row.id);else{selected.add(row.id);skipped.delete(row.id);}
        }
        modified();renderList();summary();
      }else if(button.id==='inboundReject')action(()=>publish(true));
      else if('reviewConfirm' in data)action(()=>publish(false));
      else if('reviewSave' in data)action(async()=>{remember();await save();});
      else if('reviewSkip' in data)action(async()=>{
        const id=active.id;
        selected.delete(id);skipped.add(id);failed.delete(id);
        chooseNext(id);modified();render();
        await save();
        notice('Vrstica ostane odprta. Najdeš jo s filtrom »Za pozneje«.');
      });
      else if('reviewOriginal' in data)action(original);
      else if('importMaterial' in data)action(manager);
      else if(data.saleReview)openBatch(data.saleReview).catch(error=>notice(error.message,true));
      else if('reviewAdd' in data){
        find('[data-review-items]').insertAdjacentHTML('beforeend',lineItem({qty:1,uom:'kos',discount:0}));
        find('[data-review-item]:last-child input')?.focus();remember();
      }else if('removeItem' in data){button.closest('[data-review-item]').remove();remember();}
    });
    window.addEventListener('beforeunload',event=>{
      if(!dirty)return;
      event.preventDefault();event.returnValue='';
    });
    return {show,flush,get dirty(){return dirty;}};
  }
  window.HTImportReview={create};
})();
