const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path');
test('OneDrive archives with server credentials, deduplicates exact files and preserves local copy on failure',async t=>{
 const dir=fs.mkdtempSync(path.join(__dirname,'v5-drive-test-'));fs.mkdirSync(path.join(dir,'uploads'));const file=path.join(dir,'uploads','test.pdf');fs.writeFileSync(file,'synthetic pdf');
 const oldFetch=global.fetch,oldEnv={...process.env};t.after(()=>{global.fetch=oldFetch;process.env=oldEnv;fs.rmSync(dir,{recursive:true,force:true});});
 Object.assign(process.env,{ONEDRIVE_CLIENT_ID:'synthetic-client',ONEDRIVE_CLIENT_SECRET:'synthetic-secret',ONEDRIVE_DRIVE_ID:'synthetic-drive',ONEDRIVE_TENANT_ID:'synthetic-tenant',ONEDRIVE_REFRESH_TOKEN:''});
 let puts=0;global.fetch=async(url,opts)=>{if(String(url).includes('login.microsoftonline'))return {ok:true,json:async()=>({access_token:'fake',expires_in:3600})};if(!opts.method)return {ok:true,status:200,json:async()=>({id:'folder',folder:{}})};puts++;return {ok:true,json:async()=>({id:'remote-item',eTag:'version1'})};};
 const {create}=require('../server/v5-onedrive');const drive=create({dataDir:dir,readJSON:()=>({}),writeJSON:(file,data)=>fs.writeFileSync(file,JSON.stringify(data))});
 await drive.archive({path:file,filename:'test.pdf',size:13,mimetype:'application/pdf'});await drive.archive({path:file,filename:'test.pdf',size:13,mimetype:'application/pdf'});
 assert.equal(puts,1);assert.equal(drive.status().archivedFiles,1);assert.equal(fs.readFileSync(file,'utf8'),'synthetic pdf');
 fs.writeFileSync(file,'changed');global.fetch=async()=>({ok:false,status:503});await assert.rejects(()=>drive.archive({path:file}),/OneDrive zapis/);assert.equal(fs.readFileSync(file,'utf8'),'changed');
});
