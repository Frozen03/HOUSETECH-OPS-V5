const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { seedDemo } = require('../scripts/seed-demo.cjs');

test('demo seed preserves users and projects, grants owner roles, and is repeatable', t => {
  const root = fs.mkdtempSync(path.join(__dirname, 'ht-demo-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const existing = { name: 'Jon', roles: ['finance'], googleSubject: 'existing-subject', finance2fa: { secret: 'synthetic' } };
  fs.writeFileSync(path.join(root, 'users.json'), JSON.stringify({ 'jon.rutar@gmail.com': existing }));
  fs.writeFileSync(path.join(root, 'projects.json'), JSON.stringify([{ id: 'real-project', name: 'Existing' }]));
  const writes = [];
  const storage = { record: (file, data) => writes.push([file, data]) };
  seedDemo(root, storage);
  const users = JSON.parse(fs.readFileSync(path.join(root, 'users.json')));
  assert.deepEqual(users['jon.rutar@gmail.com'], { ...existing, roles: ['finance', 'CEO', 'Owner'] });
  assert.equal(users['monter@example.invalid'].disabled, true);
  const seededProjects = JSON.parse(fs.readFileSync(path.join(root, 'projects.json')));
  assert.equal(seededProjects.length, 5);
  assert.equal(seededProjects.find(p=>p.id==='demo-project-naselje').objects.length, 5);
  const allJournals=JSON.parse(fs.readFileSync(path.join(root,'jobs.json')));
  const journals = allJournals.filter(j=>j.projectId==='demo-project-naselje'&&j.email==='jon.rutar@gmail.com');
  assert.equal(journals.length, 9);
  assert.ok(journals.every(j=>j.objectEntries.length===2&&j.hours===8));
  assert.equal(journals.reduce((sum,j)=>sum+j.hours,0),72);
  assert.equal(new Set(journals.map(j=>j.dateISO)).size, 9);
  const colleagues=allJournals.filter(j=>j.id.startsWith('demo-colleague-'));
  assert.equal(colleagues.length,9);assert.equal(new Set(colleagues.map(j=>j.email)).size,3);
  assert.ok(colleagues.every(j=>j.objectEntries.length===2&&users[j.email]));
  assert.equal(writes.length, 6);
  assert.deepEqual(seedDemo(root, storage).changedCollections, []);
  const projects = new Set(JSON.parse(fs.readFileSync(path.join(root, 'projects.json'))).map(p => p.id));
  for (const job of JSON.parse(fs.readFileSync(path.join(root, 'jobs.json')))) assert.ok(projects.has(job.projectId));
  assert.equal(fs.readdirSync(path.join(root, 'backups')).length, 1);
});

test('invalid existing data stops the seed before any write', t => {
  const root = fs.mkdtempSync(path.join(__dirname, 'ht-demo-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'projects.json'), '{broken');
  assert.throws(() => seedDemo(root, { record() { assert.fail('Unexpected write'); } }));
  assert.equal(fs.existsSync(path.join(root, 'users.json')), false);
});
