// The server applies visibility rules once for the preview and both exports.
// Never fill gaps in the public view with fields from the internal record.
(function(){
  'use strict';
  const $=id=>document.getElementById(id);
  const fields={
    showSummary:'Povzetek',showWork:'Opravljeno delo',showMaterials:'Material',
    showPeopleNames:'Imena oseb',showHours:'Delo po urah',showQuantities:'Količine',
    showSections:'Sklopi',showDescriptions:'Opisi',showPrices:'Cene in zneski',
    showAdjustments:'Dodatki in odbitki',showNotes:'Opombe'
  };
  const labels={external:'Zunanji prejemnik',ceo:'Vodstvo',accounting:'Računovodstvo',individual:'Posameznik'};
  const parts={showSummary:'summary',showWork:'work',showPeopleNames:'people',showMaterials:'material',showAdjustments:'adjustments',showNotes:'notes'};
  function create({api,esc,num,money,unitMoney,table,busy,dateLabel}){
    let current=null,revision=0;
    const profile=$('settleProfile'),person=$('settleProfilePerson'),controls=$('settleProfileFields'),result=$('settleProfileResult');
    function clear(){
      revision++;
      result.replaceChildren();
      result.classList.add('hidden');
    }
    function reset(){
      current=null;
      clear();
      person.replaceChildren();
      controls.replaceChildren();
      $('settleProfilePanel').classList.add('hidden');
    }
    function settings(){
      clear();
      const external=profile.value==='external',individual=profile.value==='individual';
      person.closest('label').classList.toggle('hidden',!individual);
      $('settleProfileHint').textContent=external
        ?'Privzeto brez imen, cen, materiala in opomb. Pred prenosom preveri izpis za stranko.'
        :individual?'V izpisu so samo postavke izbrane osebe.':'Interni izpis. Izbor velja za predogled, PDF in Excel.';
      controls.innerHTML=Object.entries(fields).map(([field,label])=>{
        if(field==='showAdjustments'&&external)return '';
        if(field==='showNotes'&&!(profile.value==='ceo'||external&&api.director()))return '';
        const visible=external?!['showPeopleNames','showMaterials','showPrices','showNotes'].includes(field)
          :current.pdfOptions?.[parts[field]]!==false;
        return '<label><input type="checkbox" data-settle-field="'+field+'"'+(visible?' checked':'')+'>'+label+'</label>';
      }).join('');
    }
    function open(record){
      reset();
      current=record;
      const people=new Map();
      for(const row of [...(record.byPerson||[]),...record.work,...record.material,...record.adjustments]){
        if(row.email)people.set(row.email,row.person||row.name||row.email);
        if(row.ownerEmail)people.set(row.ownerEmail,row.ownerName||row.ownerEmail);
      }
      const profiles=[];
      if(record.kind==='projects')profiles.push('external');
      if(record.kind==='people'&&people.size===1)profiles.push('individual');
      if(api.director())profiles.push('ceo');
      profiles.push('accounting');
      if(people.size&&!profiles.includes('individual'))profiles.push('individual');
      profile.innerHTML=profiles.map(id=>'<option value="'+id+'">'+labels[id]+'</option>').join('');
      person.innerHTML=[...people].map(([email,name])=>'<option value="'+esc(email)+'">'+esc(name)+'</option>').join('');
      $('settleProfilePanel').classList.remove('hidden');
      settings();
    }
    function query(){
      const params=new URLSearchParams({profile:profile.value});
      if(profile.value==='individual'){
        if(!person.value)throw Error('Izberi osebo za interni izpis.');
        params.set('personEmail',person.value);
      }
      const selected=[];
      for(const el of controls.querySelectorAll('[data-settle-field]')){
        const name=el.dataset.settleField;
        if(!['showSummary','showWork'].includes(name))params.set(name,el.checked?'1':'0');
        if(el.checked&&parts[name])selected.push(parts[name]);
      }
      if(!selected.some(k=>k!=='people'))throw Error('Izberi vsaj en del izpisa.');
      params.set('parts',selected.join(','));
      return params;
    }
    const route=kind=>'/finance/work-settlements/'+encodeURIComponent(current.id)+'/'+kind+'?'+query();
    function rows(title,list){
      if(!list?.length)return '';
      const columns=[
        ['key','Skupina'],['hours','Ure',num],['labour','Delo',money],['material','Material',money],
        ['adjustments','Dodatki in odbitki',money],['total','Skupaj',money],
        ['date','Datum',value=>esc(dateLabel(value))],['project','Projekt'],['object','Objekt'],['section','Sklop'],
        ['person','Oseba'],['description','Opis'],['qty','Količina',num],['uom','Enota'],
        ['price','Cena na enoto',unitMoney],['value','Vrednost',money],['included','V izplačilu',value=>value?'Da':'Ne']
      ].filter(([key])=>list.some(row=>Object.hasOwn(row,key)&&row[key]!==''));
      return '<h3>'+title+'</h3>'+table(columns.map(c=>c[1]),list.map(row=>'<tr>'+columns.map(([key,,format])=>
        '<td>'+(row[key]===null?'—':row[key]===undefined?'':format?format(row[key]):esc(row[key]))+'</td>').join('')+'</tr>'));
    }
    async function preview(){
      clear();
      const request=revision,view=await api.fetchJSON(route('preview'));
      if(request!==revision)return;
      result.innerHTML='<div class="eyebrow">'+esc(labels[view.profile])+'</div><h2>'+esc(view.title)+'</h2>'+
        '<p>'+[view.number,view.version&&'Različica '+view.version,view.status,view.recipient].filter(Boolean).map(esc).join(' · ')+'</p>'+
        '<p class="muted">'+esc(dateLabel(view.from))+' – '+esc(dateLabel(view.to))+'</p>'+
        rows('Povzetek',Object.keys(view.totals||{}).length?[view.totals]:[])+
        rows('Po osebah',view.byPerson)+rows('Skupine',view.groups)+
        rows('Delo',view.work)+rows('Material',view.material)+rows('Dodatki in odbitki',view.adjustments)+
        (view.notes?'<p>'+esc(view.notes)+'</p>':'');
      result.classList.remove('hidden');
      result.scrollIntoView({block:'nearest'});
    }
    async function download(kind){
      const request=revision;
      const response=await fetch(route(kind),{headers:api.headers(),credentials:'same-origin',cache:'no-store',signal:api.signal});
      if(!response.ok){
        const body=await response.json().catch(()=>({}));
        throw Error(body.error||'Izpisa ni mogoče prenesti. Preveri izbrani profil.');
      }
      const payload=await response.blob();
      if(request!==revision)return;
      const a=document.createElement('a');
      a.href=api.fileUrl(payload);
      a.download=(current.number||'Obračun')+'-'+(current.version||1)+'-'+labels[profile.value]+(kind==='pdf'?'.pdf':'.xlsx');
      a.click();
    }
    profile.onchange=settings;
    person.onchange=controls.onchange=clear;
    $('settleProfilePreview').onclick=()=>busy(preview,'Pripravljam izpis …');
    return {reset,open,download};
  }
  window.HTSettlementProfiles={create};
})();
