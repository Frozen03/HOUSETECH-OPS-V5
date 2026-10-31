const fs=require('fs'),path=require('path'),crypto=require('crypto'),Zip=require('adm-zip');
const root=path.resolve(__dirname,'..'),zip=new Zip(),files=[];
function walk(relative){for(const entry of fs.readdirSync(path.join(root,relative),{withFileTypes:true})){if(relative==='tests'&&entry.isDirectory())continue;if(entry.isSymbolicLink()||['data','node_modules','.git','backups'].includes(entry.name))continue;const rel=(relative+'/'+entry.name).replace(/^\//,'');if(entry.isDirectory())walk(rel);else files.push(rel);}}
for(const folder of ['server','web','db','tests','scripts'])walk(folder);
for(const file of ['.gitignore','NAMESTITEV-V5.md','package.json','package-lock.json','render.yaml','.env.example','README.md','HOUSETECH_OPS_V5.md','NAVODILA-FINANCE-OBRACUNI.md','tailwind.config.cjs'])if(fs.existsSync(path.join(root,file)))files.push(file);
const records=[];
for(const file of files.sort()){if(/\.(zip|png\.tmp)$/.test(file)||file.startsWith('tests/v5-')&&file.includes('-test-'))continue;
 const data=fs.readFileSync(path.join(root,file));zip.addFile(file,data);records.push({path:file,size:data.length,sha256:crypto.createHash('sha256').update(data).digest('hex')});}
const manifest={version:'5.0.0',createdAt:new Date().toISOString(),excluded:['.env','server/data','podatki','tmp','node_modules','old archives'],records};zip.addFile('V5-MANIFEST.json',Buffer.from(JSON.stringify(manifest,null,2)));
const output=path.join(root,'HOUSETECH_OPS_V5.0.zip');zip.writeZip(output);const verify=new Zip(output);
for(const r of records)if(crypto.createHash('sha256').update(verify.getEntry(r.path).getData()).digest('hex')!==r.sha256)throw new Error('Napaka paketa: '+r.path);
console.log(JSON.stringify({output,files:records.length,bytes:fs.statSync(output).size,privateSourceDocumentsIncluded:false,liveDataIncluded:false}));
