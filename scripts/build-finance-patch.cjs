const fs=require('fs'),path=require('path'),crypto=require('crypto'),Zip=require('adm-zip'),{spawnSync}=require('child_process');
const root=path.resolve(__dirname,'..'),baseline=path.join(root,'HOUSETECH-OPS-V5-main (3).zip'),original=new Zip(baseline),prefix='HOUSETECH-OPS-V5-main/',patch=new Zip(),records=[];
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const files=[];
function walk(relative){
 const full=path.join(root,relative);if(!fs.existsSync(full))return;
 for(const entry of fs.readdirSync(full,{withFileTypes:true})){
  if(entry.isSymbolicLink()||['data','uploads','logs','backups','node_modules','.git'].includes(entry.name))continue;
  const file=relative+'/'+entry.name;if(entry.isDirectory())walk(file);else files.push(file);
 }
}
for(const dir of ['server','web','db'])walk(dir);
files.push('package.json','package-lock.json','render.yaml','README.md','scripts/seed-demo.cjs');
for(const file of files.sort()){
 if(!fs.existsSync(path.join(root,file)))continue;
 const bytes=fs.readFileSync(path.join(root,file)),old=original.getEntry(prefix+file);
 if(old&&old.getData().equals(bytes))continue;
 if(/\.(js|cjs)$/.test(file)){const checked=spawnSync(process.execPath,['--check',path.join(root,file)],{encoding:'utf8',windowsHide:true});if(checked.status!==0)throw new Error(file+': '+checked.stderr);}
 patch.addFile(file,bytes);records.push({path:file,status:old?'updated':'new',sha256:hash(bytes)});
}
const before=JSON.parse(original.getEntry(prefix+'package.json').getData()),after=JSON.parse(fs.readFileSync(path.join(root,'package.json'))),dependenciesUnchanged=['dependencies','devDependencies','overrides','engines'].every(key=>JSON.stringify(before[key])===JSON.stringify(after[key]));
const instructions=`HOUSETECH Finance PRO – posodobitev, 5. 11. 2026

Osnova: HOUSETECH-OPS-V5-main (3).zip

NAMESTITEV
1. Ustavi aplikacijo in naredi varnostno kopijo obstoječe mape aplikacije.
2. Vsebino tega ZIP-a razširi v obstoječo mapo HOUSETECH-OPS-V5-main,
   neposredno tja, kjer sta package.json in mapi server ter web.
3. Ohrani strukturo map in potrdi zamenjavo obstoječih datotek.
4. Ponovno zaženi strežnik z npm start in osveži brskalnik s Ctrl+F5.

ZIP ne vsebuje .env, server/data, uporabniških prilog ali node_modules.
Obstoječo konfiguracijo in podatke ohrani. Paket vključuje podporne statične
datoteke server/seeds. Ukaza seed:demo za posodobitev NI treba izvajati.
${dependenciesUnchanged?'Različice odvisnosti so enake osnovnemu ZIP-u; dodatna namestitev odvisnosti za to posodobitev ni potrebna.':'Spremenile so se odvisnosti; pred zagonom izvedi npm install.'}

Po zagonu določi ciljne mape PDF v Uvoz in AI. Izvorne datoteke iz OneDrive
se obdelajo samo začasno; stare prepoznane lokalne kopije uvoženih izvirnikov
se ob zagonu odstranijo, prepoznani podatki in OneDrive reference pa ostanejo.

DATOTEKE V POSODOBITVI
${records.map(r=>r.path+' ('+(r.status==='new'?'nova':'zamenjava')+')').join('\n')}
`;
patch.addFile('PREBERI-POSODOBITEV.txt',Buffer.from(instructions,'utf8'));
patch.addFile('FINANCE-UPDATE-MANIFEST.json',Buffer.from(JSON.stringify({date:'2026-11-05',baseline:path.basename(baseline),baselineSha256:hash(fs.readFileSync(baseline)),dependenciesUnchanged,records},null,2)));
const output=path.join(root,'HOUSETECH-FINANCE-PRO-posodobitev.zip');patch.writeZip(output);
const verified=new Zip(output);
for(const item of records){if(hash(verified.getEntry(item.path).getData())!==item.sha256)throw new Error('Napačna kontrolna vsota '+item.path);}
for(const entry of verified.getEntries())if(entry.entryName.startsWith('/')||entry.entryName.split('/').includes('..')||/(^|\/)(\.env|data|uploads|node_modules)(\/|$)/.test(entry.entryName))throw new Error('Nedovoljena datoteka '+entry.entryName);
// Applying the patch in memory must reproduce every current runtime file.
for(const file of files.filter(f=>/^(server|web|db)\//.test(f))){const target=verified.getEntry(file)||original.getEntry(prefix+file);if(!target||!target.getData().equals(fs.readFileSync(path.join(root,file))))throw new Error('Nepopolna posodobitev '+file);}
console.log(JSON.stringify({output,updatedFiles:records.length,bytes:fs.statSync(output).size,dependenciesUnchanged,verified:true}));
