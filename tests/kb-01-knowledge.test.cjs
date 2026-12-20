const {test}=require('node:test'),assert=require('node:assert/strict');
const kb=require('../server/knowledge-housetech');

test('KB-01 schema keeps the original profile and covers the technical domains',()=>{
  const data=kb.knowledge;
  assert.equal(data.profile,'housetech');
  assert.equal(data.locale,'sl-SI');
  assert.ok(data.aliases.some(row=>row.unit==='m'&&row.terms.includes('tekoči meter')));
  assert.ok(data.rules.some(row=>row.id==='unknown'));
  for(const domain of ['elektroinštalacije','KNX','DALI','žaluzije','Ajax','LED razsvetljava','EV polnilnice','omrežja']) assert.ok(data.domains.includes(domain), domain);
  for(const unit of ['kos','m','m2','ura','kpl','tocka']) assert.equal(data.units[unit].canonical, unit);
  for(const phase of data.phases) assert.equal(phase.autoSupply, false);
  assert.throws(()=>{'use strict'; data.units.kos.canonical='x';});
  assert.equal(kb.normalizeUnit('Kom'),'kos');
  assert.equal(kb.normalizeUnit('tekoči meter'),'m');
  assert.equal(kb.normalizeUnit('m²'),'m2');
  assert.equal(kb.normalizeUnit('točka'),'tocka');
  assert.equal(kb.normalizeUnit('neznano'), null);
  assert.ok(kb.expandSynonyms('BulletCam').includes('kamera'));
  assert.ok(kb.expandSynonyms('predračun').includes('ponudba'));
  assert.deepEqual(kb.expandSynonyms(''), []);
});

test('KB-01 distinguishes similar incompatible models',()=>{
  const pairs=[
    ['Ajax Fibra','Ajax Hub 2'],
    ['Ajax BulletCam 5 MP 2.8 mm','Ajax DomeCam 8 MP 4 mm'],
    ['LED trak 12V IP20','LED trak 24V IP65'],
    ['KNX aktuator','DALI driver'],
    ['EV polnilnica 1-fazna 7.4 kW','EV polnilnica 3-fazna 11 kW'],
    ['PoE kamera','Stikalo brez PoE'],
    ['FID tip A','FID tip B'],
    ['Motor žaluzije 230 V AC','Motor žaluzije SMI'],
    ['UTP Cat5e','SFTP Cat6A'],
    ['Ajax NVR 8','Ajax NVR 16'],
    ['Ajax Baseline senzor','Ajax Superior senzor']
  ];
  for(const [left,right] of pairs){
    const result=kb.checkCompatibility(left, right);
    assert.equal(result.ok, true, left);
    assert.equal(result.compatible, false, left+' / '+right+' '+result.reason);
    assert.ok(result.reason);
  }
  assert.equal(kb.checkCompatibility('Ajax Hub 2','Ajax MotionProtect Jeweller').compatible, true);
  assert.equal(kb.checkCompatibility('KNX aktuator','KNX-DALI gateway').compatible, true);
  const unknown=kb.checkCompatibility('neznan model', null);
  assert.equal(unknown.ok, false);
  assert.equal(unknown.compatible, null);
  assert.equal(kb.checkCompatibility(42, ['x']).ok, false);
});

test('KB-01 keeps installation and mounting from adding equipment',()=>{
  const camera=kb.getDependencyWarnings('priprava inštalacije za kamere');
  assert.equal(camera.phase,'installation');
  assert.equal(camera.autoAdd, false);
  assert.deepEqual(camera.additions, []);
  assert.match(camera.warnings.map(row=>row.warning).join(' '), /ne doda kamer ali NVR/);
  const blind=kb.getDependencyWarnings('montaža žaluzij');
  assert.equal(blind.phase,'mounting');
  assert.match(blind.warnings.map(row=>row.warning).join(' '), /ne doda motorjev/);
  assert.deepEqual(blind.additions, []);
  const ev=kb.getDependencyWarnings('priprava za EV');
  assert.equal(ev.phase,'installation');
  assert.notEqual(ev.phase, kb.classifyPhase('dobava EV polnilnice'));
  assert.match(ev.warnings.map(row=>row.warning).join(' '), /ločena od dobave/);
  const gateway=kb.getDependencyWarnings({text:'', models:['KNX aktuator','DALI driver']});
  assert.match(gateway.warnings.map(row=>row.warning).join(' '), /ne doda samodejno/);
  assert.deepEqual(gateway.additions, []);
  const linked=kb.getDependencyWarnings({models:['KNX aktuator','DALI driver','KNX-DALI gateway']});
  assert.equal(linked.warnings.some(row=>row.id==='knx-dali-gateway'), false);
  const led=kb.getDependencyWarnings({models:['LED trak 12V IP20']});
  assert.match(led.warnings.map(row=>row.warning).join(' '), /metrih/);
  const ledKnown=kb.getDependencyWarnings({models:['LED trak 12V IP20'], lengthM:4});
  assert.equal(ledKnown.warnings.some(row=>row.id==='led-length-meters'), false);
  const poe=kb.getDependencyWarnings({models:['PoE kamera','Stikalo brez PoE']});
  assert.match(poe.warnings.map(row=>row.warning).join(' '), /ne doda samodejno/);
  const empty=kb.getDependencyWarnings(null);
  assert.deepEqual(empty, {phase:null, warnings:[], additions:[], autoAdd:false});
  assert.equal(kb.classifyPhase(''), null);
  assert.equal(kb.normalizeUnit(undefined), null);
});

test('KB-01 no rating is silently substituted by a wider alias or a partial name',()=>{
  for (const [left,right] of [
    ['LED trak 24 V IP67','LED trak 24V IP65'], ['EV 3,7 kW','EV 7.4 kW'], ['UTP Cat6','FTP Cat6']
  ]) {
    assert.equal(kb.checkCompatibility(left,right).compatible,false);
    assert.equal(kb.checkCompatibility(right,left).compatible,false);
  }
  for(const name of ['Ajax NVR 80','Ajax BulletCam','LED trak 24V','Cat6','EV 1-fazna']) {
    assert.equal(kb.checkCompatibility(name,name).compatible,null,name);
  }
  assert.equal(kb.checkCompatibility('Ajax Hub 2','LED trak 24 V IP65').compatible,null);
  assert.equal(kb.checkCompatibility('led trak 24V IP67','LED trak 24 V IP67').compatible,true);
});

test('KB-01 field notes distinguish quantities, services and equipment without inserting items',()=>{
  for (const text of ['20x žaluzije priprava inštalacije','Priprava za kamero','Predpriprava za polnilnico']) {
    const result=kb.getDependencyWarnings(text);
    assert.equal(result.phase,'installation');
    assert.equal(result.warnings.length,1,text);
    assert.deepEqual(result.additions,[]);
  }
  assert.equal(kb.classifyPhase('Montažni material'),null);
  assert.equal(kb.classifyPhase('Montaža in dobava opreme'),'mounting');
  assert.equal(kb.getDependencyWarnings('Priprava cevi').warnings.length,0);
  for (const lengthM of [null,0,-1,'',Infinity]) assert.equal(kb.getDependencyWarnings({text:'LED-trak',lengthM}).warnings.length,1);
  assert.equal(kb.getDependencyWarnings({text:'LED trak',lengthM:5.5}).warnings.length,0);
  assert.equal(kb.normalizeUnit('metrov'),'m');
});
