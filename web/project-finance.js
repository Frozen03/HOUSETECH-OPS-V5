// Shared project and site choices for receipts, transactions and issued documents.
(function(){
  'use strict';
  const byId=id=>document.getElementById(id);
  const decimal=value=>/^[0-9]+([.,][0-9]{1,2})?$/.test(String(value).trim())?Math.round(Number(String(value).replace(',','.'))*100):NaN;
  const labels={received:'Prejeti račun',transaction:'Transakcija',material:'Material iz dnevnika',labour:'Delo',payment:'Plačilo',issued:'Izdani dokument'};
  const digits=value=>new Intl.NumberFormat('sl-SI',{minimumFractionDigits:2,maximumFractionDigits:2}).format(value);
  function init(api){
    const {state,esc,money,displayDate,toast,fetchJSON}=api;
    let report=null;
    const project=id=>state.projects.find(p=>p.id===id);
    function scope(r){
      if(r.allocations?.length)return r.allocations.map(a=>scope(a)+' · '+money(a.amount)).join(' / ');
      const p=project(r.projectId);
      return [p?.name||r.project,p?.objects?.find(o=>o.id===r.objectId)?.name].filter(Boolean).join(' · ');
    }
    function objects(el,id,value='',placeholder='Vsi objekti'){
      el.replaceChildren(new Option(placeholder,''));
      for(const row of project(id)?.objects||[])if(row.id)el.append(new Option(row.name,row.id));
      el.value=value;
      if(el.selectedIndex<0)el.value='';
      el.disabled=el.options.length<2;
    }
    function projects(el,value='',placeholder='Brez projekta'){
      el.replaceChildren(new Option(placeholder,''));
      for(const row of state.projects)el.append(new Option(row.name,row.id));
      el.value=value;
      if(el.selectedIndex<0)el.value='';
    }
    function documentObject(doc){
      const id=byId('projectSelect').value;
      const field=byId('documentObjectField');
      const value=doc.projectId===id?doc.objectId||'':'';
      objects(byId('documentObject'),id,value,'Celoten projekt');
      field.hidden=!['invoice','offer','credit','advance'].includes(doc.type)||!id||byId('documentObject').disabled;
    }
    const originalPath=path=>typeof path==='string'&&(
      /^\/uploads\/finance-received\/[A-Za-z0-9_-]+\.pdf$/i.test(path)||
      /^\/finance\/v5\/imports\/batches\/[a-zA-Z0-9_-]+\/original\/[a-zA-Z0-9_-]+$/.test(path)
    );
    function original(row,issued=false){
      if(issued&&row?.id)return '<button type="button" class="btn" data-source-original data-server-pdf="'+esc(row.id)+'">Izvirnik</button>';
      if(!originalPath(row?.sourceFile))return '';
      return '<button type="button" class="btn" data-source-original="'+esc(row.sourceFile)+'">Izvirnik</button>';
    }
    document.addEventListener('click',async event=>{
      const button=event.target.closest('[data-source-original]');
      const path=button?.dataset.sourceOriginal;
      if(!originalPath(path))return;
      button.disabled=true;
      try{
        const response=await fetch(path,{headers:api.headers(),credentials:'same-origin',signal:api.signal,redirect:'error',cache:'no-store'});
        if(!response.ok)throw Error('Izvirnika ni mogoče prenesti.');
        const bytes=await response.blob(),link=document.createElement('a');
        const pdf=await bytes.slice(0,5).text()==='%PDF-';
        link.download=pdf?'Prejeti-racun.pdf':'Izvirnik';
        link.href=api.fileUrl(bytes);
        link.click();
      }catch{if(!api.signal.aborted)toast('Izvirnika ni mogoče prenesti. Preveri datoteko v zgodovini uvoza.',true);}
      finally{button.disabled=false;}
    });
    function allocationEditor(data,received){
      const host=byId('entityBody'),amount=received?byId('rAmount'):null;
      const title=received?'Razporeditev prejetega računa':'Razporeditev transakcije';
      const box=document.createElement('fieldset');
      box.className='fp-allocation wide';
      box.innerHTML='<legend>'+title+'</legend>'+
        '<label class="fp-check"><input id="rSplit" type="checkbox"> Razdeli med projekte</label>'+
        '<div id="allocationSingle" class="fp-filters"><label class="field"><span>Projekt</span><select id="rProject"></select></label>'+
        '<label class="field"><span>Objekt</span><select id="rObject"></select></label><div class="fp-materials"></div></div>'+
        '<div id="allocationParts" hidden><div id="allocationLines"></div><button type="button" class="btn" id="allocationAdd">Dodaj del</button></div>'+
        '<p id="allocationRemaining" role="status"></p>';
      host.append(box);
      const split=byId('rSplit'),single=byId('allocationSingle'),lines=byId('allocationLines');
      const full=()=>decimal(amount?amount.value:data.amount);
      const currency=received?'EUR':data.currency||'EUR';
      const format=cents=>digits(cents/100)+' '+currency;
      const summary=()=>{
        single.hidden=split.checked;
        byId('allocationParts').hidden=!split.checked;
        const total=full(),allocated=split.checked?[...lines.querySelectorAll('[data-allocation-amount]')]
          .reduce((sum,el)=>sum+(el.value?decimal(el.value):0),0):byId('rProject').value?total:0;
        const left=total-allocated,out=byId('allocationRemaining');
        out.classList.toggle('validation',left<0);
        out.textContent=!Number.isSafeInteger(left)?'Preveri zneske na dve decimalni mesti.':
          'Dodeljeno '+format(allocated)+' · '+(left<0?'Presežek '+format(-left):'Nerazporejeno '+format(left))+' · Skupaj '+format(total);
        return left;
      };
      let materialData;
      function wire(container,row){
        const p=container.querySelector('select'),o=container.querySelectorAll('select')[1];
        const keys=new Set(row.materialKeys||[]);
        projects(p,row.projectId);
        objects(o,p.value,row.objectId,'Celoten projekt');
        function materials(){
          const area=container.querySelector('.fp-materials');
          area.replaceChildren();
          if(!received||!p.value)return;
          area.innerHTML='<details><summary>Poveži porabo iz dnevnika ('+keys.size+')</summary><div></div></details>';
          const detail=area.firstElementChild,body=detail.querySelector('div');
          detail.ontoggle=async()=>{
            if(!detail.open||body.querySelector('input'))return;
            body.textContent='Iščem porabo na projektu …';
            try{
              const response=await (materialData||=fetchJSON('/finance/project-costs'));
              if(!detail.isConnected)return;
              const candidates=response.rows.filter(r=>r.kind==='material'&&r.projectId===p.value&&(!o.value||o.value===r.objectId)&&(!r.linkedId||r.linkedId===data.id));
              body.innerHTML=candidates.map(r=>'<label class="fp-check"><input type="checkbox" data-material-key value="'+esc(r.id)+'" '+(keys.has(r.id)?'checked':'')+'>'+esc([displayDate(r.date),scope(r),r.label].join(' · '))+'</label>').join('')||'Ni razpoložljive porabe na izbranem projektu.';
              body.onchange=e=>{
                if(e.target.checked)keys.add(e.target.value);else keys.delete(e.target.value);
                detail.querySelector('summary').textContent='Poveži porabo iz dnevnika ('+keys.size+')';
              };
            }catch{materialData=null;body.textContent='Porabe ni mogoče prikazati. Ponovno odpri seznam.';}
          };
        }
        p.onchange=()=>{objects(o,p.value,'','Celoten projekt');keys.clear();materials();summary();};
        o.onchange=()=>{keys.clear();materials();};
        materials();
        return ()=>({projectId:p.value,objectId:o.value,...(keys.size?{materialKeys:[...keys]}:{})});
      }
      const readSingle=wire(single,data);
      const readRows=new WeakMap();
      function add(row={}){
        const line=document.createElement('div');
        line.className='fp-filters fp-line';
        line.innerHTML='<label class="field"><span>Projekt</span><select data-allocation-project></select></label>'+
          '<label class="field"><span>Objekt</span><select data-allocation-object></select></label>'+
          '<label class="field"><span>Znesek · '+esc(currency)+'</span><input data-allocation-amount inputmode="decimal" value="'+esc(String(row.amount??'').replace('.',','))+'"></label>'+
          '<button class="btn" type="button" data-remove-allocation>Odstrani</button><div class="fp-materials"></div>';
        lines.append(line);
        line.querySelector('button').onclick=()=>{line.remove();summary();};
        readRows.set(line,wire(line,row));
        summary();
      }
      split.checked=!!data.allocations?.length;
      for(const row of data.allocations||[])add(row);
      split.onchange=()=>{if(split.checked&&!lines.children.length){add(readSingle());add();}summary();};
      byId('allocationAdd').onclick=()=>add();
      lines.oninput=summary;
      amount?.addEventListener('input',summary);
      summary();
      if(received){
        host.insertAdjacentHTML('beforeend','<label class="fp-check wide"><input type="checkbox" id="rReviewed"> Preveril sem dobavitelja, številko, datum in zneske na izvirniku.</label>');
        if(original(data))host.insertAdjacentHTML('afterbegin','<div class="wide">'+original(data)+'</div>');
      }
      return target=>{
        const left=summary();
        if(!Number.isSafeInteger(left)||left<0)throw Error('Preveri vsoto dodeljenih zneskov in izvirni znesek.');
        if(received&&!byId('rReviewed').checked){byId('rReviewed').focus();throw Error('Pred shranjevanjem potrdi pregled prejetega računa.');}
        delete target.allocations;
        delete target.materialKeys;
        if(!split.checked)Object.assign(target,readSingle());
        else{
          const allocations=[...lines.children].map(line=>{
            const choice=readRows.get(line)(),value=decimal(line.querySelector('[data-allocation-amount]').value);
            if(!choice.projectId||!(value>0))throw Error('Vsakemu delu določi projekt in pozitiven znesek.');
            return {...choice,amount:value/100};
          });
          if(!allocations.length)throw Error('Dodaj del ali izklopi delitev.');
          Object.assign(target,{allocations,projectId:'',objectId:''});
        }
        if(received)target.reviewed=true;
        return target;
      };
    }
    function renderCosts(){
      if(!report)return;
      const id=byId('costProject').value,obj=byId('costObject').value,kind=byId('costKind').value;
      const rows=report.rows.filter(row=>(!id||(id==='unassigned'?!row.projectId&&!row.projectIds?.length:row.projectId===id||row.projectIds?.includes(id)))&&
        (!obj||row.objectId===obj)&&(!kind||row.kind===kind));
      const total=rows.reduce((sum,r)=>sum+(r.projectId&&Number.isFinite(r.cost)?Math.round(100*r.cost):0),0)/100;
      const unknown=rows.filter(r=>r.cost==null&&['material','labour','received','transaction'].includes(r.kind)).length;
      const all=!id&&!obj&&!kind;
      byId('costSummary').innerHTML=[
        ['Dodeljeni stroški',money(all?report.totals.cost:total)],
        ['Neznane vrednosti',all?report.totals.unknown:unknown],
        ['Nerazporejeno · vsi prejeti računi',money(report.totals.unallocated)]
      ].map(([label,value])=>'<article class="kpi"><span>'+label+'</span><b>'+esc(value)+'</b></article>').join('');
      byId('costStatus').textContent='Prikazanih vrstic · '+rows.length+' / '+report.rows.length;
      byId('costRows').innerHTML=rows.map(r=>{
        const receipt=state.received.find(d=>d.id===(r.kind==='received'?r.id:r.linkedId));
        const doc=state.docs.find(d=>d.id===(r.kind==='issued'?r.id:r.linkedId));
        const amount=r.amount==null?'Neznano':digits(r.amount)+' '+(r.currency||'EUR');
        const extra=[r.qty!=null?digits(r.qty)+' '+(r.uom||''):'',r.originalAmount!=null&&r.originalAmount!==r.amount?'Izvirni znesek '+digits(r.originalAmount)+' '+(r.currency||'EUR'):'',
          r.remaining!=null?'Preostalo plačilo '+money(r.remaining):'',receipt?.no&&r.kind!=='received'?'Prejeti račun '+receipt.no:'',
          doc?.no&&r.kind!=='issued'?'Račun '+doc.no:''].filter(Boolean).join(' · ');
        const location=scope(r)||r.projectIds?.map(id=>project(id)?.name).filter(Boolean).join(' / ')||'Nerazporejeno';
        return '<article class="fp-cost" data-cost-row="'+esc(r.id)+'"><div><small>'+esc([labels[r.kind],displayDate(r.date),location].join(' · '))+'</small>'+
          '<b>'+esc(r.label)+'</b><small>'+esc(r.reason)+'</small>'+(extra?'<small>'+esc(extra)+'</small>':'')+'</div>'+
          '<div><small>Znesek · '+esc(amount)+'</small><b>'+(r.cost==null?'Strošek ni znan':'Strošek · '+money(r.cost))+'</b></div>'+
          '<div class="row-actions">'+(receipt?(receipt.fx?'':'<button class="btn" type="button" data-edit-rec="'+esc(receipt.id)+'">Preglej račun</button>')+original(receipt):
          doc?original(doc,true):r.kind==='transaction'?'<button type="button" class="btn" data-cost-bank="'+esc(r.id)+'">Odpri v banki</button>':'')+'</div></article>';
      }).join('')||'<p class="muted">Za izbrane filtre ni postavk.</p>';
    }
    let costsRequest=0;
    async function loadCosts(){
      const request=++costsRequest;
      byId('costStatus').textContent='Nalagam stroške in povezave …';
      try{
        const data=await fetchJSON('/finance/project-costs');
        if(api.signal.aborted||costsRequest!==request)return;
        report=data;
        const p=byId('costProject'),value=p.value;
        projects(p,value,'Vsi projekti');
        p.append(new Option('Brez projekta','unassigned'));
        if(value==='unassigned')p.value=value;
        objects(byId('costObject'),p.value,byId('costObject').value);
        renderCosts();
      }catch{
        if(api.signal.aborted||costsRequest!==request)return;
        report=null;
        byId('costStatus').textContent='Stroškov ni mogoče prebrati. Ponovno osveži podatke.';
        byId('costSummary').replaceChildren();byId('costRows').replaceChildren();
      }
    }
    byId('costProject').onchange=e=>{objects(byId('costObject'),e.target.value);renderCosts();};
    byId('costObject').onchange=byId('costKind').onchange=renderCosts;
    byId('costReload').onclick=loadCosts;
    byId('costRows').onclick=async e=>{
      const id=e.target.closest('[data-cost-bank]')?.dataset.costBank;
      if(!id)return;
      clearFilters();
      await api.switchView('bank');
      const el=document.querySelector('[data-tx-row="'+CSS.escape(id)+'"]');
      el?.scrollIntoView({block:'center'});
      el?.querySelector('button')?.focus({preventScroll:true});
    };
    document.addEventListener('click',event=>{
      const button=event.target.closest('[data-assign-tx]');
      if(!button)return;
      const record=state.transactions.find(t=>t.id===button.dataset.assignTx);
      if(!record||record.linkedDocId||record.linkedReceivedId)return;
      api.openEntity('Projekt transakcije',[],async()=>{
        const next=read({...record});
        await api.saveTransactions(state.transactions.map(t=>t===record?next:t));
      });
      const read=allocationEditor(record,false);
      byId('entityBody').insertAdjacentHTML('afterbegin','<p class="wide">'+esc([record.description,displayDate(record.date),api.transactionMoney(record)].join(' · '))+'</p>');
    });
    const signals=keys=>{
      const titles={potrditev:'Ročna potrditev',partner:'Poslovni partner',datum:'Datum',znesek:'Odprti znesek',
        sklic:'Sklic plačila',stevilka:'Številka računa',iban:'IBAN'};
      return (keys||[]).filter(key=>Object.hasOwn(titles,key)).map(key=>titles[key]);
    };
    function evidence(row,tx){
      const label=byId('linkReason');
      label.replaceChildren();
      if(!row)return;
      const document=tx.type==='out'?state.received.find(d=>d.id===row.id):state.docs.find(d=>d.id===row.id);
      const after=row.after??Math.max(0,Number(row.remaining)-Number(tx.amount));
      const matches=signals(row.signals);
      const reasons=[matches.length?'Ujemanje · '+matches.join(', '):'',row.ibanConflict?'IBAN je drugačen':'',
        row.partial?'Delno plačilo.':''].filter(Boolean);
      label.innerHTML='<b>'+esc([row.label,scope(document||row)].filter(Boolean).join(' · '))+'</b>'+
        '<p>'+esc(reasons.join(' · ')||'Preveri številko, prejemnika in sklic na izvirniku.')+'</p>'+
        '<p>Odprto '+money(row.remaining)+(row.fx?'':' · Po plačilu '+money(after))+'</p>'+original(document||row,tx.type==='in');
    }
    const bankPath=()=>{
      const params=new URLSearchParams();
      if(byId('bankFrom').value)params.set('from',byId('bankFrom').value);
      if(byId('bankTo').value)params.set('to',byId('bankTo').value);
      return 'accounts'+(params.size?'?'+params:'');
    };
    function clearFilters(){
      for(const field of ['bankFrom','bankTo','bankSearch','bankFilterDirection','bankFilterAccount','bankFilterCurrency'])byId(field).value='';
      byId('bankFilterArchived').value='all';
    }
    let refresh=0;
    async function reload(){
      const path=bankPath(),request=++refresh;
      const from=byId('bankFrom').value,to=byId('bankTo').value;
      const hint=byId('bankPeriodHint');
      if(from&&to&&to<from){
        hint.textContent='Začetek obdobja mora biti pred koncem. Prikazani so zadnji veljavni podatki.';
        return;
      }
      hint.textContent='Osvežujem stanja …';
      try{
        const result=await fetchJSON('/finance/'+path);
        if(request!==refresh||path!==bankPath()||api.signal.aborted)return;
        state.bankSummary=result;
        api.renderBank();
      }catch{if(!api.signal.aborted&&request===refresh)hint.textContent='Stanj ni mogoče osvežiti. Preveri obdobje in ponovno odpri Banko.';}
    }
    byId('bankClearPeriod').onclick=()=>{clearFilters();reload();};
    byId('bankFrom').onchange=byId('bankTo').onchange=reload;
    byId('bankFilterArchived').onchange=byId('bankFilterCurrency').onchange=api.renderBank;
    function bankRows(){
      const id=byId('bankFilterAccount').value,cur=byId('bankFilterCurrency').value,archived=byId('bankFilterArchived').value;
      const from=state.bankSummary?.filters?.from||'',to=state.bankSummary?.filters?.to||'';
      const allowed=new Set((state.bankSummary?.accounts||[]).filter(a=>!id||id===a.id).filter(a=>!cur||cur===a.currency)
        .filter(a=>archived==='all'||(archived==='archived')===!!a.archivedAt).map(a=>a.id));
      return state.transactions.filter(t=>(t.accountId?allowed.has(t.accountId):!id&&archived==='all')&&
        (!cur||cur===(t.currency||'EUR'))&&(!from||t.date>=from)&&(!to||t.date<=to));
    }

    function bankBalances(){
      const summary=state.bankSummary||{accounts:[]},accounts=summary.accounts||[];
      const active=accounts.filter(a=>!a.archivedAt);
      function fill(id,title,list,key,name){
        const el=byId(id),old=el.value;
        el.replaceChildren(new Option(title,''));
        for(const row of list)el.append(new Option(name(row),key(row)));
        if(list.some(x=>key(x)===old))el.value=old;
      }
      fill('bankFilterAccount','Vsi računi',accounts,a=>a.id,a=>a.name+(a.archivedAt?' · arhiv':''));
      fill('bankImportAccount','Samodejno prepoznaj račun',active,a=>a.id,a=>[a.name,a.accountIban||a.cardLast4||a.kind,a.currency].join(' · '));
      fill('bankFilterCurrency','Vse valute',[...new Set([...accounts.map(a=>a.currency),...state.transactions.map(t=>t.currency||'EUR')])],x=>x,x=>x);
      const id=byId('bankFilterAccount').value,cur=byId('bankFilterCurrency').value,archived=byId('bankFilterArchived').value;
      const visible=accounts.filter(a=>(!id||a.id===id)&&(!cur||cur===a.currency)&&(archived==='all'||(archived==='archived')===!!a.archivedAt));
      const totals=new Map();
      for(const row of visible.filter(r=>r.included)){
        if(!totals.has(row.currency))totals.set(row.currency,{cash:0,bank:0,known:0,unknown:0});
        const entry=totals.get(row.currency);
        if(row.balance==null)entry.unknown++;
        else{entry[row.kind==='cash'?'cash':'bank']+=Math.round(row.balance*100);entry.known++;}
      }
      const line=(label,entry,cur)=>'<div><dt>'+label+'</dt><dd>'+(entry?
        '<strong>'+digits(entry.amount)+' '+esc(cur)+'</strong><small>'+esc(displayDate(entry.date))+' · '+esc(entry.source||'Vir ni naveden')+'</small>':
        'Ni znano')+'</dd></div>';
      function card(row){
        const units=n=>digits(n)+' '+esc(row.currency);
        return '<article class="fp-account" data-balance-account="'+esc(row.id)+'">'+
          '<div class="panel-head"><div><b>'+esc([row.name,row.accountIban||row.cardLast4,row.currency].filter(Boolean).join(' · '))+'</b>'+
          (row.archivedAt?'<small>Arhiviran · zunaj skupnega stanja</small>':row.linkedAccountId?'<small>Vezana kartica · zunaj skupnega stanja</small>':'')+
          '</div><div class="row-actions">'+(row.archivedAt?'<button class="btn" data-restore-bank-account="'+esc(row.id)+'">Ponovno aktiviraj</button>':
            '<button class="btn" data-edit-bank-account="'+esc(row.id)+'">Uredi stanje</button><button class="icon-btn received-delete" aria-label="Arhiviraj račun" data-archive-bank-account="'+esc(row.id)+'"><i class="fa-solid fa-box-archive"></i></button>')+'</div></div>'+
          '<dl>'+line('Začetno stanje',row.opening,row.currency)+line('Stanje z izpiska',row.statement,row.currency)+line('Izračunano stanje',row.calculated,row.currency)+'</dl>'+
          '<p>Promet '+esc(row.from?displayDate(row.from):'od začetka')+' – '+esc(row.to?displayDate(row.to):'danes')+' · '+row.transactionCount+' transakcij</p>'+
          '<p>Prilivi '+units(row.inflow)+' · Odlivi '+units(row.outflow)+' · Razlika '+units(row.movement)+'</p>'+
          (row.difference!=null?'<b>Izpisek minus izračun · '+units(row.difference)+'</b>':'')+
          (row.warning?'<p class="fp-alert">'+esc(row.warning)+'</p>':'')+'</article>';
      }
      const totalLines=[...totals].map(([cur,t])=>'<p><b>'+esc(cur)+' · '+(t.known?(t.unknown?'Znani del ':'Stanje ')+digits((t.cash+t.bank)/100):'Ni znanega stanja')+'</b>'+
        (t.known?' · Banke in samostojne kartice '+digits(t.bank/100)+' · Gotovina '+digits(t.cash/100):'')+
        (t.unknown?' · Neznano ali neusklajeno '+t.unknown:'')+'</p>').join('');
      const archivedRows=visible.filter(a=>a.archivedAt);
      byId('bankBalances').innerHTML=totalLines+visible.filter(a=>!a.archivedAt).map(card).join('')+
        (archivedRows.length?'<details class="bank-archived" '+(archived==='archived'||id?'open':'')+'><summary>Arhivirani računi ('+archivedRows.length+')</summary>'+archivedRows.map(card).join('')+'</details>':'')+
        (!visible.length?'<p>Ni računov za izbrane filtre.</p>':'');
      byId('bankPeriodHint').textContent='Obdobje omejuje promet. Izračun upošteva vse potrjene knjižbe od začetnega stanja do izbranega konca. Brez lastnega računa v obdobju · '+(summary.unassigned||0)+'.';
      const selected=visible.filter(a=>a.included||id||archived==='archived');
      for(const [id,key] of [['bankIn','inflow'],['bankOut','outflow'],['bankNet','movement']]){
        const figures=new Map();
        for(const a of selected)figures.set(a.currency,(figures.get(a.currency)||0)+Math.round(a[key]*100));
        byId(id).textContent=[...figures].map(([currency,value])=>digits(value/100)+' '+currency).join(' · ')||'—';
      }
      byId('bankCount').textContent=String(selected.reduce((n,a)=>n+a.transactionCount,0));
    }
    api.signal.addEventListener('abort',()=>{report=null;costsRequest++;refresh++;},{once:true});
    return {bankBalances,bankRows,bankPath,clearFilters,reload,loadCosts,scope,documentObject,evidence,signals,allocationEditor,original};
  }
  window.HTProjectFinance={init};
})();
