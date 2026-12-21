const {outputText}=require('./settlement-text');
const PROFILES = {
  ceo: 'ceo',
  accounting: 'accounting', racunovodstvo: 'accounting',
  individual: 'individual', posameznik: 'individual',
  external: 'external', zunanji: 'external'
};
const GROUPS = {none: 'none', person: 'person', project: 'project', site: 'site', date: 'date'};
const EXTERNAL_FLAGS = ['showHours', 'showMaterials', 'showPrices', 'showNotes', 'showPeopleNames'];

function round(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}
function fail(message) {
  const error = new Error(message);
  error.status = 400;
  throw error;
}
function normalizeProfile(value) {
  const key = String(value ?? '').trim().toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(PROFILES, key)) fail('Neznan profil.');
  return PROFILES[key];
}
function normalizeGroup(value) {
  const key = String(value ?? 'none').trim().toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(GROUPS, key)) fail('Neznano grupiranje.');
  return GROUPS[key];
}
function clone(value) {
  return JSON.parse(JSON.stringify(value && typeof value === 'object' ? value : {}));
}
function externalFlags(input) {
  const source = input && typeof input === 'object' ? input : {};
  const flags = {showHours: true, showMaterials: false, showPrices: false, showNotes: false, showPeopleNames: false};
  for (const key of EXTERNAL_FLAGS) if (typeof source[key] === 'boolean') flags[key] = source[key];
  return flags;
}
function matches(row, target) {
  const email = String(target.email || '').trim().toLowerCase();
  const name = String(target.name || '').trim();
  const id = String(target.id || '').trim();
  if (!email && !name && !id) return false;
  const rowEmail = String(row.personEmail || row.email || '').trim().toLowerCase();
  const rowName = String(row.person || row.name || '').trim();
  const rowId = String(row.personId || '').trim();
  if (email) return !!rowEmail && rowEmail === email;
  if (id) return !!rowId && rowId === id;
  if (name && rowName && rowName === name) return true;
  return false;
}
function recompute(view) {
  const hoursPurchase = round((view.hours || []).reduce((sum, row) => sum + Number(row.purchaseTotal || 0), 0));
  const hoursSale = round((view.hours || []).reduce((sum, row) => sum + Number(row.saleTotal || 0), 0));
  const materialPurchase = round((view.materials || []).reduce((sum, row) => sum + Number(row.purchaseTotal || 0), 0));
  const materialSale = round((view.materials || []).reduce((sum, row) => sum + Number(row.saleTotal || 0), 0));
  const additions = round((view.additions || []).reduce((sum, row) => sum + (row.kind === 'odbitek' ? -Number(row.amount) : Number(row.amount || 0)), 0));
  const fixed = round((view.fixedPayments || []).reduce((sum, row) => sum + Number(row.amount || 0), 0));
  const purchaseTotal = round(hoursPurchase + materialPurchase);
  const saleTotal = round(hoursSale + materialSale);
  return {hoursPurchase, hoursSale, materialPurchase, materialSale, additions, fixedPayments: fixed, purchaseTotal, saleTotal, margin: round(saleTotal - purchaseTotal)};
}
function dimension(row, groupBy) {
  if (groupBy === 'person') return row.person || 'Brez osebe';
  if (groupBy === 'project') return row.project || 'Brez projekta';
  if (groupBy === 'site') return row.site || 'Brez objekta';
  return row.date || 'Brez datuma';
}
function groupsOf(view, groupBy) {
  if (groupBy === 'none') return [];
  const map = new Map();
  const touch = key => {
    const name = key || 'Brez';
    if (!map.has(name)) map.set(name, {key: name, hours: 0, sale: 0, additions: 0, fixed: 0, total: 0});
    return map.get(name);
  };
  for (const row of view.hours || []) {
    const group = touch(dimension(row, groupBy));
    if(/^(h|ur|ura|ure)$/i.test(row.uom||'h'))group.hours = round(group.hours + Number(row.hours || 0));
    group.sale = round(group.sale + Number(row.saleTotal || 0));
  }
  for (const row of view.materials || []) {
    const group = touch(dimension(row, groupBy));
    group.sale = round(group.sale + Number(row.saleTotal || 0));
  }
  for (const row of view.additions || []) {
    const group = touch(groupBy === 'person' ? (row.person || 'Brez osebe') : 'Ostalo');
    group.additions = round(group.additions + (row.kind === 'odbitek' ? -Number(row.amount) : Number(row.amount || 0)));
  }
  for (const row of view.fixedPayments || []) {
    const group = touch(groupBy === 'person' ? (row.person || 'Brez osebe') : 'Ostalo');
    group.fixed = round(group.fixed + Number(row.amount || 0));
  }
  for (const group of map.values()) group.total = round(group.sale + group.additions + group.fixed);
  return [...map.values()];
}
function sections(input){
  if(input==null)return null;
  const keys=['summary','people','work','material','adjustments','notes'];
  const selected=String(input).split(',');
  if(!selected.length||selected.some(k=>!keys.includes(k)))fail('Izberi veljavne dele izpisa.');
  return new Set(selected);
}
function project(record, options) {
  const source = options && typeof options === 'object' ? options : {};
  const profile = normalizeProfile(source.profile);
  const groupBy = normalizeGroup(source.groupBy || 'none');
  const view = clone(record);
  view.hours = Array.isArray(view.hours) ? view.hours : [];
  view.materials = Array.isArray(view.materials) ? view.materials : [];
  view.additions = Array.isArray(view.additions) ? view.additions : [];
  view.fixedPayments = Array.isArray(view.fixedPayments) ? view.fixedPayments : [];
  const external = externalFlags(source.external);
  const parts=sections(source.parts);
  const visibility = {
    cost: profile === 'ceo' || profile === 'accounting',
    spread: profile === 'ceo' || profile === 'accounting',
    notes: profile === 'ceo' || (profile === 'external' && external.showNotes),
    additions: profile !== 'external',
    fixed: profile !== 'external',
    prices: profile !== 'external' || external.showPrices,
    hours: profile !== 'external' || external.showHours,
    materials: profile !== 'external' || external.showMaterials,
    peopleNames: profile !== 'external' || external.showPeopleNames
  };
  if(parts){
    // For external recipients hidden lines must not enter summaries or groups either.
    if(profile==='external'){
      visibility.hours=visibility.hours&&parts.has('work');
      visibility.materials=visibility.materials&&parts.has('material');
    }
    visibility.summary=parts.has('summary');
    visibility.people=parts.has('people')&&visibility.peopleNames;
    visibility.notes=visibility.notes&&parts.has('notes');
    visibility.workTable=parts.has('work')&&visibility.hours;
    visibility.materialTable=parts.has('material')&&visibility.materials;
    visibility.adjustmentTable=parts.has('adjustments')&&visibility.additions;
  }
  if(groupBy==='person'&&!visibility.peopleNames)fail('Za razvrščanje po osebi omogoči prikaz imen.');
  if (profile === 'individual') {
    const target = source.person || {};
    if (!String(target.email || target.name || target.id || '').trim()) fail('Izberi osebo.');
    const keep = row => matches(row, target);
    view.hours = view.hours.filter(keep);
    view.materials = view.materials.filter(keep);
    view.additions = view.additions.filter(keep);
    view.fixedPayments = view.fixedPayments.filter(keep);
    view.people = [];
  }
  if (!visibility.hours) view.hours = [];
  if (!visibility.materials) view.materials = [];
  if (!visibility.additions) view.additions = [];
  if (!visibility.fixed) view.fixedPayments = [];
  if (!visibility.notes) view.notes = '';
  if (!visibility.peopleNames) {
    const hide = row => { row.person = ''; row.personEmail = ''; delete row.email; delete row.ownerName; };
    [...view.hours, ...view.materials, ...view.additions, ...view.fixedPayments].forEach(hide);
    view.people = [];
  }
  if (!visibility.prices) {
    for (const row of [...view.hours, ...view.materials]) {
      delete row.saleUnit; delete row.saleTotal; delete row.salePrice; delete row.prodajnaCena;
    }
  }
  if (!visibility.cost) {
    for (const row of [...view.hours, ...view.materials]) {
      delete row.purchaseUnit; delete row.purchaseTotal; delete row.purchasePrice; delete row.nabavnaCena;
    }
  }
  if(profile==='external'||profile==='individual'){
    // Only public fields of the requested rows may cross this boundary.
    const filter=outputText(record,{...source,profile},visibility);
    const fields=['date','project','site','hours','qty','uom'];
    if(source.external?.showDescriptions!==false)fields.push('description');
    if(visibility.peopleNames)fields.push('person');
    if(profile==='individual')fields.push('personEmail');
    if(visibility.prices)fields.push('saleUnit','saleTotal','amount','kind');
    const allowed=new Set(fields);
    for(const part of ['hours','materials','additions','fixedPayments']){
      view[part]=view[part].map(row=>{
        const safe={};
        for(const [key,value] of Object.entries(row)){
          if(!allowed.has(key))continue;
          if(['hours','qty','saleUnit','saleTotal','amount'].includes(key)){
            safe[key]=Number.isFinite(value)?value:null;
          }else if(key==='personEmail'&&profile==='individual'){
            safe[key]=typeof value==='string'?value:'';
          }else if(key==='person'){
            safe[key]=filter(value,'',true);
          }else{
            safe[key]=filter(value,key==='description'?(part==='hours'?'Delo':'Material'):'');
          }
        }
        return safe;
      });
    }
    const publicKeys=new Set(['mode','number','periodFrom','periodTo','hours','materials','additions','fixedPayments','notes']);
    for(const key of Object.keys(view))if(!publicKeys.has(key))delete view[key];
    view.title='Obračun';
    for(const key of ['number','periodFrom','periodTo','mode'])if(view[key]!=null)view[key]=filter(view[key]);
    view.notes=visibility.notes?filter(view.notes,'',false,true):'';
  }
  view.totals = recompute(view);
  if (!visibility.cost) {
    delete view.totals.hoursPurchase;
    delete view.totals.materialPurchase;
    delete view.totals.purchaseTotal;
  }
  if (!visibility.spread) delete view.totals.margin;
  view.groups = groupsOf(view, groupBy);
  if(!visibility.prices){
    view.totals={};
    view.groups=view.groups.map(({key,hours})=>({key,hours}));
  }else if(profile==='external'){
    delete view.totals.additions;delete view.totals.fixedPayments;
    view.groups=view.groups.map(({key,hours,sale,total})=>({key,hours,sale,total}));
  }else view.totals.total=round(view.totals.saleTotal+view.totals.additions+view.totals.fixedPayments);
  if(parts&&!visibility.summary&&![
    visibility.people&&(view.hours.length||view.materials.length||view.additions.length||view.fixedPayments.length),
    visibility.workTable&&view.hours.length,visibility.materialTable&&view.materials.length,
    visibility.adjustmentTable&&(view.additions.length||view.fixedPayments.length),visibility.notes&&String(view.notes||'').trim()
  ].some(Boolean))fail('Izbrani deli izpisa za tega prejemnika so prazni.');
  view.profile = profile;
  view.groupBy = groupBy;
  view.visibility = visibility;
  return view;
}
function response(record,options){
  const view=project(record,options);
  const v=view.visibility;
  if(v.workTable===false)view.hours=[];
  if(v.materialTable===false)view.materials=[];
  if(v.adjustmentTable===false){view.additions=[];view.fixedPayments=[];}
  if(v.summary===false)view.totals={};
  if(v.people===false)delete view.people;
  if(options.parts!=null){delete view.projects;delete view.sites;}
  return view;
}
function billableRows(record) {
  return [...(record.hours || []).map(row => ({...row, kind: 'hours'})), ...(record.materials || []).map(row => ({...row, kind: 'material'}))];
}
function invoiceFrom(record, itemIds) {
  const rows = billableRows(record);
  const requested = Array.isArray(itemIds) ? itemIds.map(id => String(id)) : null;
  let chosen = [];
  if (requested) {
    if(new Set(requested).size!==requested.length)fail('Ista postavka je izbrana večkrat.');
    if (!requested.length) fail('Izberi vsaj eno zaračunljivo postavko.');
    chosen = requested.map(id => {
      const row = rows.find(item => item.id === id);
      if(rows.filter(item=>item.id===id).length>1)fail('Oznaka postavke ni enolična.');
      if (!row) fail('Izbrana postavka ne obstaja.');
      if (row.billable !== true) fail('Izbrana postavka ni zaračunljiva.');
      return row;
    });
  } else {
    chosen = rows.filter(row => row.billable === true && row.selected === true);
    if (!chosen.length) fail('Izberi vsaj eno zaračunljivo postavko.');
  }
  for(const row of chosen){
    const quantity=row.kind==='hours'?row.hours:row.qty;
    if(!String(row.description||'').trim()||!Number.isFinite(quantity)||quantity<=0||!Number.isFinite(row.saleUnit)||row.saleUnit<0)
      fail('Dopolni opis, količino in prodajno ceno izbrane postavke.');
  }
  const items = chosen.map(row => ({
    id: row.id,
    desc: String(row.description || ''),
    qty: row.kind === 'hours' ? Number(row.hours) : Number(row.qty),
    uom: row.uom || (row.kind === 'hours' ? 'h' : 'kos'),
    price: Number(row.saleUnit),
    vat: null,
    billable: true
  }));
  const net = round(items.reduce((sum, item) => sum + round(item.qty * item.price), 0));
  return {type:'invoice',status:'Osnutek',items,totals:{net,vat:null,gross:null},vatConfirmed:false,notes:''};
}
module.exports = {project, response, invoiceFrom, normalizeProfile, normalizeGroup, recompute, sections};
