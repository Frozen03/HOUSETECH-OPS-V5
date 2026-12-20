'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),net=require('node:net');
const {spawn}=require('node:child_process'),jwt=require('jsonwebtoken');
const company=require('../server/legal/company');
const owner='owner@example.invalid';
function tmp(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'leg10-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}

async function boot(t,c,secret,seed={}){
  const dir=tmp(t);
  company.checkDirectory(dir,c);
  for(const [name,value] of Object.entries(seed))fs.writeFileSync(path.join(dir,name),JSON.stringify(value));
  const worker='worker@example.invalid';
  fs.writeFileSync(path.join(dir,'users.json'),JSON.stringify({[owner]:{roles:['Owner']},[worker]:{roles:['zaposlen']}}));
  const port=await new Promise((ok,fail)=>{
    const srv=net.createServer();
    srv.on('error',fail).listen(0,'127.0.0.1',()=>{const p=srv.address().port;srv.close(()=>ok(p));});
  });
  const proc=spawn(process.execPath,['server/start.cjs'],{cwd:path.resolve(__dirname,'..'),env:{
    PATH:process.env.PATH,PORT:String(port),DATA_BACKEND:'local-json',DATA_DIR:dir,NODE_ENV:'test',
    HT_COMPANY_ID:c.companyId,HT_TAX_JURISDICTION:c.taxJurisdiction,HT_DEFAULT_LANGUAGE:c.language,
    JWT_SECRET:secret,FINANCE_REQUIRE_2FA:'false',HT_SANDBOX:'',V5_IMPORT_REFERENCE_CATALOG:'false'
  },stdio:['ignore','pipe','pipe']});
  t.after(async()=>{if(proc.exitCode===null&&proc.signalCode===null)await new Promise(done=>{proc.once('exit',done);proc.kill();});});
  await new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>reject(new Error('Server startup timeout')),20000);
    proc.stderr.on('data',chunk=>{if(process.env.TEST_DEBUG)process.stderr.write(chunk);});
    proc.stdout.on('data',chunk=>{if(String(chunk).includes('Server running')){clearTimeout(timeout);resolve();}});
    proc.once('exit',code=>{clearTimeout(timeout);reject(new Error('Server exited '+code));});
  });
  const issue=user=>jwt.sign({sub:user,scope:'access',ver:0},secret,{expiresIn:'2m',audience:'company:'+c.companyId,algorithm:'HS256'});
  const token=issue(owner);
  async function call(url,body,access=token){
    const res=await fetch('http://127.0.0.1:'+port+url,{method:!body?'GET':url==='/finance/docs'?'PUT':'POST',
      headers:{authorization:'Bearer '+access,'content-type':'application/json'},body:JSON.stringify(body)});
    return {status:res.status,data:await res.json()};
  }
  return {call,token,dir,worker:issue(worker)};
}

module.exports={boot,tmp};
