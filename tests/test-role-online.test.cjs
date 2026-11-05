const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),{spawn}=require('child_process'),jwt=require('jsonwebtoken');
test('online API hides role testing and ignores simulated roles in old tokens',async t=>{
 const root=fs.mkdtempSync(path.join(__dirname,'online-role-')),secret='synthetic-online-role-secret-123456789';
 fs.writeFileSync(path.join(root,'users.json'),JSON.stringify({'owner@example.invalid':{roles:['Owner','CEO']}}));
 const child=spawn(process.execPath,['server/start.cjs'],{cwd:path.resolve(__dirname,'..'),env:{...process.env,PORT:'18794',DATA_DIR:root,DATA_BACKEND:'local-json',NODE_ENV:'test',RENDER:'true',JWT_SECRET:secret},stdio:['ignore','pipe','pipe']});
 let errors='';child.stderr.on('data',x=>errors+=x);
 t.after(async()=>{child.kill();await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));assert.ok(path.resolve(root).startsWith(path.resolve(__dirname)+path.sep));fs.rmSync(root,{recursive:true,force:true});});
 await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Startup timeout: '+errors)),15000);child.stdout.on('data',x=>{if(String(x).includes('Server running')){clearTimeout(timer);resolve();}});child.once('exit',code=>{clearTimeout(timer);reject(Error('Server exited '+code+' '+errors));});});
 const token=jwt.sign({sub:'owner@example.invalid',scope:'access',testRole:'zaposlen'},secret,{expiresIn:'2m'}),headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
 const response=await fetch('http://localhost:18794/auth/session',{headers});assert.equal(response.status,200);
 const user=await response.json();assert.deepEqual(user.roles,['Owner','CEO']);assert.equal(user.canTestRoles,false);assert.equal(user.testRole,null);assert.equal(user.canPreviewJournalAlerts,false);
 const preview=await fetch('http://localhost:18794/journal-alerts/preview',{headers});assert.equal(preview.status,404);
 const switched=await fetch('http://localhost:18794/auth/test-role',{method:'POST',headers,body:JSON.stringify({role:'vodja'})});assert.equal(switched.status,404);
});
