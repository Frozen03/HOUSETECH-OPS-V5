// Username login for an already-activated sandbox. Never creates users.
const express=require('express');
const BANNER='<div id="ht-sandbox-banner" role="note" style="position:sticky;top:0;z-index:2147483647;background:#9a3412;color:#fff;font:600 14px/1.4 system-ui,sans-serif;padding:8px 14px;text-align:center">SANDBOX – testni način · <a href="/sandbox/login" style="color:#fff">Preklop uporabnika</a></div>';
const LIMIT=8_000_000;

function esc(value){return String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));}
function activeUsers(users){
  return Object.entries(users||{})
    .filter(([,user])=>user&&typeof user==='object'&&!user.disabled)
    .map(([email,user])=>({email,name:String(user.name||email),roles:(Array.isArray(user.roles)?user.roles:[]).filter(role=>typeof role==='string')}))
    .sort((a,b)=>a.name.localeCompare(b.name,'sl')||a.email.localeCompare(b.email));
}
function findUser(users,email){
  const key=String(email||'').trim().toLowerCase();
  if(!key||!users||typeof users!=='object')return null;
  const stored=Object.keys(users).find(item=>item.toLowerCase()===key);
  return stored?{email:stored,user:users[stored]}:null;
}
function page(users){
  const rows=activeUsers(users).map(user=>`<form method="post" action="/sandbox/switch"><button type="submit" name="email" value="${esc(user.email)}">${esc(user.name)} · ${esc(user.roles.join(', ')||'brez vloge')}</button></form>`).join('');
  return `<!doctype html><html lang="sl"><head><meta charset="utf-8"><meta name="robots" content="noindex,nofollow"><title>Sandbox prijava</title></head><body><h1>Sandbox prijava</h1><p>Izberi obstoječega aktivnega uporabnika. Novega uporabnika tu ni mogoče ustvariti.</p>${rows||'<p>Ni aktivnih uporabnikov.</p>'}</body></html>`;
}
function wantsHtml(req){return !req.is('json')&&String(req.headers.accept||'').includes('text/html');}
function callbackOf(encoding,cb){if(typeof encoding==='function')return encoding;if(typeof cb==='function')return cb;return undefined;}
function banner(){
  return function sandboxBanner(req,res,next){
    res.set('X-Robots-Tag','noindex');
    if(req.method==='HEAD')return next();
    const write=res.write.bind(res),end=res.end.bind(res);
    const chunks=[];let mode='buffer';
    const size=()=>chunks.reduce((sum,chunk)=>sum+chunk.length,0);
    function push(chunk,encoding){
      if(chunk==null||typeof chunk==='function')return;
      chunks.push(Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk,typeof encoding==='string'?encoding:'utf8'));
    }
    function flush(){if(!chunks.length)return;write(Buffer.concat(chunks));chunks.length=0;}
    res.write=function(chunk,encoding,cb){
      if(mode==='pass')return write(chunk,encoding,cb);
      push(chunk,encoding);
      if(size()>LIMIT){mode='pass';flush();}
      const done=callbackOf(encoding,cb);if(done)done();
      return true;
    };
    res.end=function(chunk,encoding,cb){
      if(mode==='pass')return end(chunk,encoding,cb);
      const redirect=res.statusCode>=300&&res.statusCode<400;
      const html=!redirect&&String(res.getHeader('Content-Type')||'').includes('text/html');
      if(!html){flush();return end(chunk,encoding,cb);}
      push(chunk,encoding);
      if(size()>LIMIT){const payload=Buffer.concat(chunks);chunks.length=0;const done=callbackOf(encoding,cb);return done?end(payload,done):end(payload);}
      let body=Buffer.concat(chunks).toString('utf8');
      if(!body.includes('id="ht-sandbox-banner"')){
        if(/<body[^>]*>/i.test(body))body=body.replace(/<body[^>]*>/i,match=>match+BANNER);
        else body=BANNER+body;
      }
      const payload=Buffer.from(body);
      try{res.removeHeader('ETag');res.setHeader('Content-Length',payload.length);}catch{}
      const done=callbackOf(encoding,cb);
      return done?end(payload,done):end(payload);
    };
    next();
  };
}
function loginPage(req,res,api){
  res.set('Cache-Control','no-store');
  res.type('html').send(page(api.users()));
}
function enter(req,res,api){
  const found=findUser(api.users(),req.body?.email);
  if(!found||!found.user||found.user.disabled)return res.status(404).json({error:'Uporabnik ne obstaja.'});
  const before=Object.keys(api.users());
  const issued=api.issue(res,found.email);
  if(Object.keys(api.users()).length!==before.length)return res.status(500).json({error:'Prijava ne sme ustvariti uporabnika.'});
  if(wantsHtml(req))return res.redirect(303,'/');
  res.set('Cache-Control','no-store');
  res.json(issued);
}
function mount(app,api){
  const urlencoded=express.urlencoded({extended:false});
  const missing=(req,res)=>res.status(404).json({error:'NOT_FOUND'});
  app.use('/sandbox',(req,res,next)=>{if(!api.enabled())return missing(req,res);next();});
  app.get('/sandbox/login',(req,res)=>loginPage(req,res,api));
  app.get('/sandbox/switch',(req,res)=>loginPage(req,res,api));
  app.post('/sandbox/login',urlencoded,(req,res)=>enter(req,res,api));
  app.post('/sandbox/switch',urlencoded,(req,res)=>enter(req,res,api));
  app.get('/sandbox/version',(req,res)=>{res.set('Cache-Control','no-store');res.json(api.describe());});
  app.all('/sandbox',missing);
  app.all('/sandbox/*',missing);
}
module.exports={banner,mount,BANNER,activeUsers};
