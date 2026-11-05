// Run with the application stopped: npm run seed:demo
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {journalFields}=require('../server/journal-core');

function seedDemo(root, storage, date = '2026-11-04') {
  const owner = 'jon.rutar@gmail.com';
  const stamp = Date.now();
  const changes = new Map();
  function read(name, fallback) {
    const file = path.join(root, name);
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) : fallback;
  }
  function merge(name, rows) {
    const current = changes.get(name) || read(name, []);
    if (!Array.isArray(current)) throw new Error('Neveljavna zbirka: ' + name);
    const ids = new Set(current.map(row => row.id));
    const added = rows.filter(row => !ids.has(row.id));
    if (added.length) changes.set(name, [...current, ...added]);
  }
  const users = read('users.json', {});
  if (!users || Array.isArray(users) || typeof users !== 'object') throw new Error('Neveljavna zbirka uporabnikov.');
  const beforeUsers = JSON.stringify(users);
  users[owner] = { ...users[owner], name: users[owner]?.name || 'Jon Rutar', roles: [...new Set([...(users[owner]?.roles || []), 'CEO', 'Owner'])] };
  const workers = [
    ['vodja@example.invalid', 'TEST – Marko Vodja', ['vodja']],
    ['monter@example.invalid', 'TEST – Luka Monter', ['zaposlen']],
    ['student@example.invalid', 'TEST – Ana Študent', ['študent']]
  ];
  for (const [email, name, roles] of workers) users[email] ||= { name, roles, disabled: true, demo: true };
  if (beforeUsers !== JSON.stringify(users)) changes.set('users.json', users);
  const names = ['Stanovanjska hiša', 'Poslovni prostor', 'Servis razsvetljave'];
  merge('projects.json', names.map((name, i) => ({ id: `demo-project-${i + 1}`, name: `TEST – ${name}`, address: 'Testni objekt, Ljubljana', status: i === 2 ? 'done' : 'active', done: i === 2, paused: false, locked: false, objects: [{ id: `demo-object-${i + 1}`, name: 'TEST – Glavni objekt' }], demo: true })));
  merge('materials.json', [
    { id: 'demo-material-cable', name: 'TEST – Kabel NYM-J 3 × 2,5', uom: 'm', stock: 250, minStock: 50, price: 1.8, demo: true },
    { id: 'demo-material-socket', name: 'TEST – Vtičnica', uom: 'kos', stock: 40, minStock: 10, price: 6.5, demo: true },
    { id: 'demo-material-light', name: 'TEST – LED svetilka', uom: 'kos', stock: 12, minStock: 5, price: 28, demo: true }
  ]);
  const activities = ['TEST – Polaganje kablov in priprava inštalacij', 'TEST – Montaža vtičnic in stikal', 'TEST – Pregled in preizkus razsvetljave'];
  const basicJobs=activities.map((activity,i)=>{
    const day=new Date(Date.parse(date+'T12:00:00Z')-(21-i)*86400000).toISOString().slice(0,10);
    const projectId=`demo-project-${i+1}`;
    return {id:`demo-job-${i+1}`,projectId,...journalFields({projectId,objectEntries:[{objectId:`demo-object-${i+1}`,objectName:'TEST – Glavni objekt',activity,materials:[]}]},[],{allowHistoricalProject:true}),hours:[8,6,3][i],timeFrom:'07:00',timeTo:['15:00','13:00','10:00'][i],photos:[],email:owner,employee:'Jon Rutar',dateISO:day,ts:Date.parse(day+'T12:00:00+01:00'),createdAt:stamp,demo:true};
  });
  merge('jobs.json',basicJobs);
  merge('todos.json', ['Preveri načrt elektroinštalacij', 'Naroči material', 'Pripravi predajo objekta'].map((text, i) => ({ id: `demo-todo-${i + 1}`, projectId: `demo-project-${i + 1}`, objectId: `demo-object-${i + 1}`, text: 'TEST – ' + text, done: i === 2, by: owner, due: date, priority: ['Visoka', 'Srednja', 'Nizka'][i], ts: stamp, demo: true })));
  merge('finance_customers.json', names.map((name, i) => ({ id: `demo-customer-${i + 1}`, name: `TEST – Stranka ${i + 1} (${name})`, address: 'Testni naslov', post: '1000 Ljubljana', country: 'SI', vatId: '', vatStatus: 'unverified', vatPayer: false, projectIds: [`demo-project-${i + 1}`], email: `stranka${i + 1}@example.invalid`, demo: true })));

  const objects = ['Hiša A', 'Hiša B', 'Hiša C', 'Skupna garaža', 'Zunanja ureditev'].map((name, i) => ({id:`demo-naselje-object-${i+1}`, name:'TEST – '+name}));
  merge('projects.json', [{id:'demo-project-naselje', name:'TEST – Naselje', address:'Testno naselje, Ljubljana', status:'active', done:false, paused:false, locked:false, objects, demo:true}]);
  const dates = ['2026-10-19', '2026-10-20', '2026-10-22', '2026-10-26', '2026-10-28', '2026-10-30', '2026-11-02', '2026-11-03', '2026-11-04'];
  const work = ['Priprava tras in označevanje inštalacij', 'Polaganje cevi in kablov', 'Montaža doz in razdelilnika', 'Vezava vtičnic in stikal', 'Test zaščitnih stikal in meritve'];
  const naseljeJobs=dates.map((day,i)=>{
    const objectEntries=[0,1].map(offset=>{
    const object = objects[(i+offset)%objects.length];
    const activity = 'TEST – '+work[(i+offset)%work.length];
      return {objectId:object.id,objectName:object.name,activity,materials:[]};
    });
    return {id:`demo-naselje-job-${i+1}-0`,projectId:'demo-project-naselje',...journalFields({projectId:'demo-project-naselje',objectEntries},[{id:'demo-project-naselje',objects}]),hours:8,timeFrom:'07:00',timeTo:'15:00',photos:[],email:owner,employee:'Jon Rutar',dateISO:day,ts:Date.parse(day+'T12:00:00+01:00'),createdAt:stamp,demo:true};
  });
  // Correct only the original untouched demo fixtures, never user-created journals.
  let demoJobs=changes.get('jobs.json')||read('jobs.json',[]);
  const protectedJobs=new Set(['finance_docs.json','finance_work_settlements.json'].flatMap(name=>read(name,[]).flatMap(doc=>doc.sourceJobIds||[])));
  for(let i=0;i<basicJobs.length;i++){
    const expected=basicJobs[i],old=demoJobs.find(j=>j.id===expected.id);
    if(old&&old.demo===true&&old.email===owner&&old.projectId===expected.projectId&&old.dateISO===date&&old.activity===activities[i]&&old.hours===expected.hours&&!old.objectEntries&&(old.materials||[]).length===0&&(old.photos||[]).length===0&&!protectedJobs.has(old.id)&&!old.financeDocId){
      demoJobs=demoJobs.map(j=>j.id===old.id?{...expected,createdAt:old.createdAt,demoJournalVersion:2}:j);
      changes.set('jobs.json',demoJobs);
    }
  }
  for(const desired of naseljeJobs){
    const secondId=desired.id.replace(/-0$/,'-1');
    const pair=[demoJobs.find(j=>j.id===desired.id),demoJobs.find(j=>j.id===secondId)];
    const pristine=pair.every((j,offset)=>j&&j.demo===true&&j.email===owner&&j.projectId===desired.projectId&&j.dateISO===desired.dateISO&&j.hours===(offset?3:5)&&j.timeFrom===(offset?'12:00':'07:00')&&j.timeTo===(offset?'15:00':'12:00')&&j.activity===desired.objectEntries[offset].activity&&(j.materials||[]).length===0&&(j.photos||[]).length===0&&j.objectEntries?.length===1&&j.objectEntries[0].objectId===desired.objectEntries[offset].objectId&&!protectedJobs.has(j.id)&&!j.financeDocId);
    if(!pristine)continue;
    const replacement={...desired,createdAt:pair[0].createdAt,mergedJobIds:pair.map(j=>j.id),sourceJournalIntervals:pair.map(j=>({id:j.id,objectId:j.objectId,timeFrom:j.timeFrom,timeTo:j.timeTo,hours:j.hours})),demoJournalVersion:2};
    demoJobs=demoJobs.filter(j=>j.id!==secondId).map(j=>j.id===desired.id?replacement:j);
    changes.set('jobs.json',demoJobs);
  }
  merge('jobs.json',naseljeJobs);
  const colleagueDays=['2026-11-02','2026-11-03','2026-11-04'];
  merge('jobs.json',workers.flatMap(([email,name],workerIndex)=>colleagueDays.map((day,dayIndex)=>{
    const objectEntries=[0,1].map(offset=>{
      const object=objects[(workerIndex+dayIndex+offset)%objects.length];
      const activity='TEST – '+[
        ['Kontrola izvedbe in usklajevanje ekipe','Pregled načrta ter priprava naslednje faze'],
        ['Polaganje kablov in montaža doz','Montaža vtičnic ter priklop razsvetljave'],
        ['Priprava materiala in pomoč pri montaži','Označevanje kablov pod nadzorom monterja']
      ][workerIndex][offset];
      return {objectId:object.id,objectName:object.name,activity,materials:[]};
    });
    return {id:`demo-colleague-${workerIndex+1}-${day}`,projectId:'demo-project-naselje',...journalFields({projectId:'demo-project-naselje',objectEntries},[{id:'demo-project-naselje',objects}]),email,employee:name,dateISO:day,ts:Date.parse(day+'T12:00:00+01:00'),hours:[6,8,4][workerIndex],timeFrom:workerIndex===2?'08:00':'07:00',timeTo:['13:00','15:00','12:00'][workerIndex],photos:[],createdAt:stamp,demo:true};
  })));
  merge('todos.json', objects.map((object, i) => ({id:`demo-naselje-todo-${i+1}`, projectId:'demo-project-naselje', objectId:object.id, text:'TEST – '+['Preveri načrt inštalacij', 'Test vtičnic in zaščitnih stikal', 'Meritve izolacijske upornosti', 'Test zasilne razsvetljave', 'Preizkus zunanje razsvetljave'][i], done:i===0, doneAt:i===0?stamp:null, by:owner, due:date, priority:i===1?'Visoka':'Srednja', ts:stamp, demo:true})));

  // Parse and validate every collection before writing; preserve originals for recovery.
  const backup = path.join(root, 'backups', 'before-demo-' + stamp + '-' + crypto.randomBytes(3).toString('hex'));
  for (const [name, data] of changes) {
    const file = path.join(root, name);
    if (fs.existsSync(file)) {
      fs.mkdirSync(backup, { recursive: true });
      fs.copyFileSync(file, path.join(backup, name));
    }
    storage.record(file, data);
    fs.mkdirSync(root, { recursive: true });
    const temp = file + '.demo.tmp';
    fs.writeFileSync(temp, JSON.stringify(data, null, 2));
    fs.renameSync(temp, file);
  }
  return { owner, roles: users[owner].roles, changedCollections: [...changes.keys()] };
}

async function main() {
  require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
  require('dotenv').config({ path: path.resolve(__dirname, '../server/.env') });
  const storage = require('../server/v5-storage');
  const root = path.resolve(process.env.DATA_DIR || path.join(__dirname, '../server/data'));
  try {
    await storage.connect(root);
    const result = seedDemo(root, storage);
    await storage.finishStartup();
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await storage.close();
  }
}
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { seedDemo };
