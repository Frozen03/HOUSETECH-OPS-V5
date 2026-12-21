(function(){
  'use strict';
  const labels={
    job:'Dnevnik',material:'Material iz dnevnika',labour:'Delo iz dnevnika',
    settlement:'Obračun',issued:'Izdani račun',agreement:'Predračun',
    received:'Prejeti račun',transaction:'Transakcija',payment:'Plačilo',draft:'Osnutek'
  };
  const alerts={hours:'Presežene ure',excess:'Presežena količina',extra:'Dodatno delo',unknown:'Preveri podatke'};
  const groups=[
    ['Dogovor in izvedba',['agreed','performed','confirmed','unbilled']],
    ['Računi in plačila',['issued','paid','open','drafts']],
    ['Ocena poslovanja',['cost','result']]
  ];
  const basis={
    agreed:'Brez DDV', performed:'Iz dnevnikov',confirmed:'Brez DDV',unbilled:'Brez DDV',
    issued:'Brez DDV',paid:'Z DDV',open:'Z DDV',drafts:'Brez DDV · ločeno',
    cost:'Upoštevani stroški',result:'Ocena'
  };
  const amount=(value,unit='EUR')=>{
    if(!Number.isFinite(value))return 'Ni podatka';
    if(unit==='EUR')return value.toLocaleString('sl-SI',{style:'currency',currency:'EUR',useGrouping:'always'});
    return value.toLocaleString('sl-SI',{maximumFractionDigits:4})+' '+unit;
  };
  function date(value){
    const match=/^(\d{4})-(\d\d)-(\d\d)/.exec(value);
    return match?Number(match[3])+'. '+Number(match[2])+'. '+match[1]:value||'';
  }
  function el(tag,css,text){
    const node=document.createElement(tag);
    if(css)node.className=css;
    if(text!=null)node.textContent=text;
    return node;
  }
  function button(text,id,action){
    const node=el('button','btn',text);
    node.id=id;
    node.type='button';
    node.onclick=action;
    return node;
  }
  function source(kind,id,text){
    if(!id||!Object.hasOwn(labels,kind))return null;
    const job=['material','labour','job'].includes(kind);
    const query=new URLSearchParams(job?{id}:{kind:kind==='payment'?'transaction':kind,id});
    const link=el('a','btn',text||(job?'Odpri dnevnik':kind==='payment'?'Odpri plačilo':'Odpri vir'));
    link.href=(job?'./index.html#journal?':'./Finance.html#source?')+query;
    link.target='_blank';
    link.rel='noopener noreferrer';
    link.dataset.dashboardSource=kind;
    link.title='Odpri v novem zavihku';
    return link;
  }
  function sourceLinks(row){
    const links=el('div','dp-source');
    const journal=['material','labour'].includes(row.kind);
    const main=row.legacy&&row.kind==='payment'?null:
      source(row.kind,journal?row.jobId:row.id);
    if(main)links.append(main);
    if(row.linkedId&&['payment','issued','material'].includes(row.kind)){
      const related=source(row.kind==='material'?'received':'issued',row.linkedId,'Povezani račun');
      if(related)links.append(related);
    }
    if(!links.childElementCount)links.textContent='Vir ni na voljo';
    return links;
  }
  async function load({root,fetchJSON,signal,projectId,refresh,projects}){
    root.replaceChildren(el('p','muted','Nalagam pregled poslovanja …'));
    const data=await fetchJSON('/manager/project-dashboard');
    if(signal.aborted)return;
    if(!data?.company?.metrics||!Array.isArray(data.projects))throw Error('Podatki za pregled niso na voljo.');
    const byId=new Map(data.projects.map(p=>[p.id,p]));
    const directory=new Map(projects.map(p=>[p.id,p]));
    const select=el('select');
    select.id='dashboardProject';
    select.add(new Option('Celotno podjetje',''));
    for(const p of data.projects)select.add(new Option(p.name||p.id,p.id));
    if(byId.has(projectId))select.value=projectId;
    const toolbar=el('div','dp-tools');
    const label=el('label','field','Projekt ali podjetje');
    label.htmlFor=select.id;
    label.append(select);
    toolbar.append(label,button('Osveži','dashboardRefresh',()=>refresh(select.value)));
    const overview=el('section','dp-overview');
    const evidence=el('section','dp-evidence');
    evidence.id='dashboardEvidence';
    evidence.hidden=true;
    root.replaceChildren(toolbar,overview,evidence);

    const site=row=>{
      const project=directory.get(row.projectId);
      const object=row.objectName||project?.objects?.find(o=>o.id===row.objectId)?.name||row.objectId;
      return [byId.get(row.projectId)?.name||project?.name||row.projectId||'Brez projekta',
        object||'Celoten projekt'].join(' · ');
    };
    function reasonList(scope){
      const reasons=el('section','dp-reasons');
      reasons.id=evidence.hidden?'dashboardReasons':'dashboardEvidenceReasons';
      if(!scope.reasons?.length){reasons.hidden=true;return reasons;}
      const list=el('ul');
      for(const reason of scope.reasons)list.append(el('li','',reason));
      reasons.append(el('h3','','Nepopolni podatki'),list);
      return reasons;
    }
    function rowCard(row,unit){
      const card=el('article','dp-proof');
      const text=el('div');
      text.append(el('small','muted',[labels[row.kind]||'Vir',date(row.date),site(row)].filter(Boolean).join(' · ')),
        el('h4','',row.label));
      if(row.reason)text.append(el('p','muted',row.reason));
      card.append(text,el('strong','dp-number',amount(row.amount,row.unit||unit)),sourceLinks(row));
      return card;
    }
    function showRows(origin,title,summary,description,entry){
      overview.hidden=true;
      toolbar.hidden=true;
      evidence.hidden=false;
      const back=button('Nazaj na pregled','dashboardBack',()=>{
        evidence.hidden=true;
        evidence.replaceChildren();
        toolbar.hidden=overview.hidden=false;
        origin.focus();
      });
      const heading=el('header','dp-head');
      heading.append(el('h3','',title),back);
      evidence.replaceChildren(heading,el('p','dp-total',summary),el('p','muted',description));
      const rows=entry.rows||[];
      if(entry.partial)evidence.append(reasonList(byId.get(select.value)||data.company));
      if(!rows.length)evidence.append(el('p','muted','Za izbrani prikaz ni dokazil.'));
      const list=el('div','dp-rows');
      let shown=0;
      const more=button('Prikaži več dokazil','dashboardMore',()=>{
        const end=Math.min(rows.length,shown+40);
        while(shown<end)list.append(rowCard(rows[shown++],entry.unit));
        more.hidden=shown===rows.length;
      });
      more.onclick();
      evidence.append(list,more);
      back.focus({preventScroll:true});
      evidence.scrollIntoView({block:'start'});
    }
    function metricCard(scope,key){
      const metric=scope.metrics[key];
      const card=el('button','dp-card');
      card.type='button';
      card.dataset.metric=key;
      const value=amount(metric.value,metric.unit);
      const note=metric.partial?(metric.value==null?'Nepopolno':'Znani del'):'';
      const caption=el('span','dp-caption',metric.label);
      const hint=el('small','muted',basis[key]);
      if(note)hint.append(el('b','dp-partial',note));
      card.append(caption,el('strong','dp-number',value),hint);
      card.onclick=()=>showRows(card,metric.label,[
        select.selectedOptions[0].textContent,note,value,basis[key]
      ].filter(Boolean).join(' · '),metric.description,metric);
      return card;
    }
    function warningCard(warning){
      const card=el('button','dp-alert');
      card.type='button';
      card.dataset.warning=warning.kind;
      const kind=alerts[warning.kind]||'Preveri podatke';
      const title=warning.label&&warning.label!==kind?kind+' · '+warning.label:kind;
      const compare='Izvedeno '+amount(warning.actual,warning.unit)+' · Načrtovano '+amount(warning.planned,warning.unit);
      const location=site(warning);
      card.append(el('small','muted',location),el('strong','',title),
        el('span','dp-number',compare),el('span','muted',warning.reason));
      card.onclick=()=>showRows(card,title,location+' · '+compare,warning.reason,warning);
      return card;
    }
    function render(){
      const scope=byId.get(select.value)||data.company;
      const content=el('div','dp-groups');
      for(const [title,keys] of groups){
        const group=el('section');
        const cards=el('div','dp-cards');
        for(const key of keys)cards.append(metricCard(scope,key));
        group.append(el('h3','',title),cards);
        content.append(group);
      }
      const warnings=el('section','dp-warnings');
      warnings.id='dashboardWarnings';
      warnings.append(el('h3','','Opozorila'));
      if(scope.warnings?.length){
        warnings.append(el('p','muted','Izberi opozorilo za primerjavo dokazil. Presežene ure same po sebi ne pomenijo dodatnega obračuna.'));
        for(const warning of scope.warnings)warnings.append(warningCard(warning));
      }else warnings.append(el('p','muted','Za izbrani pregled ni opozoril.'));
      overview.replaceChildren(el('p','muted','Izberi podatek za razčlenitev in povezave do virov.'),
        reasonList(scope),content,warnings);
    }
    select.onchange=render;
    render();
  }
  window.HTProjectDashboard={load};
})();
