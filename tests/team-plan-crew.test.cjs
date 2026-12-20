'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {propose, buildApply} = require('../server/team-plan');

const date = '2031-02-10';
const range = {from:date, to:date, mode:'merge'};
const project = {id:'p', name:'Hiša', requiredCrew:2, objects:[{id:'floor'}, {id:'garage'}]};
const worker = (...roles) => ({roles});
const users = {
  owner:worker('Owner'), director:worker('CEO', 'Owner'), spare:worker('CEO'),
  lead:worker('vodja'), tech:worker('zaposlen'), dual:worker('Owner','sp')
};
const team = {id:'crew', members:['owner','lead','director'], projectIds:['p']};
const base = {projects:[project], teams:[team], users};
const rows = opts => propose(range, {...base, ...opts}).days[date] || [];
const people = opts => rows(opts).flatMap(item => item.people);

test('Owner can manage but cannot work on title alone, even in old teams and prior assignments', () => {
  const prior = {[date]:[{projectId:'p', people:['owner']}]};
  const result = propose(range, {...base, existingDays:prior});
  assert.deepEqual(result.days[date].flatMap(item => item.people), ['lead','dual']);
  assert.ok(!result.freeWorkers[date].some(row => row.email === 'owner'));
  const alone = propose(range, {...base, users:{owner:users.owner}, existingDays:prior});
  assert.deepEqual(alone.days,{});
  assert.equal(alone.unassigned[0].missing,2);
  assert.deepEqual(alone.freeWorkers[date],[]);
  assert.deepEqual(prior[date][0].people,['owner']);
});

test('CEO is a last resort across teams and unteamed employees, including a CEO team leader', () => {
  const teams = [{...team,leaderEmail:'director'}, {id:'other', members:['tech'],projectIds:['p']}];
  assert.deepEqual(people({ teams }), ['lead','tech']);
  assert.deepEqual(people({ teams:[], users:{a:users.spare, b:users.tech, c:users.dual} }), ['b','c']);
  assert.deepEqual(people({ users:{...users,dual:{...users.dual,disabled:true}} }), ['lead','tech']);
  const leaves = [{email:'tech',status:'approved',from:date}];
  const existingDays = {[date]:[{projectId:'other',people:['dual']}]};
  const fallback = rows({leaves,existingDays});
  assert.deepEqual(fallback[0].people,['lead','director']);
  assert.match(fallback[0].reason,/CEO/);
  const required = rows({projects:[{...project,requiredCrew:1,requiredRoles:['CEO']}]});
  assert.deepEqual(required.flatMap(row=>row.people),['director']);
  assert.match(required[0].reason,/zahteva CEO/);
  assert.deepEqual(people({projects:[{...project,requiredRoles:['vodja']}]}), ['lead','dual']);
});

test('notes describe open project work on the chosen object, in priority order, without private tasks', () => {
  const task = (text,extra={}) => ({projectId:'p',audience:'workers',objectId:'floor',text,priority:'Visoka',...extra});
  const todos = [
    task('Preveriti tipke',{priority:'Nizka'}),
    task('Označiti kable',{due:'2031-02-14'}),
    task('Povezati   luči',{due:'2031-02-11'}),
    task('povezati luči',{priority:'Srednja'}),
    task('Pripraviti material',{objectId:'',priority:'Srednja'}),
    task('Drug objekt',{objectId:'garage'}),
    task('Že končano',{done:true}), task('Arhiv',{status:'completed'}),
    task('Plačila',{audience:'accountant'}), task('Brez pravic',{audience:null}),
    task('Drug termin',{planId:'previous'}), task('Drug projekt',{projectId:'q'})
  ];
  const entries = rows({todos});
  assert.equal(entries.length,2);
  for (const entry of entries) {
    assert.equal(entry.objectId,'floor');
    assert.equal(entry.note,'• Povezati luči\n• Označiti kable\n• Pripraviti material\n• Preveriti tipke');
  }
  assert.equal(rows({todos:[]})[0].note, 'Delo na projektu Hiša');
  const long = rows({todos:[task('Preveriti vtičnice '.repeat(60))]})[0].note;
  assert.ok(long.length <= 500 && long.endsWith('…'));
  const missing = propose(range, {...base,users:{},todos}).unassigned[0];
  assert.equal(missing.note,entries[0].note);
  assert.equal(missing.objectId,'floor');
});

test('manual changes preserve edited notes and recheck roles, absences, team and other bookings on save', () => {
  const item = {projectId:'p',objectId:'floor',teamId:'crew',people:['lead','director'],note:'Preveriti omarico.'};
  const apply = (changes, context={}, mode='merge') => buildApply({...range,mode,days:{[date]:[{...item,...changes}]}},{...base,...context});
  assert.deepEqual(apply({}).days[date][0],item);
  assert.deepEqual(apply({teamId:null, people:['tech','dual']}).days[date][0].people,['tech','dual']);
  for (const mode of ['merge','replace-range']) {
    assert.throws(()=>apply({people:['owner']},{},mode),{code:'NOT_WORKER'});
    assert.throws(()=>apply({people:['tech']},{},mode),{code:'INVALID_TEAM'});
    assert.throws(()=>apply({teamId:'deleted'},{},mode),{code:'INVALID_TEAM'});
    assert.throws(()=>apply({},{leaves:[{email:'lead',status:'approved',from:date}]},mode),{code:'APPROVED_LEAVE'});
    assert.throws(()=>apply({people:['lead','LEAD']},{},mode),{code:'DUPLICATE_PERSON'});
  }
  assert.throws(()=>apply({},{loadExisting:()=>({[date]:[{people:['director']}]})}),{code:'DUPLICATE_PERSON'});
});
