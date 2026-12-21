'use strict';
(function(){
 const $=id=>document.getElementById(id);
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const formats={
  received:['pdf','xml','zip'],
  'issued-documents':['pdf','zip'],
  customers:['xlsx','xls','csv'],
  materials:['xlsx','xls','csv','zip'],
  catalog:['pdf','xlsx','xls','csv','zip']
 };
 const hints={
  received:'Za prejete račune izberi PDF ali račun UBL XML. Nabavne postavke ostanejo pri prejetem računu.',
  'issued-documents':'Ohrani izvirno številko, datum in status. Dokument se ne izda ponovno. Prenos cen v cenik potrdiš posebej.',
  customers:'Preveri imena, naslove in davčne številke pred potrditvijo.',
  materials:'Količine v datoteki so informativne. Uvoz ne spremeni evidentirane zaloge.',
  catalog:'Preveri predlagano vrsto, mersko enoto in prodajno ceno vsake postavke.'
 };
 const purposes={received:'Prejeti računi','issued-documents':'Izdani dokumenti',issued:'Izdani računi',catalog:'Cenik in materiali',customers:'Stranke',materials:'Material brez spremembe zaloge',zip:'Izvoz PDF',excel:'Izvoz Excel',archive:'Drugi dokumenti'};
 const names={customers:'Stranke',materials:'Material',catalog:'Cenik'};
 const statuses={review:'Za pregled',attention:'Preveri napake',applied:'Uvoženo',failed:'Napaka',assembled:'ZIP sestavljen',prepared:'Pripravljeno',rejected:'Zavrnjeno',draft:'Osnutek',skipped:'Preskočeno'};
 const statusFilter={open:['review'],closed:['applied','assembled','prepared'],draft:['draft'],error:['failed','attention'],rejected:['rejected']};
 const controlIds=['historySearch','historyDirection','historyPurpose','historyState','historyFrom','historyTo'];
 const date=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Ljubljana'});
 const direction=e=>e.direction||(['excel','zip'].includes(e.kind)?'export':'import');
 const purpose=e=>e.materialsOnly?'materials':e.kind||e.purpose;
 const title=e=>e.sourceType==='historical-sale'?'Prodajni cenik iz izdanega računa':purposes[purpose(e)]||'Drugo';
 function create({api,call,openBatch,leaveBatch,upload}){
  let active='import',file=null,events=[],historyVersion=0,exporting=false,sending=false;
  let openIds=new Set();
  const panel=$('view-imports'),buttons=[...panel.querySelectorAll('[data-transfer-tab]')];
  function status(message,error=false){
   $('inboundProgress').textContent=message;
   $('inboundProgress').classList.toggle('transfer-error',error);
  }
  function failed(e){
   status(e.message==='Failed to fetch'?'Povezava je prekinjena. Preveri omrežje in poskusi znova.':e.message,true);
  }
  async function tab(name,skipFlush=false){
   if(sending&&!skipFlush)return;
   if(name!==active&&!skipFlush)await leaveBatch();
   status('');
   active=name;
   for(const btn of buttons){
    const show=btn.dataset.transferTab===name;
    btn.setAttribute('aria-selected',String(show));
    btn.tabIndex=show?0:-1;
    $(btn.getAttribute('aria-controls')).hidden=!show;
   }
   if(name==='history')await history();
  }
  function batches(list,selectedId){
   const open=list.filter(b=>b.remaining>0).sort((a,b)=>b.createdAt-a.createdAt);
   openIds=new Set(open.map(b=>b.id));
   const count=open.length;
   $('openBatchBadge').textContent=count?'('+count+')':'';
   $('openBatchCount').textContent='Odprti paketi · '+count;
   const options=open.map(b=>{
    const label=[b.sourceFile,title(b),new Date(b.createdAt).toLocaleString('sl-SI'),b.remaining+' od '+b.count+' vrstic',b.hasDraft?'osnutek':''].filter(Boolean).join(' · ');
    return '<option value="'+esc(b.id)+'">'+esc(label)+'</option>';
   });
   $('inboundBatch').innerHTML='<option value="">'+(count?'Izberi paket za pregled':'Ni odprtih paketov')+'</option>'+options.join('');
   $('inboundBatch').value=open.some(b=>b.id===selectedId)?selectedId:'';
   const drafts=open.filter(b=>b.hasDraft);
   $('resumeImport').hidden=!drafts.length;
   $('resumeImport').innerHTML=drafts.length?'<h3>Moji osnutki</h3>'+drafts.map(b=>'<div class="transfer-list"><b>'+esc(b.sourceFile||title(b))+'</b><small>'+esc(new Date(b.createdAt).toLocaleString('sl-SI'))+'</small><button class="btn" type="button" data-resume-batch="'+esc(b.id)+'">Nadaljuj pregled</button></div>').join(''):'';
  }
  function config(){
   const purpose=$('localImportPurpose').value,list=formats[purpose];
   $('localImportFile').accept=list.map(x=>'.'+x).join(',');
   $('uploadHint').textContent=hints[purpose];
   $('uploadFormats').textContent=list.map(x=>x==='xml'?'UBL XML':x.toUpperCase()).join(' · ');
   $('uploadLimits').textContent=['Največ 8 MB na datoteko.',list.includes('xml')?'Račun XML do 4 MB.':'',list.includes('zip')?'ZIP do 12 MB, največ 30 datotek in 24 MB razpakirano.':'',list.includes('pdf')?'Lokalno branje skenov podpira do tri strani. Izvirnike računov shrani tudi zunaj aplikacije.':''].filter(Boolean).join(' ');
   choose(null);
  }
  function checkFile(candidate){
   if(!candidate)throw Error('Izberi datoteko.');
   const ext=candidate.name.split('.').pop().toLowerCase();
   if(!formats[$('localImportPurpose').value].includes(ext))throw Error('Vrsta datoteke ni podprta za ta namen. Izberi '+$('uploadFormats').textContent+'.');
   if(!candidate.size)throw Error('Datoteka je prazna. Izberi drugo datoteko.');
   const limit=ext==='zip'?12:ext==='xml'?4:8;
   if(candidate.size>limit*1024*1024)throw Error('Datoteka je prevelika. Omejitev za '+ext.toUpperCase()+' je '+limit+' MB.');
  }
  function choose(candidate){
   file=candidate;
   status('');
   $('uploadFileName').textContent=file?file.name+' · '+(file.size/1024).toLocaleString('sl-SI',{maximumFractionDigits:2})+' KB':'Izberi datoteko ali jo odloži tukaj';
   $('clearImportFile').hidden=!file;
   if(!file)$('localImportFile').value='';
   if(file)try{checkFile(file);}catch(e){failed(e);}
  }
  async function start(){
   if(sending)return;
   const controls=[$('localImportStart'),$('localImportPurpose'),$('localImportFile'),$('clearImportFile')];
   try{
    checkFile(file);
    sending=true;
    for(const button of controls)button.disabled=true;
    status('Pripravljam pregled …');
    await upload($('localImportPurpose').value,file);
    choose(null);
    status('Preglej vrstice in potrdi samo preverjene podatke.');
   }catch(e){failed(e);}
   finally{sending=false;for(const button of controls)button.disabled=false;}
  }
  function historyRows(){
   const [q,way,kind,state,from,to]=controlIds.map(id=>$(id).value.trim().toLowerCase());
   const visible=events.filter(e=>{
    const day=date.format(e.at);
    const text=[title(e),e.sourceFile,e.by,e.error,statuses[e.status],e.format,e.from,e.to,e.type].join(' ').toLowerCase();
    return (!q||text.includes(q))&&(!way||direction(e)===way)&&(!kind||purpose(e)===kind)&&
      (!state||statusFilter[state]?.includes(e.status))&&(!from||day>=from)&&(!to||day<=to);
   });
   $('historyCount').textContent=from&&to&&from>to?'Začetni datum ne sme biti po končnem.':'Prikaz dogodkov · '+visible.length+' od '+events.length+' (največ 200 zadnjih). Vsi odprti paketi so v pogledu Za pregled.';
   const labels=['Čas in uporabnik','Smer','Vrsta','Stanje in rezultat','Dejanje'];
   $('transferEvents').innerHTML=visible.length?'<table class="data-table"><thead><tr>'+labels.map(x=>'<th>'+x+'</th>').join('')+'</tr></thead><tbody>'+visible.map(e=>{
    const outgoing=direction(e)==='export';
    const action=e.batchId?'<button class="btn" type="button" data-history-batch="'+esc(e.batchId)+'">'+(openIds.has(e.batchId)?'Nadaljuj pregled':'Odpri rezultat')+'</button>':
      outgoing?'<button class="btn" type="button" data-history-export="'+esc(e.id)+'">Odpri izvoz</button>':'';
    const result=[statuses[e.status]||'Dogodek',e.count!=null?'število '+e.count:'',e.skipped?'preskočeno '+e.skipped:'',e.error].filter(Boolean).join(' · ');
    const kind=outgoing&&names[e.kind]?names[e.kind]:title(e);
    const cells=[esc(new Date(e.at).toLocaleString('sl-SI'))+'<small>'+esc(e.by||'')+'</small>',outgoing?'Izvoz':'Uvoz',
     esc([kind,e.format?.toUpperCase()].filter(Boolean).join(' · '))+'<small>'+esc(e.sourceFile||[e.from,e.to].filter(Boolean).join(' – '))+'</small>',esc(result),action];
    return '<tr>'+cells.map((cell,i)=>'<td data-label="'+labels[i]+'">'+cell+'</td>').join('')+'</tr>';
   }).join('')+'</tbody></table>':'<p>Ni dogodkov za izbrane filtre.</p>';
  }
  async function history(){
   const id=++historyVersion;
   $('transferEvents').replaceChildren();
   $('historyCount').textContent='Nalagam zgodovino …';
   try{
    const response=await call('/history');
    if(active!=='history'||id!==historyVersion)return;
    events=response.events||[];
    historyRows();
   }catch(e){if(id===historyVersion&&active==='history'){$('historyCount').textContent='';failed(e);}}
  }
  function exportLimit(){
   $('exportLimit').textContent=$('exportFormat').value==='zip'?'Do 20 dokumentov in 24 MB v enem arhivu.':'Do 2.000 dokumentov v eni preglednici.';
  }
  async function exportingFile(button){
   if(exporting)return;
   const output=$('exportStatus');
   const set=text=>output.textContent=text;
   const controls=panel.querySelectorAll('[data-transfer-panel=export] button');
   exporting=true;
   controls.forEach(b=>b.disabled=true);
   output.classList.remove('transfer-error');
   set('Pripravljam prenos …');
   try{
    const kind=button.dataset.workbook||button.dataset.exportData;
    if(!kind){
     const filters={from:$('exportFrom').value,to:$('exportTo').value,type:$('exportType').value};
     await HTDocumentExport.downloadDocuments(api,filters,$('exportFormat').value,set);
    }else{
     const csv=!!button.dataset.exportData;
     const blob=await api.download('/finance/v5/imports/workbooks/'+kind+(csv?'?format=csv':''));
     if(csv&&!blob.size)throw Error('Seznam je prazen.');
     if(!csv)await HTDocumentExport.checkWorkbook(blob);
     HTDocumentExport.save(blob,names[kind]+(csv?'.csv':'.xlsx'));
     set('Prenos je pripravljen · '+names[kind]+(csv?' CSV':' Excel'));
    }
   }catch(e){
    output.classList.add('transfer-error');
    set(e.message==='Failed to fetch'?'Povezava je prekinjena. Poskusi znova.':e.message);
   }finally{exporting=false;controls.forEach(b=>b.disabled=false);}
  }
  for(const [index,button] of buttons.entries()){
   button.onclick=()=>tab(button.dataset.transferTab).catch(failed);
   button.onkeydown=e=>{
    const next={ArrowLeft:(index-1+buttons.length)%buttons.length,ArrowRight:(index+1)%buttons.length,Home:0,End:buttons.length-1}[e.key];
    if(next==null)return;
    e.preventDefault();buttons[next].focus();buttons[next].click();
   };
  }
  $('localImportPurpose').onchange=config;
  $('localImportFile').onchange=e=>choose(e.target.files[0]||null);
  $('clearImportFile').onclick=()=>choose(null);
  const drop=$('transferDrop');
  drop.ondragover=e=>{e.preventDefault();drop.classList.add('over');};
  drop.ondragleave=()=>drop.classList.remove('over');
  drop.ondrop=e=>{
   e.preventDefault();drop.classList.remove('over');
   if(sending)return;
   choose(null);
   if(e.dataTransfer.files.length!==1){status('Izberi eno datoteko ali en arhiv ZIP.',true);return;}
   choose(e.dataTransfer.files[0]);
  };
  $('localImportStart').onclick=start;
  $('exportFormat').onchange=exportLimit;
  panel.querySelectorAll('[data-transfer-panel=export] button').forEach(button=>button.onclick=()=>exportingFile(button));
  for(const id of controlIds)$(id).oninput=historyRows;
  $('historyClear').onclick=()=>{for(const id of controlIds)$(id).value='';historyRows();};
  panel.addEventListener('click',e=>{
   const button=e.target.closest('[data-history-batch],[data-resume-batch],[data-history-export]');
   if(!button)return;
   const id=button.dataset.historyBatch||button.dataset.resumeBatch;
   if(id){openBatch(id).catch(failed);return;}
   const evt=events.find(item=>item.id===button.dataset.historyExport);
   if(!evt)return;
   tab('export').then(()=>{
    if(names[evt.kind]){
     const selector=evt.format==='csv'?'data-export-data':'data-workbook';
     panel.querySelector('['+selector+'="'+evt.kind+'"]')?.focus();return;
    }
    $('exportFrom').value=evt.from||'';$('exportTo').value=evt.to||'';
    $('exportType').value=evt.type||'all';$('exportFormat').value=evt.kind==='zip'?'zip':'xlsx';
    exportLimit();$('downloadDocuments').focus();
   }).catch(failed);
  });
  config();exportLimit();
  function reset(){
   ++historyVersion;
   events=[];
   openIds.clear();
   for(const id of controlIds)$(id).value='';
   $('transferEvents').replaceChildren();
   $('historyCount').textContent='';
   $('exportStatus').textContent='';
   choose(null);
   batches([],null);
   tab('import',true);
  }
  return {tab,batches,status,failed,reset,get active(){return active;}};
 }
 window.HTTransfer={create};
})();
