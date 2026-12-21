'use strict';
// Optional project scope for a director's proforma. Issuing and numbering stay in Finance.
window.HTProformaAgreement=(()=>{
  const $=id=>document.getElementById(id);
  const show=(id,on)=>$(id).classList.toggle('hidden',!on);
  const issued=d=>!!(d.no&&d.date&&!d.external&&!d.importedOriginal&&d.agreement?.confirmed===true&&
    ['offer','proforma'].includes(d.type)&&/^(izdano|poslano|plačano|delno plačano|zapadlo|arhivirano)$/i.test(d.status));
  const binding=()=>JSON.stringify([$('customerSelect').value,$('projectSelect').value]);
  const namesEqual=(a,b)=>a.trim().toLocaleLowerCase('sl')===b.trim().toLocaleLowerCase('sl');
  let api,lastDoc,context,locked=false,creating=false,projectAttempt;
  const project=()=>api.state.projects.find(p=>p.id===$('projectSelect').value);
  const active=()=>api.director() && $('docType').value==='proforma';
  const status=(message='',error=false)=>{
    $('agreementStatus').classList.toggle('error',error);
    $('agreementStatus').textContent=message;
  };
  function editor(kind,open){
    show('agreement'+kind+'Editor',open);
    $('agreementAdd'+kind).setAttribute('aria-expanded',String(open));
    const field=$('agreementNew'+kind);
    if(open)field.focus();else field.value='';
  }
  function candidates(doc){
    const rows=api.state.docs.filter(issued);
    const replaced=new Set(rows.filter(d=>d.agreement.kind==='revision').map(d=>d.agreement.previousId));
    const byId=new Map(rows.map(d=>[d.id,d]));
    const addition=$('agreementKind').value==='addition';
    return rows.filter(d=>{
      if(d.id===doc.id||replaced.has(d.id)||d.projectId!==doc.projectId||(d.customer?.id||d.customerId)!==doc.customer?.id)return false;
      if(!addition)return true;
      // An addition may refer to a base or a revision of that base, never to another addition.
      const seen=new Set();
      while(d?.agreement.kind==='revision'&&!seen.has(d.id)){
        seen.add(d.id);d=byId.get(d.agreement.previousId);
      }
      return d?.agreement.kind==='base';
    });
  }
  function refreshFields(){
    const enabled=$('agreementEnabled').checked,kind=$('agreementKind').value;
    $('agreementParties').querySelector('.builder-project > span').textContent=enabled?'Projekt':'Projekt (neobvezno)';
    const revision=kind==='revision',previous=$('agreementPrevious').value;
    show('agreementFields',enabled);
    show('agreementPreviousField',kind!=='base');
    $('agreementPreviousLabel').textContent=revision?'Predračun, ki ga nadomestiš':'Povezani predračun (neobvezno)';
    $('agreementHint').textContent=revision?
      'Nova različica nadomesti izbrani predračun za isti objekt in sklop. Količini se ne seštejeta.':
      kind==='addition'?'Dodatek poveča obseg projekta. Vnesi samo dodatne postavke.':
      'Za poznejšo spremembo obsega izberi novo različico ali dodatek.';
    const prior=revision&&candidates(api.current()).find(d=>d.id===previous);
    if(prior){
      $('agreementObject').value=prior.agreement.objectId||prior.objectId||'';
      $('agreementSection').value=prior.agreement.section||'';
    }
    if(!enabled || revision)editor('Object',false);
    $('agreementObject').disabled=locked||revision||!project();
    $('agreementSection').disabled=locked||revision;
    $('agreementAddObject').disabled=locked||revision||!project();
    $('agreementCreateObject').disabled=locked||creating||revision||!project();
    $('agreementAddProject').disabled=locked||!$('customerSelect').value;
    $('agreementCreateProject').disabled=locked||creating||!$('customerSelect').value;
  }
  function render(doc){
    const on=active(),parties=$('agreementParties'),fields=$('docForm').querySelector('.builder-fields');
    const customer=$('customerSelect').closest('label'),site=$('projectSelect').closest('label');
    if(on && customer.parentElement!==parties)parties.append(customer,site);
    if(!on && customer.parentElement===parties){
      site.querySelector('span').textContent='Projekt (neobvezno)';
      fields.prepend(customer,site);
    }
    $('docForm').classList.toggle('proforma-party-fields',on);
    show('agreementPanel',on);
    const id=JSON.stringify([doc.id,doc.type,doc.customer?.id,doc.projectId]);
    if(lastDoc!==id){
      lastDoc=id;status();editor('Project',false);editor('Object',false);
    }
    if(!on)return;
    context=binding();
    const original=api.state.docs.find(d=>d.id===doc.id);
    const persisted=original&&original.status!=='Osnutek';
    locked=!!(original&&(HTFinanceLegal.isImmutable(original)||(persisted&&original.agreement)));
    $('agreementPanel').querySelectorAll('input,select,button').forEach(el=>el.disabled=locked);
    $('agreementEnabled').disabled=!!persisted||locked;
    const agreement=doc.agreement||{};
    $('agreementEnabled').checked=!!doc.agreement;
    $('agreementKind').value=agreement.kind||'base';
    $('agreementConfirmed').checked=agreement.confirmed===true;
    $('agreementSection').value=agreement.section||'';
    const object=$('agreementObject'),previous=$('agreementPrevious');
    object.replaceChildren(new Option('Brez objekta',''));
    for(const o of project()?.objects||[])object.add(new Option(o.name,o.id));
    object.value=agreement.objectId||doc.objectId||'';
    previous.replaceChildren(new Option('Izberi predračun',''));
    const available=candidates(doc);
    if(locked && agreement.previousId){
      const old=api.state.docs.find(d=>d.id===agreement.previousId);
      if(old&&!available.includes(old))available.push(old);
    }
    for(const d of available){
      const name=project()?.objects?.find(o=>o.id===d.agreement.objectId)?.name;
      previous.add(new Option([d.no,d.date,name,d.agreement.section].filter(Boolean).join(' · '),d.id));
    }
    previous.value=agreement.previousId||'';
    refreshFields();
  }
  function collect(type,doc){
    if(type!==doc.type)return {};
    if(type!=='proforma')return doc.agreement?{agreement:doc.agreement}:{};
    if(!active() || locked)return doc.agreement?{agreement:doc.agreement}:{};
    if(!$('agreementEnabled').checked)return {};
    const same=context===binding(),kind=$('agreementKind').value;
    return {agreement:{kind,previousId:same&&kind!=='base'?$('agreementPrevious').value:'',
      objectId:same?$('agreementObject').value:'',section:same?$('agreementSection').value.trim():'',
      confirmed:same&&$('agreementConfirmed').checked}};
  }
  function validate(d){
    const a=d.agreement;
    if(!a)return true;
    let error='';
    if(!api.director())error='Dogovor ureja in potrdi direktor.';
    else if(locked)error='Izdanega dogovora ni mogoče spremeniti. Pripravi novo različico ali dodatek.';
    else if(!d.customer?.id||!d.projectId)error='Za dogovor izberi stranko in projekt.';
    else if(a.kind==='revision'&&!a.previousId)error='Izberi aktivni predračun, ki ga nova različica nadomesti.';
    else if(a.previousId&&!candidates(d).some(p=>p.id===a.previousId))error='Prejšnji predračun ni več aktiven. Izberi drugega.';
    if(!error)return true;
    status(error,true);api.toast(error,true);
    if(active())$('agreementPanel').scrollIntoView({block:'center'});
    return false;
  }
  async function create(kind){
    if(!active()||locked||creating)return;
    const field=$('agreementNew'+kind),name=field.value.trim();
    const customerId=$('customerSelect').value,site=project(),docId=lastDoc;
    if(!name||!customerId)return status('Najprej izberi stranko in vnesi naziv.',true);
    if(kind==='Object'&&!site)return status('Najprej izberi projekt.',true);
    const current=()=>active()&&!locked&&lastDoc===docId;
    creating=true;refreshFields();status('Shranjujem …');
    try{
      if(kind==='Project'){
        const key=JSON.stringify([customerId,name]);
        if(projectAttempt?.key!==key)projectAttempt={key,token:HTSaveGuard.key()};
        const added=await api.fetchJSON('/projects',{method:'POST',finance:false,
          headers:{'Idempotency-Key':projectAttempt.token},body:{name}});
        const list=await api.fetchJSON('/finance/customers');
        const customer=list.find(c=>c.id===customerId);
        if(!customer)throw Error('Stranke ni več na seznamu. Projekt je ustvarjen.');
        const ids=customer.projectIds||[];
        if(!ids.includes(added.id)){
          customer.projectIds=[...ids,added.id];
          api.state.customers=await api.fetchJSON('/finance/customers',{method:'PUT',body:list});
        }else api.state.customers=list;
        projectAttempt=null;
        api.state.projects=[...api.state.projects.filter(p=>p.id!==added.id),added];
        if(!current())return;
        api.renderProjectOptions(customerId,added.id);
        $('projectSelect').dispatchEvent(new Event('input',{bubbles:true}));
      }else{
        const list=await api.fetchJSON('/projects',{finance:false});
        const latest=list.find(p=>p.id===site.id);
        if(!current())return;
        if(!latest)throw Error('Projekt ni več na voljo.');
        const objects=latest.objects||[];
        const existing=objects.find(o=>namesEqual(o.name,name));
        const object=existing||{id:HTSaveGuard.key(),name};
        const saved=existing?latest:await api.fetchJSON('/projects/'+encodeURIComponent(site.id),
          {method:'PATCH',finance:false,body:{objects:[...objects,object]}});
        api.state.projects=api.state.projects.map(p=>p.id===saved.id?saved:p);
        if(!current())return;
        render(api.current());
        $('agreementObject').value=object.id;
        $('agreementObject').dispatchEvent(new Event('input',{bubbles:true}));
      }
      editor(kind,false);status(kind==='Object'?'Objekt je izbran.':'Projekt je povezan s stranko.');
    }catch(error){if(current())status(error.message,true);}
    finally{creating=false;if(active())refreshFields();}
  }
  function init(config){
    api=config;
    for(const kind of ['Project','Object']){
      $('agreementAdd'+kind).onclick=()=>editor(kind,$('agreement'+kind+'Editor').classList.contains('hidden'));
      $('agreementCreate'+kind).onclick=()=>create(kind);
    }
    for(const id of ['agreementEnabled','agreementKind','agreementPrevious','agreementObject','agreementSection','agreementConfirmed']){
      $(id).addEventListener('input',()=>{
        if(!active()||locked)return;
        if(id!=='agreementConfirmed')$('agreementConfirmed').checked=false;
        if(id==='agreementKind')$('agreementPrevious').value='';
        status();refreshFields();api.changed();
        if(id==='agreementKind')render(api.current());
      });
    }
  }
  return {init,render,collect,validate};
})();
