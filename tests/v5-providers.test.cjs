const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path');
test('Groq uses a single server key for JSON and Slovenian speech, preserves privacy of status and handles limits',async t=>{
 const oldFetch=global.fetch,oldEnv={...process.env};t.after(()=>{global.fetch=oldFetch;process.env=oldEnv;});
 const ai=require('../server/v5-ai');Object.assign(process.env,{GROQ_API_KEY:'synthetic-server-key',AI_PROVIDER:'groq',GROQ_MODEL:'openai/gpt-oss-120b'});delete process.env.GROQ_VISION_MODEL;
 assert.equal(ai.status().provider,'groq');assert.equal(ai.status().speechConfigured,true);assert.equal(ai.status().visionConfigured,false);assert.ok(!JSON.stringify(ai.status()).includes('synthetic-server-key'));
 let url,options;global.fetch=async(u,o)=>{url=u;options=o;return {ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:'{"ok":true}'}}]})};};
 assert.equal((await ai.json('test',{})).ok,true);assert.equal(url,'https://api.groq.com/openai/v1/chat/completions');assert.equal(options.headers.Authorization,'Bearer synthetic-server-key');assert.equal(JSON.parse(options.body).model,'openai/gpt-oss-120b');
 assert.equal((await ai.json('test',{}, {maxTokens:64})).ok,true);assert.equal(JSON.parse(options.body).max_completion_tokens,64);
 await assert.rejects(()=>ai.json('test',{}, {image:'data:image/png;base64,AA'}),/GROQ_VISION_MODEL/);
 const file=path.join(__dirname,'groq-synthetic-audio.tmp');fs.writeFileSync(file,'audio');t.after(()=>fs.rmSync(file,{force:true}));
 global.fetch=async(u,o)=>{url=u;options=o;return {ok:true,json:async()=>({text:'Dvanajst doz.'})};};
 assert.equal(await ai.transcribe({path:file,mimetype:'audio/webm',originalname:'test.webm'}),'Dvanajst doz.');assert.equal(url,'https://api.groq.com/openai/v1/audio/transcriptions');assert.equal(options.body.get('model'),'whisper-large-v3-turbo');assert.equal(options.body.get('language'),'sl');
 global.fetch=async()=>({ok:false,status:429,headers:{get:()=> '60'}});await assert.rejects(()=>ai.json('test',{}),/60 s/);
 global.fetch=async()=>({ok:false,status:401});await assert.rejects(()=>ai.json('test',{}),/API-ključ/);
 global.fetch=async()=>({ok:true,json:async()=>({choices:[{finish_reason:'length',message:{content:'{"items":['}}]})});await assert.rejects(()=>ai.json('test',{}),/nepopoln/);
});
test('own AI sends data only to configured own endpoint and never falls back externally',async t=>{
 const oldFetch=global.fetch,oldEnv={...process.env};t.after(()=>{global.fetch=oldFetch;process.env=oldEnv;});
 const ai=require('../server/v5-ai');delete process.env.LOCAL_AI_URL;await assert.rejects(()=>ai.json('task',{}),/še ni povezan/);
 process.env.LOCAL_AI_URL='https://own-ai.example/v1';process.env.LOCAL_AI_MODEL='local-model';process.env.LOCAL_AI_KEY='test-only';let url,body;
 global.fetch=async(u,opts)=>{url=u;body=JSON.parse(opts.body);return {ok:true,json:async()=>({choices:[{message:{content:'{"items":[],"questions":[]}'}}]})};};
 const result=await ai.json('razčleni',{text:'12 kos montaža doz'});assert.equal(url,'https://own-ai.example/v1/chat/completions');assert.equal(body.model,'local-model');assert.deepEqual(result.items,[]);
 process.env.LOCAL_AI_URL='http://public.example/v1';await assert.rejects(()=>ai.json('task',{}),/HTTPS/);
});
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
