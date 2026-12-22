// server.js â€” POPRAVLJENO in POENOTENO
const dotenv=require('dotenv');
// Render environment takes precedence; support both existing .env locations.
dotenv.config({path:require('path').resolve(__dirname,'../.env')});
dotenv.config({path:require('path').resolve(__dirname,'.env')});
dotenv.config({path:'/etc/secrets/.env'});
const express = require("express");
const cors = require("cors");
const fs = require("fs");
const path = require("path");
const jwt = require("jsonwebtoken");
const { OAuth2Client } = require("google-auth-library");
const crypto = require("crypto");

const { journalFields } = require('./journal-core');
const todoPolicy = require('../web/todo-policy');
const journalDuplicates = require('./journal-duplicates');
const journalGrouping = require('./journal-grouping');
const createOnce=require('./create-once').create();
const testRole=require('./test-role');
const teamPolicy=require('./team-access');
const teamPlan=require('./team-plan');
const {journalDay,workTimestamp,validDate}=require('./journal-date');
const { contractor, noLeave, prepareJournalMaterials,materialPermissions,inventoryPermission } = require('./worker-policy');
const durable = require('./v5-storage');
const thumbnails = require('./thumbnails');
const app = express();
app.use((req,res,next)=>{req.receivedAt=Date.now();if(SANDBOX)res.set('X-Robots-Tag','noindex');next();});
app.get('/health',(req,res)=>{const state=durable.status();res.status(state.backend==='postgres'&&!state.connected?503:200).json({ok:state.backend!=='postgres'||state.connected,version:'5.0.0'});});
app.use(durable.middleware);

// ---- config ----
const PORT = process.env.PORT || 8787;
const PRODUCTION=process.env.NODE_ENV==='production';
const companyScope=require('./legal/company');
const tokenScope=companyScope.current?{audience:'company:'+companyScope.current.companyId}:{};
const JWT_SECRET = process.env.JWT_SECRET || "dev-secret";
const GOOGLE_CLIENT_ID = String(process.env.GOOGLE_CLIENT_ID || '').trim();
const CORS_ORIGIN = process.env.CORS_ORIGIN || "*";
let FINANCE_REQUIRE_2FA=process.env.FINANCE_REQUIRE_2FA==='true'||(PRODUCTION&&process.env.FINANCE_REQUIRE_2FA!=='false');
let SANDBOX=false;
if(PRODUCTION&&(!process.env.JWT_SECRET||JWT_SECRET==='dev-secret'))throw new Error('JWT_SECRET manjka ali je privzet. Preverite Render Environment ali .env (tudi /etc/secrets/.env).');
if(PRODUCTION&&JWT_SECRET.length<32)console.warn('Obstoječi JWT_SECRET je krajši od priporočenih 32 znakov. Za združljivost ostaja nespremenjen; načrtujte zamenjavo z močnim naključnim ključem.');
app.disable('x-powered-by');
if(process.env.TRUST_PROXY)app.set('trust proxy',Number(process.env.TRUST_PROXY));
else if(process.env.RENDER==='true')app.set('trust proxy',1);
function normalizedOrigin(value){try{const u=new URL(String(value).trim());return ['http:','https:'].includes(u.protocol)?u.origin:null;}catch{return null;}}
const allowedOrigins=[...new Set([process.env.CORS_ORIGIN,process.env.PUBLIC_URL,process.env.RENDER_EXTERNAL_URL].filter(Boolean).flatMap(x=>x.split(',')).map(normalizedOrigin).filter(Boolean))];
function originAllowed(req,origin){
  if(!origin)return true;
  const normalized=normalizedOrigin(origin),own=normalizedOrigin(req.protocol+'://'+req.get('host'));
  const proxyOrigin=normalizedOrigin(req.protocol+'://'+req.hostname);
  return !!normalized&&(normalized===own||normalized===proxyOrigin||allowedOrigins.includes(normalized));
}

// ---- middleware ----
app.use((req,res,next)=>cors({origin:(origin,cb)=>cb(null,originAllowed(req,origin)||(!PRODUCTION&&CORS_ORIGIN==='*')),credentials:true})(req,res,next));
app.use((req,res,next)=>{
  res.set({'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'strict-origin-when-cross-origin','Cross-Origin-Opener-Policy':'same-origin-allow-popups','Content-Security-Policy':"object-src 'none'; base-uri 'self'; frame-ancestors 'none'"});
  if(PRODUCTION)res.set('Strict-Transport-Security','max-age=31536000');
  if(!['GET','HEAD','OPTIONS'].includes(req.method)&&!originAllowed(req,req.headers.origin))return res.status(403).json({error:'ORIGIN_NOT_ALLOWED'});
  next();
});
app.use(express.json({ limit: "10mb" }));
app.use((req,res,next)=>{
  try{
    const hdr=req.headers.authorization||'';
    const token=hdr.startsWith('Bearer ')?hdr.slice(7):cookieToken(req,'housetech_session');
    if(!token) return next();
    const payload=jwt.verify(token,JWT_SECRET,{...tokenScope,algorithms:['HS256']});
    const current=users[payload.sub];
    if(!current||current.disabled||(payload.scope&&payload.scope!=='access')||(payload.ver||0)!==(current.authVersion||0)) return next();
    const user={email:payload.sub,roles:testRole.effective(current,payload.testRole)};
    if(isTvOnly(user)&&!tvRequestAllowed(req)) return denyTv(req,res);
    next();
  }catch{next();}
});
const authAttempts=new Map();
app.use(['/auth/google/verify','/auth/2fa/verify','/auth/2fa/setup'],(req,res,next)=>{
  const key=req.ip+'|'+req.path,now=Date.now(),entry=authAttempts.get(key);
  if(authAttempts.size>10000)for(const[k,v]of authAttempts)if(v.until<now)authAttempts.delete(k);
  const value=entry&&entry.until>now?entry:{count:0,until:now+15*60*1000};authAttempts.set(key,value);
  if(++value.count>30){res.set('Retry-After',String(Math.ceil((value.until-now)/1000)));return res.status(429).json({error:'Preveč poskusov prijave. Poskusite pozneje.'});}next();
});
app.use('/workplan/month',(req,res,next)=>{const start=req.query.start||req.body?.start;if(start&&!/^\d{4}-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?$/.test(String(start)))return res.status(400).json({error:'INVALID_MONTH'});next();});

// ---- persistenca ----
const DATA_DIR = process.env.DATA_DIR || path.resolve(__dirname, "./data");
const WEB_DIR  = process.env.WEB_DIR  || path.resolve(__dirname, "../web");

companyScope.checkDirectory(DATA_DIR);
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, "uploads"), { recursive: true });
// Sandbox is decided only from the environment and the data-store marker.
const sandboxGuard=require('./sandbox-guard.cjs');
const sandboxDecision=sandboxGuard.decide(process.env, DATA_DIR);
if(sandboxDecision.refuse){console.error(sandboxDecision.message);throw new Error(sandboxDecision.message);}
SANDBOX=sandboxDecision.on;
if(SANDBOX)FINANCE_REQUIRE_2FA=process.env.FINANCE_REQUIRE_2FA==='true';
if(PRODUCTION&&!SANDBOX&&!process.env.GOOGLE_CLIENT_ID)throw new Error('Production requires GOOGLE_CLIENT_ID.');
if(String(process.env.HT_SANDBOX||'').trim()==='true'&&!SANDBOX)console.warn('Sandbox ostane izklopljen: '+sandboxDecision.reasons.join('; ')+'.');
if(SANDBOX)app.use(require('./sandbox-auth.cjs').banner());

const P = {
  users:      path.join(DATA_DIR, "users.json"),
  teams:      path.join(DATA_DIR, "teams.json"),
  projects:   path.join(DATA_DIR, "projects.json"),
  materials:  path.join(DATA_DIR, "materials.json"),
  materialTx: path.join(DATA_DIR, "material_tx.json"),
  materialNfcPending: path.join(DATA_DIR, "material_nfc_pending.json"),
  presence:   path.join(DATA_DIR, "presence.json"),
  jobs:       path.join(DATA_DIR, "jobs.json"),
  journalReceipts:path.join(DATA_DIR,"journal-receipts.json"),
  workplans:  path.join(DATA_DIR, "workplans"),
  todos:      path.join(DATA_DIR, "todos.json"),
  projUploads:path.join(DATA_DIR, "uploads", "projects"),
  leaves:     path.join(DATA_DIR, "leaves.json"),
  holidays:   path.join(DATA_DIR, "holidays.json"),
};
fs.mkdirSync(P.workplans,   { recursive: true });
fs.mkdirSync(P.projUploads, { recursive: true });

function readJSON(file, fallback) {
  let raw;
  try { raw=fs.readFileSync(file, 'utf8'); }
  catch(error) {
    if(error.code==='ENOENT')return fallback;
    throw new Error('Zbirke '+path.basename(file)+' ni mogoče prebrati. Preveri dostop do shrambe.',{cause:error});
  }
  // Never turn a truncated file into an empty collection that the next write could replace.
  try {
    const data=JSON.parse(raw.replace(/^\uFEFF/,''));
    if(fallback!==null&&(!data||typeof data!=='object'||Array.isArray(data)!==Array.isArray(fallback)))
      throw new Error('Neveljavna oblika zbirke.');
    return data;
  } catch {
    throw new Error('Neveljavna zbirka '+path.basename(file)+'. Preveri datoteko in zadnjo veljavno kopijo.');
  }
}
const importTx=require('./import-transaction');
if(durable.status().backend==='local-json')importTx.recover(DATA_DIR);
let inboundWrites=null;
function writeJSON(file, data) {
  if(inboundWrites){inboundWrites.set(file,data);return;}
  durable.record(file,data);
  const temporary=file+'.'+crypto.randomBytes(6).toString('hex')+'.tmp';
  try{fs.writeFileSync(temporary,JSON.stringify(data,null,2));fs.renameSync(temporary,file);}finally{if(fs.existsSync(temporary))fs.unlinkSync(temporary);}
}

let users     = readJSON(P.users, {});
let teams=readJSON(P.teams,[]);
const teamAccess=teamPolicy.create(()=>teams);
const saveTeams=()=>writeJSON(P.teams,teams);
let projects  = readJSON(P.projects, []);
let materials = readJSON(P.materials, []);
// Legacy rows need a stable reference in memory. Reads never write inventory.
for (const [index,m] of materials.entries()) {
  if (m && !m.id) m.id = 'legacy-' + crypto.createHash('sha256')
    .update(JSON.stringify([index,m.name,m.category,m.uom])).digest('hex').slice(0,32);
}
let materialTx = readJSON(P.materialTx, []);
let materialNfcPending = readJSON(P.materialNfcPending, []);
let presence  = readJSON(P.presence, []);
// Deployment inspection proposes changes; startup never rewrites journals.
const journalParsed=fs.existsSync(P.jobs)?require('./journal-migration').parseJobs(fs.readFileSync(P.jobs,'utf8')):{jobs:[],recovered:false};
let jobs=journalParsed.jobs;
let journalReceipts=readJSON(P.journalReceipts,{});
let journalReminders;
let leaves    = readJSON(P.leaves, []);
let holidays  = readJSON(P.holidays, []);
let todos     = readJSON(P.todos, []);

const saveUsers     = () => writeJSON(P.users, users);
const saveProjects  = () => writeJSON(P.projects, projects);
const saveMaterials = () => writeJSON(P.materials, materials);
const saveMaterialTx = () => writeJSON(P.materialTx, materialTx);
const saveMaterialNfcPending = () => writeJSON(P.materialNfcPending, materialNfcPending);
const savePresence  = () => writeJSON(P.presence, presence);
const saveJobs      = () => writeJSON(P.jobs, jobs);
const saveLeaves    = () => writeJSON(P.leaves, leaves);
const saveHolidays  = () => writeJSON(P.holidays, holidays);
const saveTodos     = () => writeJSON(P.todos, todos);

// ---- Google OAuth ----
if (!GOOGLE_CLIENT_ID) console.warn("âš ď¸Ź GOOGLE_CLIENT_ID manjka â€“ prijava ne bo delovala.");
const googleClient = new OAuth2Client(GOOGLE_CLIENT_ID);

// ---- JWT/helperji ----
function signJWT(email, roles) { return jwt.sign({ sub: email, roles: roles || [],scope:'access',ver:users[email]?.authVersion||0 }, JWT_SECRET, { ...tokenScope, expiresIn: "12h",algorithm:'HS256' }); }
function cookieToken(req,name){const part=String(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(name+'='));return part?decodeURIComponent(part.slice(name.length+1)):null;}
function setSessionCookie(res,token){res.cookie('housetech_session',token,{httpOnly:true,secure:PRODUCTION,sameSite:'lax',maxAge:12*60*60*1000,path:'/'});}
require('./sandbox-auth.cjs').mount(app,{
  enabled:()=>SANDBOX,
  users:()=>users,
  issue(res,email){
    const user=users[email];
    const token=signJWT(email, user.roles||[]);
    res.clearCookie('housetech_finance',{path:'/'});
    setSessionCookie(res, token);
    return {access_token:token, user:{email, name:user.name||email, roles:user.roles||[], tvOnly:isTvOnly(user)}};
  },
  describe:()=>({commit:sandboxGuard.commitSha(), sandbox:true, storage:durable.status().backend, markerCreatedAt:sandboxGuard.createdAt(sandboxDecision.marker)})
});
function isTvOnly(user){
  if(!Array.isArray(user?.roles)) return false;
  const roles=user.roles.filter(role=>typeof role==='string'&&role.trim());
  return roles.length>0&&roles.every(role=>['tv','tv zaslon'].includes(role.trim().toLowerCase()));
}
const TV_ROUTES=new Set(['GET /auth/session','POST /auth/logout','GET /tv/access','GET /tv/todos','GET /workplan/month','GET /projects','GET /users','GET /teams']);
const TV_KIOSK_FILE=/^\/[^/]+\.(?:js|css|svg|ico|png|jpg|jpeg|webp|woff2?)$/;
const SANDBOX_TV_ROUTES=new Set(['GET /sandbox/login','GET /sandbox/login.js','GET /sandbox/switch','POST /sandbox/login','POST /sandbox/switch','GET /sandbox/version']);
function tvRoutePath(req){
  const raw=String(req.originalUrl||req.url||'').split('?')[0];
  let decoded=raw;
  try{decoded=decodeURIComponent(raw);}catch{return raw||'/';}
  let normalized=path.posix.normalize(decoded.replace(/\\/g,'/'));
  if(!normalized.startsWith('/')) normalized='/'+normalized;
  return normalized.replace(/^\/{2,}/,'/');
}
function tvKioskAsset(routePath){
  if(routePath==='/'||routePath==='/index.html'||routePath==='/health') return true;
  if(/\.html$/i.test(routePath)) return false;
  if(routePath==='/favicon.ico'||routePath==='/day-theme.css'||routePath==='/day-theme.js') return true;
  if(routePath.startsWith('/vendor/')||routePath.startsWith('/img/')) return true;
  return TV_KIOSK_FILE.test(routePath);
}
function tvRequestAllowed(req){
  const routePath=tvRoutePath(req);
  if(TV_ROUTES.has(req.method+' '+routePath)) return true;
  if((req.method==='GET'||req.method==='HEAD')&&tvKioskAsset(routePath)) return true;
  return SANDBOX===true&&SANDBOX_TV_ROUTES.has(req.method+' '+routePath);
}
function denyTv(req,res){
  const routePath=tvRoutePath(req);
  if(req.method==='GET'&&String(req.headers.accept||'').includes('text/html')&&/\.html$/i.test(routePath)) return res.redirect(302,'/');
  return res.status(403).json({error:'TV_READ_ONLY'});
}
const TV_PLAN_FIELDS=['id','projectId','objectId','teamId','people','note','time','timeFrom','timeTo','status','statuses','doneBy','category','hours'];
function tvPlanItem(item){
  const out={};
  if(!item||typeof item!=='object'||Array.isArray(item)) return out;
  for(const key of TV_PLAN_FIELDS) if(Object.prototype.hasOwnProperty.call(item,key)) out[key]=item[key];
  return out;
}
function tvProject(project){
  return {
    id:project.id,
    name:project.name??'',
    address:project.address??'',
    status:project.status??'',
    paused:!!project.paused,
    done:!!project.done,
    objects:(Array.isArray(project.objects)?project.objects:[]).map(object=>({id:object?.id,name:object?.name??''}))
  };
}
const USER_ROLES=['Owner','CEO','vodja','zaposlen','zaposleni','študent','student','sp','s.p.','racunovodja','računovodja','Admin','admin','finance','TV','TV zaslon'];
function acceptedUserRole(role){
  if(typeof role!=='string') return '';
  if(role.trim().toLowerCase()==='tv zaslon') return 'TV zaslon';
  return USER_ROLES.includes(role)?role:'';
}
function authRequired(req, res, next) {
  try {
    const hdr = req.headers.authorization || "";
    const token = hdr.startsWith("Bearer ") ? hdr.slice(7) : cookieToken(req,'housetech_session');
    if (!token) return res.status(401).json({ error: "AUTH_REQUIRED" });
    const payload = jwt.verify(token, JWT_SECRET,{...tokenScope,algorithms:['HS256']});
    const current=users[payload.sub];
    if(!current||current.disabled|| (payload.scope&&payload.scope!=='access') || (payload.ver||0)!==(current.authVersion||0))return res.status(401).json({error:'AUTH_REQUIRED'});
    req.user = { email: payload.sub, roles: testRole.effective(current,payload.testRole) };
    req.testRole=testRole.enabled()?(payload.testRole||null):null;
    req.accessToken=token;res.set('Cache-Control','no-store');
    if(isTvOnly(req.user)&&!tvRequestAllowed(req)) return denyTv(req,res);
    next();
  } catch {
    return res.status(401).json({ error: "AUTH_REQUIRED" });
  }
}
function requireRole(rolesAllowed) {
  return (req, res, next) => {
    const roles = req.user?.roles || [];
    if (roles.some(r => rolesAllowed.includes(r))) return next();
    return res.status(403).json({ error: "Ni dovoljenja" });
  };
}
function hasManagerRole(user) {
  const roles = user?.roles || [];
  return roles.includes("Owner") || roles.includes("CEO") || (roles.includes("vodja")&&teamAccess.led(user).length>0);
}
function hasAccountantRole(user){
  const roles = user?.roles || [];
  return roles.includes("racunovodja")||roles.includes("računovodja");
}
function canAccessLockedProject(user, projectId){
  return !!(projectId && (hasManagerRole(user) || hasAccountantRole(user)) && teamAccess.project(user, projectId));
}
function otherTeamProject(user, projectId){
  return !teamPolicy.globalAccess(user) && !teamAccess.isMyTeamProject(user, projectId);
}
function denyOtherTeamWrite(req, res, next){
  if(!otherTeamProject(req.user, req.params.id)) return next();
  return res.status(403).json({ error: "Ni dovoljenja." });
}
function denyOtherTeamProjectFile(req, res, next){
  if(!otherTeamProject(req.user, req.params.id)) return next();
  const roles = req.user?.roles || [];
  if(roles.includes("racunovodja") || roles.includes("računovodja")) return next();
  return res.status(403).json({ error: "Ni dovoljenja." });
}
const TODO_COMPLETION_FIELDS = new Set(["done", "doneBy", "doneAt", "completed"]);
function completionFlag(body){
  if(typeof body?.done === "boolean") return body.done;
  if(typeof body?.completed === "boolean") return body.completed;
  return undefined;
}
function canReadProjectUpload(user, projectId){
  const project=projects.find(p=>p.id===projectId);
  if(project&&project.locked!==true) return true;
  if(project&&project.locked===true) return canAccessLockedProject(user, projectId);
  return teamAccess.project(user, projectId);
}
function canReadOwnJob(user, job){
  if(!job||job.email!==user?.email) return false;
  if(!isProjectLocked(job.projectId)) return true;
  return canAccessLockedProject(user, job.projectId);
}

// ---- helpers za ToDo prioritete ----
const PRIORITY_ORDER = ["Nizka", "Srednja", "Visoka"];

function isOwnerOrCEO(user){
  const r = user?.roles || [];
  return r.includes("Owner") || r.includes("CEO");
}

function isWorker(user){
  const r = user?.roles || [];
  return r.some(role=>["vodja","zaposlen","zaposleni","student","študent","sp","s.p."].includes(role));
}

// ---- MATERIAL inventar helperji ----
function normName(s){ return String(s || "").trim(); }
function normNameKey(s){ return normName(s).toLowerCase(); }
function toNum(v){
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  // prepreÄŤi -0
  return Math.abs(n) < 1e-12 ? 0 : n;
}

function ensureMaterialShape(m){
  if (!m) return m;
  if (!m.id) m.id = crypto.randomUUID();
  if (!m.category) m.category = "Ostalo";
  if (!m.uom) m.uom = "kos";
  if (typeof m.price === "undefined") m.price = null; // EUR unit price for finance (optional)
  if (typeof m.qty === "undefined") m.qty = 0;
  if (typeof m.lastFullQty === "undefined") m.lastFullQty = toNum(m.qty);
  if (typeof m.updatedAt === "undefined") m.updatedAt = Date.now();
  return m;
}

function materialView(m){
  return ensureMaterialShape({updatedAt:0,...m});
}

function findMaterialByName(name){
  const key = normNameKey(name);
  return materials.find(x => normNameKey(x?.name) === key || (x.aliasNames||[]).some(n=>normNameKey(n)===key));
}

function findMaterialById(id){
  return materials.find(x => String(x?.id) === String(id)||(x.aliasIds||[]).includes(String(id)));
}

function upsertMaterialCore({ id, category, name, uom }){
  const nm = normName(name);
  if (!nm) return null;

  let m = id ? findMaterialById(id) : findMaterialByName(nm);
  if (!m){
    m = ensureMaterialShape({ id: id || crypto.randomUUID(), name: nm, uom: String(uom||"kos").trim() || "kos", category: category || "Ostalo", qty: 0, lastFullQty: 0, updatedAt: Date.now() });
    materials.push(m);
    saveMaterials();
    return m;
  }

  ensureMaterialShape(m);
  if (category) m.category = String(category);
  // Historical aliases must resolve without renaming the consolidated material back.
  if (nm && !(m.aliasNames||[]).some(n=>normNameKey(n)===normNameKey(nm))) m.name = nm;
  // A journal lookup or catalog upsert cannot change the unit of existing stock.
  if (!m.uom && uom) m.uom = String(uom);
  m.updatedAt = Date.now();
  saveMaterials();
  return m;
}

function addMaterialTx(entry){
  materialTx.push({ id: crypto.randomUUID(), ts: Date.now(), ...entry });
  // naj bo zapis na disku stabilen
  saveMaterialTx();
}

function applyQtyDelta(material, delta, meta){
  ensureMaterialShape(material);
  const before = toNum(material.qty);
  const after  = before + toNum(delta);
  material.qty = after;
  material.updatedAt = Date.now();

  // ÄŤe je to "polnjenje" (in) ali se stanje dvigne nad prejĹˇnje, posodobi baseline
  if (meta?.type === "in") {
    material.lastFullQty = Math.max(toNum(material.lastFullQty), toNum(after));
  }

  addMaterialTx({
    type: meta?.type || "edit",
    materialId: material.id,
    name: material.name,
    uom: material.uom,
    qtyDelta: toNum(delta),
    qtyBefore: before,
    qtyAfter: after,
    by: meta?.by || "",
    reason: meta?.reason || "",
    source: meta?.source || null,
  });

  saveMaterials();
  return material;
}

function matsToMap(arr,resolve){
  const out = new Map();
  (arr || []).forEach(m => {
    if (m?.ownership === 'own') return;
    const name = normName(m?.name);
    if (!name) return;
    const uom = String(m?.uom || "kos").trim() || "kos";
    const id=resolve?.(m);
    const canonical=!id&&typeof findMaterialByName==='function'?findMaterialByName(name):null;
    const key = id ? 'id|'+id : `${normNameKey(canonical?.name||name)}|${canonical?.uom||uom}`;
    const qty = toNum(m?.qty);
    out.set(key, (out.get(key) || 0) + qty);
  });
  return out;
}

// avtomatsko odĹˇtevanje iz dnevnikov: ob POST/PUT/DELETE /jobs
function applyJobMaterialsDelta(oldMats, newMats, byEmail, source){
  const resolve=journalDuplicates.resolver(materials,centralCatalog);
  const oldMap = matsToMap(oldMats,resolve);
  const newMap = matsToMap(newMats,resolve);
  const keys = new Set([...oldMap.keys(), ...newMap.keys()]);

  for (const key of keys){
    const [nameKey, uom] = key.split("|");
    const oldQ = toNum(oldMap.get(key));
    const newQ = toNum(newMap.get(key));
    const deltaUsed = newQ - oldQ; // + => dodatno porabljeno, - => vraÄŤilo
    if (Math.abs(deltaUsed) < 1e-12) continue;

    // najdi material po imenu (ignoriraj uom pri matchu), in poskrbi, da obstaja
    const name = (newMats || oldMats || []).find(x => normNameKey(x?.name) === nameKey)?.name || nameKey;
    const mat = (nameKey==='id'&&findMaterialById(key.slice(3)))||upsertMaterialCore({ name, uom });
    // poraba => zaloga minus
    applyQtyDelta(mat, -deltaUsed, {
      type: "auto",
      by: byEmail,
      reason: "Samodejno iz dnevnika",
      source,
    });
  }
}

function computeLowAlerts(){
  const items = (materials || []).map(materialView).filter(m => toNum(m.lastFullQty) > 0);
  const low = items.filter(m => toNum(m.qty) < 0.2 * toNum(m.lastFullQty));
  return {
    lowCount: low.length,
    items: low
      .sort((a,b)=> (toNum(a.qty)/toNum(a.lastFullQty)) - (toNum(b.qty)/toNum(b.lastFullQty)))
      .map(m => ({ id: m.id, name: m.name, category: m.category, qty: toNum(m.qty), uom: m.uom, threshold: Math.round(0.2*toNum(m.lastFullQty)*100)/100 }))
  };
}



function normalizePriority(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return "Srednja";
  if (s.startsWith("n")) return "Nizka";    // nizka
  if (s.startsWith("v")) return "Visoka";   // visoka
  if (s.startsWith("s")) return "Srednja";  // srednja
  return "Srednja";
}

function computeEffectivePriority(todo, nowMs) {
  if (todo.done) return "";                    // ÄŤe je narejen, ne kaĹľemo prioritete

  const base = normalizePriority(todo.priority);
  const created = todo.ts || Date.now();
  const ageDays = (nowMs - created) / (1000 * 60 * 60 * 24);

  let idx = PRIORITY_ORDER.indexOf(base);
  if (idx === -1) idx = 1; // default Srednja

  if (ageDays >= 28) {
    idx = Math.min(idx + 2, PRIORITY_ORDER.length - 1);
  } else if (ageDays >= 14) {
    idx = Math.min(idx + 1, PRIORITY_ORDER.length - 1);
  }

  return PRIORITY_ORDER[idx];
}


const onedriveApi=require('./v5-onedrive');
const driveArchive=onedriveApi.create({dataDir:DATA_DIR,readJSON,writeJSON,mutate:durable.mutate});
app.use((req,res,next)=>{
  if(!driveArchive.status().configured)return next();
  const end=res.end.bind(res);let sent=false;
  res.end=function(...args){if(sent)return res;sent=true;
    (async()=>{if(res.statusCode<400){const archive=async()=>{for(const file of [...(req.files||[]),...(req.file?[req.file]:[])])if(fs.existsSync(file.path))await driveArchive.archive(file);};if(req.v5Detached)await durable.exclusive(archive);else await archive();}end(...args);})()
    .catch(e=>{res.removeHeader('Content-Length');res.statusCode=503;res.setHeader('Content-Type','application/json');end(JSON.stringify({error:e.message}));});return res;
  };next();
});
// ---- upload ----
const uploadPolicy = require('./upload-policy.cjs');
const upload = uploadPolicy.createUploader((req, file, cb) => cb(null, path.join(DATA_DIR, "uploads")), { resizePhotos: true });
app.use("/uploads",authRequired,(req,res,next)=>{
  const safe=onedriveApi.safeUploadPath(req.url,path.join(DATA_DIR,"uploads"));
  if(!safe)return res.sendStatus(404);
  const query=req.url.includes("?")?req.url.slice(req.url.indexOf("?")):"";
  req.url=safe+query;
  uploadPolicy.applyDownloadHeaders(res, safe);
  if(/^\/(finance|incoming|generated)/i.test(safe))return financeAccess(req,res,next);
  if(teamPolicy.leaderRole(req.user)){
    const projectId=safe.match(/^\/projects\/([^/]+)/)?.[1];
    if(projectId&&!canReadProjectUpload(req.user,projectId))return res.status(403).json({error:'Ni dovoljenja.'});
    const refs=jobs.filter(j=>(j.photos||[]).some(ph=>ph&&ph.url==='/uploads'+safe));
    if(refs.length&&!refs.some(j=>canReadOwnJob(req.user,j)))return res.status(403).json({error:'Ni dovoljenja.'});
  }
  next();
}, driveArchive.serve, express.static(path.join(DATA_DIR, "uploads"),{dotfiles:'deny',index:false}));

const projUpload = uploadPolicy.createUploader((req, file, cb) => {
  const dir = projectUploadDir(req.params.id);
  if (!dir) {
    const err = new Error('Ni projekta');
    err.code = 'PROJECT_NOT_FOUND';
    return cb(err);
  }
  try { fs.mkdirSync(dir, { recursive: true }); }
  catch (err) { return cb(err); }
  cb(null, dir);
}, { resizePhotos: true });

// ---- FINANCE 2FA (TOTP) + DETAILED LOGGING ----
const LOG_DIR = path.join(DATA_DIR, "logs");
fs.mkdirSync(LOG_DIR, { recursive: true });
const FINANCE_LOG = path.join(LOG_DIR, "finance.log");

function appendLog(file, line){
  try{ fs.appendFileSync(file, line + "\n"); } catch(e){ console.error("log write failed", e.message); }
}
function logFinance(evt, meta){
  const rec = { ts: new Date().toISOString(), evt, ...(meta||{}) };
  appendLog(FINANCE_LOG, JSON.stringify(rec));
}

function base32ToBuf(b32){
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = String(b32||"").toUpperCase().replace(/[^A-Z2-7]/g,"");
  let bits = "";
  for(const ch of clean){
    const v = alphabet.indexOf(ch);
    if(v<0) continue;
    bits += v.toString(2).padStart(5,"0");
  }
  const bytes = [];
  for(let i=0;i+8<=bits.length;i+=8) bytes.push(parseInt(bits.slice(i,i+8), 2));
  return Buffer.from(bytes);
}
function bufToBase32(buf){
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for(const b of Buffer.from(buf)) bits += b.toString(2).padStart(8,"0");
  let out = "";
  for(let i=0;i<bits.length;i+=5){
    const chunk = bits.slice(i,i+5);
    if(chunk.length<5) break;
    out += alphabet[parseInt(chunk,2)];
  }
  return out;
}
function totpCode(secretB32, step=30, digits=6, t=Date.now()){
  const key = base32ToBuf(secretB32);
  const counter = Math.floor(t/1000/step);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter), 0);
  const h = crypto.createHmac("sha1", key).update(msg).digest();
  const off = h[h.length-1] & 0x0f;
  const bin = ((h[off] & 0x7f) << 24) | (h[off+1] << 16) | (h[off+2] << 8) | (h[off+3]);
  return String(bin % (10 ** digits)).padStart(digits, "0");
}
function verifyTotp(secretB32, token, windowSteps=1){
  const t = Date.now();
  const cand = String(token||"").replace(/\s+/g,"");
  for(let w=-windowSteps; w<=windowSteps; w++){
    if(totpCode(secretB32, 30, 6, t + w*30000) === cand) return true;
  }
  return false;
}
function signFinanceToken(email){
  return jwt.sign({ sub: email, scope: "finance",ver:users[email]?.authVersion||0 }, JWT_SECRET, { ...tokenScope, expiresIn: "30m",algorithm:'HS256' });
}
function finance2faRequired(req,res,next){
  try{
    const fin = req.headers["x-finance-token"]||cookieToken(req,'housetech_finance');
    if(!fin) return res.status(401).json({ error: "Finance 2FA ni potrjen (manjka X-Finance-Token)" });
    const p = jwt.verify(String(fin), JWT_SECRET,{...tokenScope,algorithms:['HS256']});
    if(p.scope !== "finance") return res.status(401).json({ error: "Neveljaven finance token" });
    if(p.sub !== req.user.email) return res.status(401).json({ error: "Finance token ni za tega uporabnika" });
    if((p.ver||0)!==(users[p.sub]?.authVersion||0))return res.status(401).json({error:'FINANCE_2FA_REQUIRED'});
    next();
  }catch(e){
    return res.status(401).json({ error: "Finance 2FA je potekel ali neveljaven" });
  }
}

app.get("/auth/2fa/status", authRequired, (req,res)=>{
  const u = users[req.user.email] || {};
  const enabled = FINANCE_REQUIRE_2FA;
  let verified = false;
  try{
    const fin = req.headers["x-finance-token"]||cookieToken(req,'housetech_finance');
    if(fin){
      const p = jwt.verify(String(fin), JWT_SECRET,{...tokenScope,algorithms:['HS256']});
      verified = (p.scope==="finance" && p.sub===req.user.email&&(p.ver||0)===(u.authVersion||0));
    }
  }catch{}
  logFinance("2fa_status", { by: req.user.email, enabled, verified });
  res.json({ enabled, verified, reset_requested:!!u.finance2faResetRequestedAt, setup_required: !(u?.finance2fa?.secret) });
});

app.post('/auth/2fa/reset-request',authRequired,requireRole(['Owner','CEO','Admin','admin','racunovodja','računovodja','finance']),(req,res)=>{const u=users[req.user.email];if(!u?.finance2fa?.secret)return res.status(400).json({error:'2FA še ni nastavljen.'});u.finance2faResetRequestedAt ||= Date.now();saveUsers();res.json({requested:true});});
app.get("/auth/2fa/setup", authRequired, requireRole(["Owner","CEO","Admin","admin","racunovodja","računovodja","finance"]), (req,res)=>{
  const email = req.user.email;
  if(users[email]?.finance2fa?.secret)return res.status(409).json({error:'2FA je že nastavljen. Ponastavitev zahteva administratorja.'});
  users[email] ||= { name: users[email]?.name || email, roles: users[email]?.roles || [] };
  const secret = bufToBase32(crypto.randomBytes(20));
  users[email].finance2fa = { secret, enabled: true, createdAt: Date.now(), updatedAt: Date.now() };
  saveUsers();
  logFinance("2fa_setup_secret_saved", { by: email, hasSecret: true, secretLast4: secret.slice(-4) });
  const issuer = "HOUSETECHOPS";
  const label = encodeURIComponent(email);
  const otpauth = `otpauth://totp/${issuer}:${label}?secret=${secret}&issuer=${issuer}&digits=6&period=30`;
  res.json({ enabled:true, secret, otpauth });
});

app.post("/auth/2fa/verify", authRequired, (req,res)=>{
  const email = req.user.email;
  const payloadField = req.body?.code != null ? "code" : (req.body?.token != null ? "token" : "missing");
  const code = String(req.body?.code ?? req.body?.token ?? "").replace(/\s+/g, "");
  const u = users[email];
  const secret = u?.finance2fa?.secret || "";
  const hasSecret = !!(u?.finance2fa?.enabled && secret);
  if(!hasSecret){
    logFinance("2fa_verify_debug", { by: email, hasSecret: false, secretLast4: "", payloadField, ok: false });
    return res.status(400).json({ error: "2FA ni nastavljen (setup najprej)." });
  }
  const ok = verifyTotp(secret, code, 2);
  logFinance("2fa_verify_debug", { by: email, hasSecret: true, secretLast4: secret.slice(-4), payloadField, ok });
  if(!ok) return res.status(403).json({ error: "INVALID_2FA_CODE" });
  const financeToken=signFinanceToken(email);res.cookie('housetech_finance',financeToken,{httpOnly:true,secure:PRODUCTION,sameSite:'lax',maxAge:1800000,path:'/'});
  res.json({ success: true, finance_token: financeToken, expires_in: 1800 });
});

// ---- auth ----
app.post("/auth/google/verify", async (req, res) => {
  try {
    const { credential } = req.body || {};
    if (!credential) return res.status(400).json({ error: "Manjka credential" });

    const ticket = await googleClient.verifyIdToken({ idToken: credential, audience: GOOGLE_CLIENT_ID });
    const payload = ticket.getPayload();
    const email = (payload?.email || "").toLowerCase();
    if (!email||payload.email_verified!==true) return res.status(403).json({ error: "Google e-poštni naslov ni potrjen." });

    const u = users[email];
    if (!u||u.disabled) return res.status(403).json({ error: "Uporabnik ni dodan. Obrni se na administratorja." });
    if(!payload.sub||(u.googleSubject&&u.googleSubject!==payload.sub))return res.status(403).json({error:'Google račun se ne ujema z uporabnikom.'});
    if(!u.googleSubject){u.googleSubject=payload.sub;saveUsers();}

    const token = signJWT(email, u.roles || []);
    res.clearCookie('housetech_finance',{path:'/'});
    setSessionCookie(res,token);
    res.json({ access_token: token, user: { email, name: u.name || email, roles: u.roles || [], tvOnly: isTvOnly(u) } });
  } catch (e) {
    console.error("Google verify error:", e.message);
    res.status(401).json({ error: "NeuspeĹˇna verifikacija" });
  }
});

// ---- USERS ----
app.get('/auth/config',(req,res)=>{
  res.set('Cache-Control','no-store');
  if(!GOOGLE_CLIENT_ID)return res.status(503).json({error:'GOOGLE_CLIENT_ID ni nastavljen v .env ali Render okolju.'});
  res.json({googleClientId:GOOGLE_CLIENT_ID});
});
app.get('/health',(_req,res)=>res.json({ok:true}));
function canApproveLeaves(user){const roles=user?.roles||[];return roles.includes('Owner')||roles.includes('CEO')||(roles.includes('vodja')&&teamAccess.led(user).length>0&&users[user.email]?.leaveApproval===true);}
function sessionUser(req){return {email:req.user.email,name:users[req.user.email].name||req.user.email,roles:req.user.roles,testRole:req.testRole,canTestRoles:testRole.allowed(users[req.user.email]),canLeadTeam:teamAccess.led(req.user).length>0,canApproveLeaves:canApproveLeaves(req.user),canPreviewJournalAlerts:testRole.allowed(users[req.user.email]),tvOnly:isTvOnly(req.user)};}
app.get('/auth/session',authRequired,(req,res)=>{
  if(!cookieToken(req,'housetech_session'))setSessionCookie(res,req.accessToken);
  if(isTvOnly(req.user)){
    const stored=users[req.user.email]||{};
    return res.json({email:req.user.email,name:stored.name||req.user.email,roles:req.user.roles,tvOnly:isTvOnly(req.user)});
  }
  res.json(sessionUser(req));
});
app.get('/journal-alerts',authRequired,(req,res)=>res.json(journalReminders.view(req.user)));
app.post('/journal-alerts/dismiss',authRequired,(req,res)=>{try{res.json(journalReminders.dismiss(req.user,req.body||{}));}catch(error){res.status(error.status||500).json({error:error.message});}});
app.post('/journal-alerts/restore',authRequired,(req,res)=>{try{res.json(journalReminders.restore(req.user,req.body||{}));}catch(error){res.status(error.status||500).json({error:error.message});}});
app.get('/journal-alerts/preview',authRequired,(req,res)=>{
  if(!testRole.allowed(users[req.user.email]))return res.status(404).json({error:'Predogled je na voljo samo v lokalnem testiranju.'});
  const scope=req.query.scope==='personal'?'personal':'organization',date=require('./journal-reminders').addDays(require('./journal-reminders').localDay(Date.now()),scope==='personal'?-1:-2);
  const sample=[{email:'test-worker@example.invalid',name:'TEST – Zaposleni',projectIds:['test-project'],projectNames:['TEST – Naselje'],date},{email:'test-manager@example.invalid',name:'TEST – Vodja',projectIds:['test-project'],projectNames:['TEST – Prenova'],date},{email:'test-student@example.invalid',name:'TEST – Študent',projectIds:['test-project'],projectNames:['TEST – Naselje'],date},{email:'test-sp@example.invalid',name:'TEST – s.p.',projectIds:['test-project'],projectNames:['TEST – Montaža'],date}];
  const alerts=scope==='personal'?[{...sample[0],name:'TEST – Tvoj manjkajoči dnevnik'}]:sample;
  res.json({demo:true,scope,delayDays:scope==='personal'?1:2,count:alerts.length,alerts:alerts.map((a,i)=>({...a,id:'demo-'+i})),dismissedCount:0,dismissedAlerts:[],lastRunAt:Date.now(),nextRunAt:require('./journal-reminders').nextRun()});
});
app.all(['/journal-review','/journal-review/check','/journal-review/confirm','/journal-alerts/missing-yesterday'],authRequired,(req,res)=>res.status(410).json({error:'Ročni pregled je odstranjen. Samodejno preverjanje dnevnikov poteka ob 01:00 po slovenskem času.'}));
app.post('/auth/test-role',authRequired,(req,res)=>{
  if(!testRole.enabled())return res.status(404).json({error:'Testiranje vlog ni na voljo.'});
  const current=users[req.user.email];
  if(!testRole.allowed(current))return res.status(403).json({error:'Testni preklop je na voljo samo Owner računu.'});
  const role=req.body.role;
  const chosen=testRole.canonical(role);
  if(role!==null&&!testRole.roles.includes(chosen))return res.status(400).json({error:'Neveljavna testna vloga.'});
  const token=jwt.sign({sub:req.user.email,scope:'access',ver:current.authVersion||0,...(chosen?{testRole:chosen}:{})},JWT_SECRET,{...tokenScope,expiresIn:'12h',algorithm:'HS256'});
  req.user.roles=testRole.effective(current,chosen);req.testRole=chosen;
  setSessionCookie(res,token);res.json({access_token:token,user:sessionUser(req)});
});
app.post('/auth/logout',authRequired,(req,res)=>{users[req.user.email].authVersion=(users[req.user.email].authVersion||0)+1;saveUsers();res.clearCookie('housetech_session',{path:'/'});res.clearCookie('housetech_finance',{path:'/'});res.json({ok:true});});
app.get('/tv/access',authRequired,(req,res)=>{
  const allowed=isTvOnly(req.user)||(req.user.roles||[]).includes('TV');
  res.status(allowed?200:403).json({allowed});
});
app.get('/tv/todos',authRequired,(req,res)=>{
  if(!isTvOnly(req.user))return res.status(403).json({error:'TV_READ_ONLY'});
  const project=projects.find(p=>p.id===req.query.projectId&&!p.locked);
  if(!project)return res.json([]);
  res.json(todos.filter(t=>t&&t.projectId===project.id&&!t.done&&t.audience!=='accountant'&&t.audience==='workers').slice(0,3).map(t=>({text:String(t.text||t.title||'').slice(0,500)})));
});
app.get("/users",authRequired,(req,res)=>{
  if(isTvOnly(req.user))return res.json(Object.fromEntries(Object.entries(users).filter(([,u])=>u&&!u.disabled).map(([email,u])=>[email,{email,name:u.name||''}])));
  res.json(Object.fromEntries(Object.entries(users).filter(([email])=>!teamPolicy.leaderRole(req.user)||teamAccess.person(req.user,email)).map(([email,u])=>[email,{name:u.name||email,roles:u.roles||[],disabled:!!u.disabled,...(teamPolicy.globalAccess(req.user)?{finance2faResetRequestedAt:u.finance2faResetRequestedAt,leaveApproval:u.leaveApproval===true}:{})}])));
});
app.get('/teams',authRequired,(req,res)=>{
  if(isTvOnly(req.user))return res.json(teams.map(t=>({id:t.id,name:t.name,leaderEmail:t.leaderEmail,members:t.members||[],projectIds:t.projectIds||[]})));
  res.json(teamPolicy.globalAccess(req.user)?teams:teamAccess.led(req.user));
});
app.post('/teams',authRequired,requireRole(['Owner','CEO']),(req,res)=>{
  try{const row=teamPolicy.validate(req.body,teams,users,projects,crypto.randomUUID());teams.push(row);saveTeams();res.status(201).json(row);}catch(e){res.status(400).json({error:e.message});}
});
app.put('/teams/:id',authRequired,requireRole(['Owner','CEO']),(req,res)=>{
  const i=teams.findIndex(t=>t.id===req.params.id);if(i<0)return res.status(404).json({error:'Ekipa ne obstaja.'});
  try{const row=teamPolicy.validate(req.body,teams,users,projects,req.params.id);teams[i]=row;saveTeams();res.json(row);}catch(e){res.status(400).json({error:e.message});}
});
app.delete('/teams/:id',authRequired,requireRole(['Owner','CEO']),(req,res)=>{
  const i=teams.findIndex(t=>t.id===req.params.id);if(i<0)return res.status(404).json({error:'Ekipa ne obstaja.'});teams.splice(i,1);saveTeams();res.status(204).end();
});
// Authorize direct project and journal URLs as well as list endpoints.
app.use('/projects/:id',authRequired,(req,res,next)=>{
  const project=projects.find(p=>p.id===req.params.id);
  if(project&&project.locked===true&&!canAccessLockedProject(req.user,req.params.id))return res.status(403).json({error:'PROJECT_LOCKED'});
  next();
});
app.use('/jobs/:id',authRequired,(req,res,next)=>{
  const row=jobs.find(j=>j.id===req.params.id);
  if(!row||teamAccess.journal(req.user,row)||canReadOwnJob(req.user,row))return next();
  if(isProjectLocked(row.projectId)&&!canAccessLockedProject(req.user,row.projectId))return res.status(403).json({error:'PROJECT_LOCKED'});
  return res.status(403).json({error:'Dnevnik ne pripada tvoji ekipi.'});
});

app.post('/users/:email/finance-2fa/reset',authRequired,requireRole(['Owner','CEO']),(req,res,next)=>FINANCE_REQUIRE_2FA?finance2faRequired(req,res,next):next(),(req,res)=>{
  const email=String(req.params.email).toLowerCase(),u=users[email];
  if(!u)return res.status(404).json({error:'Uporabnik ne obstaja.'});
  delete u.finance2fa;delete u.finance2faResetRequestedAt;u.authVersion=(u.authVersion||0)+1;saveUsers();
  res.json({ok:true});
});

app.post("/users", authRequired, requireRole(["Owner", "CEO"]), (req, res) => {
  const { email, name, roles, leaveApproval } = req.body || {};
  const key = String(email || "").trim().toLowerCase();
  if(!/^[^\s<>"'@]+@[^\s<>"'@]+\.[^\s<>"'@]+$/.test(key)||key.length>254)return res.status(400).json({error:'Neveljaven e-poštni naslov.'});
  if (!key || !name) return res.status(400).json({ error: "email in name sta obvezna" });
  // A legacy request without permissions still creates a blank account for a later PATCH.
  // A complete form must never silently update a concurrently created account.
  const complete = roles !== undefined || leaveApproval !== undefined;
  if (complete && users[key]) return res.status(409).json({error:'Uporabnik že obstaja. Osveži seznam in izberi Uredi.'});
  if (complete && (!Array.isArray(roles) || typeof name !== 'string' || !name.trim())) {
    return res.status(400).json({error:'Preveri ime in vloge uporabnika.'});
  }
  const nextRoles = complete ? roles.map(acceptedUserRole) : [];
  if (nextRoles.some(role=>!role)) return res.status(400).json({error:'Neveljavna pravica.'});
  if (!users[key]) users[key] = {
    name, roles:nextRoles,
    ...(complete ? {leaveApproval:leaveApproval===true && nextRoles.includes('vodja')} : {})
  };
  saveUsers();
  res.status(201).json({ email:key, name:users[key].name, roles:users[key].roles,
    ...(complete ? {leaveApproval:users[key].leaveApproval} : {}) });
});

app.patch("/users/:email", authRequired, requireRole(["Owner", "CEO"]), (req, res) => {
  const email = decodeURIComponent(req.params.email).toLowerCase();
  if (!users[email]) return res.status(404).json({ error: "Uporabnik ne obstaja" });
  const { name, roles, leaveApproval } = req.body || {};
  const nextRoles=Array.isArray(roles)?roles.map(acceptedUserRole):roles;
  if(Array.isArray(roles)&&nextRoles.some(role=>!role))return res.status(400).json({error:'Neveljavna pravica.'});
  if(Array.isArray(nextRoles)&&(users[email].roles||[]).includes('Owner')&&!nextRoles.includes('Owner')&&!Object.entries(users).some(([e,u])=>e!==email&&(u.roles||[]).includes('Owner')))return res.status(400).json({error:'Zadnjega Ownerja ni dovoljeno odstraniti.'});
  if(Array.isArray(nextRoles)&&teams.some(t=>t.leaderEmail===email)&&!nextRoles.includes('vodja'))return res.status(400).json({error:'Uporabnik vodi ekipo. Najprej zamenjaj vodjo ekipe.'});
  if (typeof name === "string") users[email].name = name;
  if (Array.isArray(nextRoles)) users[email].roles = nextRoles;
  if(leaveApproval!==undefined)users[email].leaveApproval=leaveApproval===true&&(users[email].roles||[]).includes('vodja');
  if(!(users[email].roles||[]).includes('vodja'))users[email].leaveApproval=false;
  saveUsers();
  res.json({ email, name:users[email].name,roles:users[email].roles,leaveApproval:users[email].leaveApproval===true });
});

app.delete("/users/:email", authRequired, requireRole(["Owner", "CEO"]), (req, res) => {
  const email = decodeURIComponent(req.params.email).toLowerCase();
  if (!users[email]) return res.status(404).json({ error: "Ni uporabnika" });
  if ((users[email].roles || []).includes("Owner")) return res.status(403).json({ error: "Ownerja ni dovoljeno izbrisati." });
  if(teams.some(t=>(t.members||[]).includes(email)))return res.status(400).json({error:'Uporabnik je član ekipe. Najprej ga odstrani iz ekipe.'});
  delete users[email];
  saveUsers();
  res.status(204).end();
});

// ---- PROJECTS ----
function projectState(project){
  const status=(project.status||project.state||'').toLowerCase();
  if(project.completed||project.done||['done','completed','zaključen'].includes(status))return 'done';
  if(project.paused||project.onHold||['paused','pavziran'].includes(status))return 'paused';
  return 'active';
}
app.get("/projects", authRequired, (req,res)=>{
  if(isTvOnly(req.user)){
    let rows=projects.filter(p=>p&&p.locked!==true);
    if(req.query.state&&req.query.state!=='all')rows=rows.filter(p=>projectState(p)===req.query.state);
    const order={active:0,paused:1,done:2};
    rows.sort((a,b)=>order[projectState(a)]-order[projectState(b)]);
    return require('./paging').send(req,res,rows.map(tvProject));
  }
  let rows=projects.filter(p=>p.locked!==true||canAccessLockedProject(req.user,p.id)).map(p=>({...p,myTeam:teamAccess.isMyTeamProject(req.user,p.id),teamIds:teamAccess.projectTeamIds(p.id)}));
  if(req.query.state&&req.query.state!=='all')rows=rows.filter(p=>projectState(p)===req.query.state);
  const order={active:0,paused:1,done:2};
  rows.sort((a,b)=>order[projectState(a)]-order[projectState(b)]);
  require('./paging').send(req,res,rows);
});

app.post("/projects", authRequired, requireRole(["Owner", "CEO"]), createOnce, (req, res) => {
  thumbnails.stripClientThumbs(req.body);
  const name = String(req.body?.name || "").trim();
  const address = String(req.body?.address || "").trim();
  if (!name) return res.status(400).json({ error: "Manjka name" });
  let planning;
  try { planning = teamPlan.takePlanning(req.body || {}); }
  catch (e) { return res.status(400).json({ error: e.code || "INVALID_PLAN", code: e.code || "INVALID_PLAN" }); }

  const proj = {
    id: crypto.randomUUID(),
    name,
    address: address || "",
    locked: false,
    paused: false,
    status: "active",  
    done: false,
    objects: [],
    ...planning
  };

  projects.push(proj);
  saveProjects();
  res.status(201).json(proj);
});


function updateProject(req, res) {
  thumbnails.stripClientThumbs(req.body);
  const id = req.params.id;
  const i = projects.findIndex(p => p.id === id);
  if (i === -1) return res.status(404).json({ error: "Ni projekta" });
  let planning;
  try { planning = teamPlan.takePlanning(req.body || {}); }
  catch (e) { return res.status(400).json({ error: e.code || "INVALID_PLAN", code: e.code || "INVALID_PLAN" }); }

  const { name, address, locked, paused, status, done, objects } = req.body || {};
  const p = projects[i];

  if (typeof name === "string")    p.name    = name.trim();
  if (typeof address === "string") p.address = address.trim();
  if (typeof locked !== "undefined") p.locked = !!locked;

  // NOVO: pavza / status / done
  if (typeof paused !== "undefined") p.paused = !!paused;
  if (typeof status === "string")    p.status = status;
  if (typeof done !== "undefined")   p.done   = !!done;
  // Keep current and legacy status flags consistent when closing or reopening.
  if (typeof done === 'boolean') {
    p.done = done;
    p.completed = done;
    p.paused = !done && paused === true;
    p.onHold = false;
    p.status = done ? 'done' : p.paused ? 'paused' : 'active';
    p.state = p.status;
    p.completedAt = done ? (p.completedAt || new Date().toISOString()) : null;
  }
  if (Array.isArray(objects)) {
    p.objects = objects.map(o => ({ id: String(o?.id || crypto.randomUUID()), name: String(o?.name || "").trim() })).filter(o => o.name);
  }
  Object.assign(p, planning);

  saveProjects();
  res.json(p);
}
app.patch("/projects/:id", authRequired, requireRole(["Owner", "CEO"]), updateProject);
app.put("/projects/:id", authRequired, requireRole(["Owner", "CEO"]), updateProject);

app.delete("/projects/:id", authRequired, requireRole(["Owner", "CEO"]), (req, res) => {
  const id = req.params.id;
  const before = projects.length;
  projects = projects.filter(p => p.id !== id);
  if (projects.length === before) return res.status(404).json({ error: "Ni projekta" });
  saveProjects();
  res.status(204).end();
});

// Virtual folders are derived from type/extension only. Nothing is written back to project.files.
const PHOTO_FOLDER_EXT=new Set(['.jpg','.jpeg','.png','.webp','.heic','.gif','.mp4','.mov']);
const PLAN_FOLDER_EXT=new Set(['.dwg','.dxf']);
const THUMB_NAME=/^[0-9a-f-]{36}\.webp$/i;
function itemExtension(item){
  for(const raw of [item?.originalName,item?.filename,item?.name,item?.url]){
    if(typeof raw!=='string'||!raw)continue;
    const ext=path.extname(raw.split('?')[0].split('#')[0]).toLowerCase();
    if(ext)return ext;
  }
  return '';
}
function virtualFolder(item){
  const ext=itemExtension(item);
  if(PLAN_FOLDER_EXT.has(ext))return 'Načrti';
  const type=String(item?.type||item?.mime||'').toLowerCase().split(';')[0].trim();
  if(type.startsWith('image/')||type.startsWith('video/')||PHOTO_FOLDER_EXT.has(ext))return 'Fotografije';
  return 'Dokumenti';
}
function safeProjectSegment(value){
  const id=String(value||'');
  if(!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id))return '';
  return id;
}
function safeStoredFilename(value){
  const name=String(value||'');
  if(!name||name!==path.basename(name)||name.includes('..')||name.startsWith('.'))return '';
  if(!/^[A-Za-z0-9][A-Za-z0-9._-]{0,180}$/.test(name))return '';
  return name;
}
function projectDisplayName(raw){
  let base=uploadPolicy.decodeUploadFilename(raw);
  if(!base)return 'datoteka';
  if(base.length>180){
    const ext=path.posix.extname(base).slice(0,16);
    base=(base.slice(0,Math.max(1,180-ext.length))+ext).slice(0,180);
  }
  return base||'datoteka';
}
function presentProjectFile(file){
  const item={...file,folder:virtualFolder(file)};
  if(typeof item.originalName==='string'&&item.originalName)item.originalName=projectDisplayName(item.originalName);
  if(typeof item.name==='string'&&item.name)item.name=projectDisplayName(item.name);
  return item;
}
function ljubljanaDay(ts){
  const n=Number(ts);
  if(!Number.isFinite(n)||n<=0)return '';
  return new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Ljubljana',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(n));
}
function exportPeriod(req){
  const from=ljubljanaDay(req.query.from);
  const to=ljubljanaDay(req.query.to);
  if(from&&to&&from!==to)return from+'_'+to;
  return from||to||'';
}
function exportNameParts(req,singular,plural){
  const project=req.query.projectId?(projects.find(p=>p.id===String(req.query.projectId))?.name||''):'';
  const person=req.query.email?(users[String(req.query.email)]?.name||String(req.query.email)):'';
  return [project?singular:plural,project,person,exportPeriod(req)];
}
function setExportDisposition(res,parts,ext){
  const filename=uploadPolicy.exportFilename(parts,ext);
  res.setHeader('Content-Disposition',uploadPolicy.contentDisposition(filename));
  return filename;
}
function resolveProjectStoredFile(projectId, filename){
  const id=safeProjectSegment(projectId);
  const name=safeStoredFilename(filename);
  if(!id||!name)return null;
  const root=path.resolve(P.projUploads);
  const dir=path.resolve(root,id);
  const file=path.resolve(dir,name);
  if(!insideDirectory(root,dir)||!insideDirectory(dir,file)||path.basename(file)!==name)return null;
  return file;
}
function projectUploadDir(projectId){
  const id=safeProjectSegment(projectId);
  if(!id||!getProjectById(id))return null;
  const root=path.resolve(P.projUploads);
  const dir=path.resolve(root,id);
  if(!insideDirectory(root,dir))return null;
  return dir;
}
const PROJECT_UPLOAD_ERRORS={
  UPLOAD_TYPE_DENIED:'Ta vrsta datoteke ni dovoljena. Dovoljene so fotografije, načrti DWG/DXF, PDF in Office dokumenti.',
  UPLOAD_TOO_LARGE:'Datoteka je prevelika. Največja dovoljena velikost je 50 MB.'
};
function projectUploadMessages(req,res,next){
  const send=res.json.bind(res);
  res.json=body=>{
    const code=body&&typeof body==='object'&&!Array.isArray(body)?body.error:'';
    if(PROJECT_UPLOAD_ERRORS[code])return send({error:PROJECT_UPLOAD_ERRORS[code],code});
    return send(body);
  };
  next();
}
function ensureProjectUploadTarget(req,res,next){
  if(!projectUploadDir(req.params.id))return res.status(404).json({error:'Ni projekta'});
  next();
}
function mediaIdOf(ph){
  if(ph&&ph.id!=null&&String(ph.id)!=='')return String(ph.id);
  if(typeof ph?.url!=='string')return '';
  return crypto.createHash('sha256').update(ph.url).digest('hex').slice(0,32);
}
function insideDirectory(root,file){
  const base=path.resolve(root);
  const resolved=path.resolve(file);
  const prefix=base.endsWith(path.sep)?base:base+path.sep;
  return resolved.startsWith(prefix);
}
function forbiddenUploadSegment(segment){
  const name=String(segment||'').toLowerCase();
  return name.startsWith('finance')||name==='incoming'||name==='generated';
}
function resolveJournalUpload(raw){
  if(typeof raw!=='string'||!raw.startsWith('/uploads/'))return null;
  const value=raw.split('?')[0].split('#')[0];
  if(value.includes('\\')||value.includes('\0'))return null;
  let decoded;
  try{decoded=decodeURIComponent(value);}catch{return null;}
  if(decoded.includes('\\')||decoded.includes('\0')||decoded.includes('..'))return null;
  let again;
  try{again=decodeURIComponent(decoded);}catch{return null;}
  if(again!==decoded||again.includes('\0')||again.includes('..')||again.includes('\\'))return null;
  const normalized=path.posix.normalize(decoded);
  if(!normalized.startsWith('/uploads/')||normalized.includes('..')||normalized.includes('\\')||normalized.includes('\0'))return null;
  const relative=normalized.slice('/uploads/'.length).replace(/^\/+/,'');
  if(!relative||relative.endsWith('/'))return null;
  const segments=relative.split('/');
  if(segments.some(seg=>!seg||seg==='.'||seg==='..'||forbiddenUploadSegment(seg)))return null;
  const root=path.resolve(path.join(DATA_DIR,'uploads'));
  const resolved=path.resolve(root,...segments);
  if(!insideDirectory(root,resolved))return null;
  const fromRoot=path.relative(root,resolved);
  if(!fromRoot||fromRoot.startsWith('..')||path.isAbsolute(fromRoot)||fromRoot.includes('\0')||fromRoot.split(path.sep).some(forbiddenUploadSegment))return null;
  return resolved;
}
function resolveJournalThumb(thumb){
  if(typeof thumb!=='string'||thumb.includes('/')||thumb.includes('\\')||thumb.includes('\0')||thumb.includes('..'))return null;
  if(path.basename(thumb)!==thumb||!THUMB_NAME.test(thumb))return null;
  const root=path.resolve(path.join(DATA_DIR,'uploads-thumbs'));
  const resolved=path.resolve(root,thumb);
  if(!insideDirectory(root,resolved)||path.basename(resolved)!==thumb)return null;
  return resolved;
}
function regularFile(file){
  try{return !!file&&fs.statSync(file).isFile();}catch{return false;}
}
function projectMediaMatches(projectId,mid){
  const matches=[];
  for(const job of jobs){
    if(job.projectId!==projectId||!Array.isArray(job.photos))continue;
    for(const ph of job.photos){
      if(ph&&typeof ph==='object'&&mediaIdOf(ph)===mid)matches.push({job,ph});
    }
  }
  return matches;
}
function openProjectMedia(req,res){
  const matches=projectMediaMatches(req.params.id,String(req.params.mid||''));
  if(!matches.length){res.status(404).json({error:'Ni medija'});return null;}
  const allowed=matches.find(item=>teamAccess.journal(req.user,item.job));
  if(!allowed){res.status(403).json({error:'Ni dovoljenja.'});return null;}
  return allowed.ph;
}
function sendProjectFile(res,file,{webp=false,downloadName=''}={}){
  res.set('X-Content-Type-Options','nosniff');
  if(webp)res.type('image/webp');
  else uploadPolicy.applyDownloadHeaders(res,file,downloadName);
  res.sendFile(file,err=>{if(err&&!res.headersSent)res.status(404).json({error:'Ni datoteke'});});
}

// MEDIA (slike/video) iz dnevnikov po projektu
app.get("/projects/:id/media", authRequired, (req, res) => {
  const id = req.params.id;
  const list = jobs
    .filter(j => j.projectId === id&&teamAccess.journal(req.user,j))
    .flatMap(j => Array.isArray(j.photos) ? j.photos.map(ph => ({ ...ph, __jts: j.ts, __jmail: j.email })) : [])
    .filter(ph => typeof ph?.url === "string" && (((ph.type || ph.mime || "").startsWith("image/")) || ((ph.type || ph.mime || "").startsWith("video/"))))
    .map(ph => {
      const mid=mediaIdOf(ph);
      return {
        id: mid,
        url: ph.url,
        type: ph.type || ph.mime || "image/*",
        ts: ph.ts || ph.__jts || Date.now(),
        by: ph.by || ph.__jmail || "",
        ...(ph.name || ph.originalName ? { name: projectDisplayName(ph.name || ph.originalName) } : {}),
        thumbUrl: `/projects/${encodeURIComponent(id)}/media/${encodeURIComponent(mid)}/thumb`,
        fullUrl: `/projects/${encodeURIComponent(id)}/media/${encodeURIComponent(mid)}`,
        folder: virtualFolder(ph)
      };
    })
    .sort((a,b) => b.ts - a.ts);
  require('./paging').send(req,res,list);
});

app.get("/projects/:id/media/:mid/thumb", authRequired, (req, res) => {
  const ph=openProjectMedia(req,res);
  if(!ph)return;
  const file=resolveJournalThumb(ph.thumb);
  if(!regularFile(file))return res.status(404).json({error:'Ni sličice'});
  sendProjectFile(res,file,{webp:true});
});

app.get("/projects/:id/media/:mid", authRequired, (req, res) => {
  const ph=openProjectMedia(req,res);
  if(!ph)return;
  const file=resolveJournalUpload(ph.url);
  if(!regularFile(file))return res.status(404).json({error:'Ni datoteke'});
  let checked;
  try{checked=uploadPolicy.checkUpload({originalname:path.basename(file),path:file});}
  catch{return res.status(404).json({error:'Ni datoteke'});}
  if(!checked.ok)return res.status(403).json({error:'UPLOAD_TYPE_DENIED'});
  const named=ph.name||ph.originalName;
  sendProjectFile(res,file,{downloadName:named?projectDisplayName(named):''});
});

function getProjectById(id){ return projects.find(p=>p.id===id); }
function ensureProjFilesArray(p){ if(!Array.isArray(p.files)) p.files = []; }

// SEZNAM datotek projekta
app.get("/projects/:id/files", authRequired, (req, res) => {
  const p = getProjectById(req.params.id);
  if(!p) return res.status(404).json({ error: "Ni projekta" });
  ensureProjFilesArray(p);
  require('./paging').send(req,res,p.files.map(presentProjectFile));
});

app.get("/projects/:id/files/:fid", authRequired, (req, res) => {
  const id = safeProjectSegment(req.params.id);
  const p = id && getProjectById(id);
  if(!p) return res.status(404).json({ error: "Ni projekta" });
  ensureProjFilesArray(p);
  const meta = p.files.find(f => f && String(f.id) === String(req.params.fid));
  if(!meta) return res.status(404).json({ error: "Ni datoteke" });
  const file = resolveProjectStoredFile(id, meta.filename);
  if(!regularFile(file)) return res.status(404).json({ error: "Ni datoteke" });
  const named=meta.originalName||meta.name;
  sendProjectFile(res, file, { downloadName: named ? projectDisplayName(named) : '' });
});

// UPLOAD (managerji in računovodstvo). S1 checkUpload runs inside projUpload.
// Detached from the Postgres request lock (same as /upload): busboy and sharp drop
// AsyncLocalStorage, and Express 4 does not catch the rejection from saveProjects().
app.post("/projects/:id/files", authRequired, requireRole(["Owner","CEO","vodja","racunovodja","računovodja"]), denyOtherTeamProjectFile, ensureProjectUploadTarget, projectUploadMessages, projUpload.array("file", 20), async (req, res) => {
  try {
    const id = safeProjectSegment(req.params.id);
    const p = id && getProjectById(id);
    if(!p) return res.status(404).json({ error: "Ni projekta" });

    const prepared = [];
    for (const f of req.files || []) {
      const stored = safeStoredFilename(f.filename);
      const filePath = resolveProjectStoredFile(id, stored);
      if(!stored || !regularFile(filePath)) continue;
      const url = `/uploads/projects/${id}/${stored}`;
      const meta = { id: crypto.randomUUID(), filename: stored, originalName: projectDisplayName(f.originalname), type: f.mimetype, size: f.size, url, by: req.user.email, ts: Date.now() };
      try {
        const generated = await thumbnails.createThumbnail(f.path, DATA_DIR);
        if (generated?.thumb) meta.thumb = generated.thumb;
      } catch {}
      prepared.push(meta);
    }
    if(!prepared.length) return res.status(400).json({ error: "Izberite datoteko za nalaganje." });
    const items = await durable.mutate(() => {
      const project = getProjectById(id);
      if(!project) {
        const missing = new Error("Ni projekta");
        missing.statusCode = 404;
        throw missing;
      }
      ensureProjFilesArray(project);
      const saved = [];
      for (const meta of prepared) {
        project.files.push(meta);
        saved.push({ ...meta, folder: virtualFolder(meta) });
      }
      saveProjects();
      return saved;
    });
    res.status(201).json(items);
  } catch (err) {
    if (res.headersSent) return;
    if (Number(err && err.statusCode) === 404) return res.status(404).json({ error: "Ni projekta" });
    console.error("POST /projects/:id/files error:", err);
    res.status(500).json({ error: "Nalaganje ni uspelo." });
  }
});

// DELETE file (managerji)
app.delete("/projects/:id/files/:fid", authRequired, requireRole(["Owner","CEO","vodja"]), denyOtherTeamWrite, (req, res) => {
  const id = safeProjectSegment(req.params.id);
  const p = id && getProjectById(id);
  if(!p) return res.status(404).json({ error: "Ni projekta" });
  ensureProjFilesArray(p);

  const i = p.files.findIndex(f => f && String(f.id) === String(req.params.fid));
  if(i === -1) return res.status(404).json({ error: "Ni datoteke" });

  const filePath = resolveProjectStoredFile(id, p.files[i].filename);
  try { if (regularFile(filePath)) fs.unlinkSync(filePath); } catch {}
  p.files.splice(i,1);
  saveProjects();
  res.status(204).end();
});


// ---- ToDo ----
app.get("/projects/:id/todos", authRequired, (req, res) => {
  const pid = req.params.id;
  const now = Date.now();
  const threeMonthsMs = 90 * 24 * 60 * 60 * 1000;

  // pobriĹˇi ToDo-je, ki so oznaÄŤeni kot done > 3 mesece
  let changed = false;
  todos = todos.filter(t => {
    if (!t.done || !t.doneAt) return true;
    if (now - t.doneAt < threeMonthsMs) return true;
    changed = true;
    return false;
  });
  if (changed) saveTodos();

  const list = todos.filter(t => t.projectId === pid);

let visible;

if (isOwnerOrCEO(req.user)) {
  visible = list; // vidi vse
} else if (hasAccountantRole(req.user)) {
  visible = list.filter(t => t.audience === "accountant");
} else {
  visible = list.filter(t => t.audience === "workers");
}

if(req.query.summary==='1')return res.json({total:visible.length,done:visible.filter(t=>t.done).length});let sorted=visible.filter(t=>!req.query.open||!t.done).filter(t=>!req.query.objectId||!t.objectId||t.objectId===req.query.objectId).sort((a,b)=>Number(a.done)-Number(b.done)||require('../web/task-priority').rank(require('../web/task-priority').effective(a))-require('../web/task-priority').rank(require('../web/task-priority').effective(b))||a.ts-b.ts);require('./paging').send(req,res,sorted);
});

app.post("/projects/:id/todos", authRequired, denyOtherTeamWrite, createOnce, (req, res) => {
  const text = String(req.body?.text || "").trim();
  if (!text) return res.status(400).json({ error: "Manjka text" });
  const objectId=String(req.body.objectId||'');if(!projects.some(p=>p.id===req.params.id&&(!objectId||(p.objects||[]).some(o=>o.id===objectId))))return res.status(400).json({error:'Izberi veljaven projekt in objekt.'});

  let audience = "workers"; // default

  if (isOwnerOrCEO(req.user)) {
    // Owner/CEO lahko izbira
    if (["workers", "accountant"].includes(req.body?.audience)) {
      audience = req.body.audience;
    }
  } else if (hasAccountantRole(req.user)) {
    audience = "accountant";
  } else {
    audience = "workers";
  }

  const item = {
    id: crypto.randomUUID(),
    projectId: req.params.id,
    objectId,
    text,
    audience,
    done: false,
    ts: Date.now(),
    by: req.user.email,
    due: null,
    priority: normalizePriority(req.body?.priority),
    doneAt: null
  };

  todos.push(item);
  saveTodos();
  res.status(201).json(item);
});


app.patch("/projects/:id/todos/:tid", authRequired, (req,res)=>{
  const i = todos.findIndex(t=>t.id===req.params.tid && t.projectId===req.params.id);
  if(i===-1) return res.status(404).json({ error:"Ni naloge" });
  if(otherTeamProject(req.user, req.params.id)){
    const body=req.body||{};
    if(Object.keys(body).some(key=>!TODO_COMPLETION_FIELDS.has(key)))return res.status(403).json({error:'Ni dovoljenja.'});
    const done=completionFlag(body);
    const reopenError=todoPolicy.transitionError(todos[i],done,Date.now(),req.user);
    if(reopenError)return res.status(403).json({error:reopenError,code:'TODO_REOPEN_WINDOW_CLOSED'});
    if(typeof done==='boolean')todoPolicy.setDone(todos[i],done,Date.now(),req.user);
    saveTodos();
    return res.json(todos[i]);
  }
  if(typeof req.body?.text==='string'&&!req.body.text.trim())return res.status(400).json({error:'Vnesi besedilo naloge.'});
  if(!todoPolicy.canEdit(req.user)&&Object.keys(req.body||{}).some(key=>key!=='done'))return res.status(403).json({error:'Študent ne more urejati To-Do nalog.'});
  const reopenError=todoPolicy.transitionError(todos[i],req.body?.done,Date.now(),req.user);
  if(reopenError)return res.status(403).json({error:reopenError,code:'TODO_REOPEN_WINDOW_CLOSED'});
  if(req.body.objectId!==undefined){if(!hasManagerRole(req.user))return res.status(403).json({error:'Objekt naloge določi vodja.'});const objectId=String(req.body.objectId||'');if(!projects.some(p=>p.id===req.params.id&&(!objectId||(p.objects||[]).some(o=>o.id===objectId))))return res.status(400).json({error:'Objekt ne pripada projektu.'});todos[i].objectId=objectId;}

  const { text, done } = req.body || {};
  if (typeof text === "string") todos[i].text = text.trim();
  if (typeof done === "boolean") {
    todoPolicy.setDone(todos[i],done,Date.now(),req.user);
  }
  if (req.body?.due)      todos[i].due      = new Date(req.body.due).getTime();
  if (typeof req.body?.priority !== "undefined") todos[i].priority = normalizePriority(req.body.priority);

  saveTodos();
  res.json(todos[i]);
});

app.delete("/projects/:id/todos/:tid", authRequired, requireRole(["Owner","CEO","vodja"]), denyOtherTeamWrite, (req,res)=>{
  const before = todos.length;
  todos = todos.filter(t=>!(t.id===req.params.tid && t.projectId===req.params.id));
  if(before===todos.length) return res.status(404).json({ error:"Ni naloge" });
  saveTodos();
  res.status(204).end();
});



// ---- MATERIALS (katalog + inventar) ----

// ---- NFC pending material events ----
function ensureNfcPendingShape(ev){
  return {
    id: ev?.id || crypto.randomUUID(),
    materialId: String(ev?.materialId || ""),
    userEmail: String(ev?.userEmail || "").toLowerCase(),
    ts: Number(ev?.ts || Date.now()),
    status: ev?.status === "confirmed" || ev?.status === "cancelled" ? ev.status : "pending",
    confirmedAt: ev?.confirmedAt || null,
    cancelledAt: ev?.cancelledAt || null,
  };
}

function getPendingNfcEventsForUser(email){
  const userEmail = String(email || "").toLowerCase();
  materialNfcPending = (materialNfcPending || []).map(ensureNfcPendingShape);
  return materialNfcPending.filter(ev => ev.userEmail === userEmail && ev.status === "pending");
}

function nfcEventWithMaterial(ev){
  const material = findMaterialById(ev.materialId);
  return { ...ev, material: material ? materialView(material) : null };
}

// NOTE: endpoint /materials ostane zaradi obstojeÄŤega kataloga v dnevnikih.
app.get("/materials", authRequired, (req, res) => {
  // ohrani nazaj kompatibilnost, hkrati pa zagotovi polja za inventar
  const list = materials.map(materialView);
  const q=String(req.query.q||'').toLowerCase();require('./paging').send(req,res,require('./material-usage').rank(list,materialTx,jobs).filter(m=>!q||String(m.name||'').toLowerCase().includes(q)));
});

// obstojeÄŤi katalog upsert (za datalist pri dnevnikih)
const materialManage=(req,res,next)=>materialPermissions(req.user).manage?next():res.status(403).json({error:'Katalog materiala ureja vodja ali skrbnik.'});
const materialMove=(req,res,next)=>materialPermissions(req.user).move?next():res.status(403).json({error:'Ni dovoljenja za spreminjanje zaloge.'});
app.post("/materials", authRequired, materialManage, (req, res) => {
  const name = String(req.body?.name || "").trim();
  const uom = String(req.body?.uom || "kos").trim();
  const category = String(req.body?.category || "").trim();
  if (!name) return res.status(400).json({ error: "Manjka 'name'." });
  const existing=findMaterialByName(name);
  if(existing&&req.body.uom&&require('./item-identity').unitKey(existing.uom)!==require('./item-identity').unitKey(uom))
    return res.status(409).json({error:'Artikel že obstaja z drugo enoto. Preveri zalogo in mersko enoto.'});
  const m = upsertMaterialCore({ name, uom, ...(category ? { category } : {}) });
  res.status(201).json(m);
});

// manager-only: seznam inventarja (+ filtri)
app.get("/materials/stock", authRequired, (req, res) => {
  const category = String(req.query.category || "").trim();
  const q = String(req.query.q || "").trim().toLowerCase();
  const inventory = materials.map(materialView);
  let list = inventory;
  if (category) list = list.filter(m => String(m.category || "").toLowerCase() === category.toLowerCase());
  if (q) list = list.filter(m => String(m.name || "").toLowerCase().includes(q));
  const selectedIds=new Set(list.map(m=>m.id));
  const materialUsage=require('./material-usage');
  list = materialUsage.sortStock(materialUsage.rank(inventory,materialTx,jobs).filter(m=>selectedIds.has(m.id)));
  require('./paging').send(req,res,list,{categories:[...new Set(materials.map(m=>m.category||'Ostalo'))]});
});

// Inventory counts are allowed for operational roles and recorded in the stock ledger.
const inventoryAccess=(req,res,next)=>inventoryPermission(req.user)&&!isTvOnly(req.user)?next():res.status(403).json({error:'Ni dovoljenja za inventuro.'});
app.get('/materials/inventory',authRequired,inventoryAccess,(req,res)=>{
  res.json(materials.map(m=>({id:m.id,name:m.name,uom:m.uom,category:m.category,qty:Number(m.qty||0)})).sort((a,b)=>a.name.localeCompare(b.name,'sl')));
});
app.post('/materials/inventory',authRequired,inventoryAccess,(req,res)=>{
  const rows=req.body?.rows;if(req.body?.confirmed!==true||!Array.isArray(rows)||!rows.length||rows.length>500||new Set(rows.map(r=>r.id)).size!==rows.length)return res.status(400).json({error:'Izberi in potrdi od 1 do 500 preštetih artiklov.'});
  const changes=[];for(const row of rows){const m=materials.find(x=>x.id===row.id);if(!m||typeof row.counted!=='number'||!Number.isFinite(row.counted)||row.counted<0||typeof row.expectedQty!=='number'||Number(m.qty||0)!==row.expectedQty)return res.status(409).json({error:'Zaloga ali artikel se je spremenil oziroma količina ni veljavna. Ponovno odpri inventuro.'});changes.push({m,counted:row.counted});}
  const batchId=crypto.randomUUID();for(const {m,counted}of changes){const delta=counted-Number(m.qty||0);applyQtyDelta(m,delta,{type:'inventory',by:req.user.email,reason:'Potrjena inventura',source:{type:'inventory',batchId}});}
  res.json({checked:changes.length,batchId});
});

// manager-only: dodaj zalogo ("Novi material" / prihod)
app.post("/materials/in", authRequired, materialMove, (req, res) => {
  const category = String(req.body?.category || "Ostalo").trim() || "Ostalo";
  const name = String(req.body?.name || "").trim();
  const uom  = String(req.body?.uom || "kos").trim() || "kos";
  const qty  = toNum(req.body?.qty);
  if (!name) return res.status(400).json({ error: "Manjka ime materiala" });
  if (qty <= 0) return res.status(400).json({ error: "KoliÄŤina mora biti > 0" });

  const existing=findMaterialByName(name);
  if(!materialPermissions(req.user).manage&&!existing)return res.status(403).json({error:'Nov artikel doda vodja. Za vračilo izberi obstoječi material.'});
  const m = existing || upsertMaterialCore({ category, name, uom });
  applyQtyDelta(m, qty, { type: "in", by: req.user.email, reason: materialPermissions(req.user).manage?'Prihod / dodajanje zaloge':'Vračilo v skladišče',source:{type:'manual'} });
  syncCatalogFromLegacy(false);
  res.status(201).json(m);
});

// manager-only: odstrani zalogo (NE briĹˇe materiala)
app.post("/materials/out", authRequired, materialMove, (req, res) => {
  const id   = String(req.body?.id || "").trim();
  const name = String(req.body?.name || "").trim();
  const qty  = toNum(req.body?.qty);
  const reason = String(req.body?.reason || "").trim();
  if (qty <= 0) return res.status(400).json({ error: "KoliÄŤina mora biti > 0" });

  const m = id ? findMaterialById(id) : (name ? findMaterialByName(name) : null);
  if (!m) return res.status(404).json({ error: "Material ni najden" });

  if(qty>toNum(m.qty))return res.status(400).json({error:'Ni dovolj zaloge. Na voljo: '+m.qty+' '+m.uom});
  applyQtyDelta(m, -qty, { type: "out", by: req.user.email, reason: reason || "Odpis / poraba" });
  res.status(201).json(m);
});


// Preparing a new label is a separate permission from scanning one in the field.
app.get('/materials/:id/nfc',authRequired,requireRole(['Owner','CEO']),(req,res)=>{
  const material=findMaterialById(req.params.id);if(!material)return res.status(404).json({error:'Material ni najden.'});
  const origin=normalizedOrigin(process.env.PUBLIC_URL||process.env.RENDER_EXTERNAL_URL||req.protocol+'://'+req.get('host'));
  if(!origin||(PRODUCTION&&!origin.startsWith('https://')))return res.status(400).json({error:'Za NFC nastavi PUBLIC_URL na javni HTTPS naslov aplikacije.'});
  res.json({materialId:material.id,name:material.name,url:origin+'/nfc/material/'+encodeURIComponent(material.id)});
});
app.post("/materials/nfc/scan", authRequired, materialMove, (req, res) => {
  const materialId = String(req.body?.materialId || "").trim();
  if (!materialId) return res.status(400).json({ error: "Manjka materialId" });
  const material = findMaterialById(materialId);
  if (!material) return res.status(404).json({ error: "Material ni najden" });

  const userEmail = String(req.user.email || "").toLowerCase();
  materialNfcPending = (materialNfcPending || []).map(ensureNfcPendingShape);
  const existing = materialNfcPending.find(ev => ev.userEmail === userEmail && ev.materialId === materialId && ev.status === "pending");
  if (existing) return res.json(nfcEventWithMaterial(existing));

  const ev = ensureNfcPendingShape({ id: crypto.randomUUID(), materialId, userEmail, ts: Date.now(), status: "pending" });
  materialNfcPending.push(ev);
  saveMaterialNfcPending();
  res.status(201).json(nfcEventWithMaterial(ev));
});

app.get("/materials/nfc/pending", authRequired, (req, res) => {
  res.json(getPendingNfcEventsForUser(req.user.email).map(nfcEventWithMaterial).filter(ev => ev.material));
});

app.post("/materials/nfc/confirm", authRequired, materialMove, (req, res) => {
  const pendingId = String(req.body?.pendingId || "").trim();
  const qty = toNum(req.body?.qty);
  const cancel = req.body?.cancel === true;
  if (!pendingId) return res.status(400).json({ error: "Manjka pendingId" });

  materialNfcPending = (materialNfcPending || []).map(ensureNfcPendingShape);
  const ev = materialNfcPending.find(x => x.id === pendingId);
  if (!ev || ev.status !== "pending") return res.status(404).json({ error: "Pending NFC dogodek ni najden" });
  if (ev.userEmail !== String(req.user.email || "").toLowerCase()) return res.status(403).json({ error: "Ni dovoljenja" });

  if (cancel) {
    ev.status = "cancelled";
    ev.cancelledAt = Date.now();
    saveMaterialNfcPending();
    return res.json({ success: true, event: nfcEventWithMaterial(ev) });
  }

  if (qty <= 0) return res.status(400).json({ error: "KoliÄŤina mora biti > 0" });
  const material = findMaterialById(ev.materialId);
  if (!material) return res.status(404).json({ error: "Material ni najden" });

  if(qty>toNum(material.qty))return res.status(400).json({error:'Ni dovolj zaloge.'});
  const updated = applyQtyDelta(material, -qty, {
    type: "out",
    by: req.user.email,
    reason: String(req.body?.reason || "").trim() || "NFC odvzem",
    source: { type: "nfc", pendingId: ev.id },
  });

  ev.status = "confirmed";
  ev.confirmedAt = Date.now();
  saveMaterialNfcPending();
  res.json({ success: true, event: nfcEventWithMaterial(ev), material: updated });
});

// manager-only: uredi material (vse)
app.patch("/materials/:id", authRequired, materialManage, (req, res) => {
  const id = String(req.params.id || "");
  const m = findMaterialById(id);
  if (!m) return res.status(404).json({ error: "Material ni najden" });
  const unitKey=require('./item-identity').unitKey;
  if(req.body?.uom!=null&&unitKey(m.uom)!==unitKey(req.body.uom)&&
     (Number(m.qty)!==0||materialTx.some(tx=>tx.materialId===m.id)||jobs.some(j=>j.materials?.some(r=>r.id===m.id||r.materialId===m.id))))
    return res.status(409).json({error:'Artikel je v uporabi. Za drugo mersko enoto ustvari svoj artikel.'});
  if(req.body?.qty!==undefined&&(!require('./review-core').numeric(req.body.qty)||!Number.isFinite(Number(req.body.qty))||Number(req.body.qty)<0))return res.status(400).json({error:'Stanje zaloge mora biti veljavna nenegativna številka.'});
  if(req.body?.price!==undefined&&(!Number.isFinite(parseMoneySI(req.body.price))||parseMoneySI(req.body.price)<0))return res.status(400).json({error:'Neveljavna cena materiala.'});

  ensureMaterialShape(m);
  const beforeQty = toNum(m.qty);

  if (typeof req.body?.category === "string") m.category = req.body.category.trim() || "Ostalo";
  if (typeof req.body?.name === "string" && req.body.name.trim()) m.name = req.body.name.trim();
  if (typeof req.body?.uom === "string" && req.body.uom.trim()) m.uom = req.body.uom.trim();

  // NOVO: cena materiala (EUR) za finance modul
  if (typeof req.body?.price !== "undefined") {
    const p = parseMoneySI(req.body.price);if(!Number.isFinite(p)||p<0)return res.status(400).json({error:'Neveljavna cena materiala.'});
    m.price = (p === 0 && String(req.body.price).trim()==="") ? null : p;
    finMaterialPrices.byId[m.id]=m.price;saveFinMaterialPrices();
  }

  if (typeof req.body?.qty !== "undefined") {
    const newQty = toNum(req.body.qty);
    const delta = newQty - beforeQty;
    if (Math.abs(delta) > 1e-12) applyQtyDelta(m, delta, { type: "edit", by: req.user.email, reason: "Urejanje zaloge" });
  }

  // lastFullQty je namenoma samo za "baseline" (zadnja polna cifra)
  if (typeof req.body?.lastFullQty !== "undefined") {
    m.lastFullQty = Math.max(0, toNum(req.body.lastFullQty));
  }

  m.updatedAt = Date.now();
  saveMaterials();
  syncCatalogFromLegacy(true,m.id);
  res.json(m);
});

app.delete("/materials/:id", authRequired, materialManage, (req,res)=>{
  const id = String(req.params.id || "");
  const before = materials.length;
  materials = (materials||[]).filter(m => String(m.id) !== id);
  if(materials.length === before) return res.status(404).json({ error: "Material ni najden" });
  saveMaterials();
  res.status(204).end();
});



// manager-only: transakcije
app.get("/materials/tx", authRequired, materialManage, (req, res) => {
  const materialId = String(req.query.materialId || "").trim();
  const limit = Math.max(1, Math.min(500, Number(req.query.limit || 200)));
  let list = Array.isArray(materialTx) ? materialTx.slice() : [];
  if (materialId) list = list.filter(t => String(t.materialId) === materialId);
  list = list.sort((a,b)=> b.ts - a.ts).slice(0, limit);
  res.json(list);
});

// alerts: vidno vsem (badge po appu)
app.get("/materials/alerts", authRequired, (req, res) => {
  res.json(computeLowAlerts());
});

// ---- PRESENCE ----
app.post("/presence", authRequired, (req, res) => {
  const { type, projectId, ts } = req.body || {};
  const ok = ["in", "out", "break-start", "break-end"];
  if (!ok.includes(type)) return res.status(400).json({ error: "Neveljaven type" });
  const email = req.user.email;
  const employee = users[email]?.name || email;
  const item = { id: crypto.randomUUID(), email, employee, projectId: projectId || null, type, ts: ts || req.receivedAt || Date.now() };
  presence.push(item);
  savePresence();
  res.status(201).json(item);
});

app.get("/presence", authRequired, (req, res) => {
  const from = Number(req.query.from || 0);
  const to   = Number(req.query.to   || 32503680000000);
  const email = String(req.query.email || "");
  const projectId = String(req.query.projectId || "");
  const list = presence
    .filter(p=>(hasManagerRole(req.user)||hasAccountantRole(req.user)||p.email===req.user.email)&&(!teamPolicy.leaderRole(req.user)||teamAccess.person(req.user,p.email)))
    .filter(p => !teamPolicy.leaderRole(req.user)||teamAccess.person(req.user,p.email))
    .filter(p => p.ts >= from && p.ts <= to)
    .filter(p => !email || p.email === email)
    .filter(p => !projectId || p.projectId === projectId)
    .sort((a,b) => a.ts - b.ts);
  res.json(list);
});

app.delete("/presence/:id", authRequired, (req, res) => {
  const id = req.params.id;
  const i = presence.findIndex(p => p.id === id);
  if (i === -1) return res.status(404).json({ error: "Ni vnosa" });
  const owner = presence[i].email === req.user.email;
  const admin = (req.user.roles || []).some(r => r === "Owner" || r === "CEO");
  if (!owner && !admin) return res.status(403).json({ error: "Ni dovoljenja" });
  presence.splice(i, 1);
  savePresence();
  res.status(204).end();
});

// ---- REPORTS ----
function computePresenceHours(records){
  const byKey = {};
  for(const r of records){
    const d = new Date(r.ts);
    const date = new Date(d.getFullYear(), d.getMonth(), d.getDate()).toISOString().slice(0,10);
    const key = `${date}|${r.email}|${r.projectId||''}`;
    (byKey[key] ||= []).push(r);
  }

  const byProject = {};
  const byEmployee = {};
  const rows = [];

  for(const [key, arr] of Object.entries(byKey)){
    const [date, email, projectId] = key.split('|');
    const list = arr.slice().sort((a,b)=>a.ts-b.ts);

    let totalMs = 0;
    let inAt = null;
    let breakStart = null;
    let breakMs = 0;

    for(const ev of list){
      if (ev.type === 'in'){
        inAt = ev.ts;
        breakStart = null; breakMs = 0;
      } else if (ev.type === 'break-start' && inAt != null){
        if (breakStart == null) breakStart = ev.ts;
      } else if (ev.type === 'break-end' && inAt != null && breakStart != null){
        breakMs += Math.max(0, ev.ts - breakStart);
        breakStart = null;
      } else if (ev.type === 'out' && inAt != null){
        const span = Math.max(0, ev.ts - inAt);
        const eff = Math.max(0, span - breakMs);
        totalMs += eff;
        inAt = null; breakStart = null; breakMs = 0;
      }
    }

    const hours = Math.round((totalMs/3600000)*100)/100;
    if (hours > 0){
      const pid = projectId || '';
      byProject[pid] = (byProject[pid] || 0) + hours;
      byEmployee[email] = (byEmployee[email] || 0) + hours;
      rows.push({ date, projectId: pid, email, hours });
    }
  }

  return { byProject, byEmployee, rows };
}

function visibleDuplicateConflicts(req,conflicts){
  return conflicts.map(c=>({...c,matches:c.matches.map(({jobId,sourceKey,...match})=>{
    const row=jobs.find(j=>j.id===jobId);
    if(row&&hasManagerRole(req.user)&&teamAccess.journal(req.user,row))return {...match,jobId};
    return {...match,employee:'Drug sodelavec'};
  })}));
}

// ---- JOURNALS EXPORT ----
const ExcelJS = require("exceljs");

// helper: filtriraj dnevnike glede na from/to + projectId/email + role
function filterJobsForExport(req) {
  const from = Number(req.query.from || 0);
  const to   = Number(req.query.to   || Date.now());
  const projectId = String(req.query.projectId || "");
  const email     = String(req.query.email || "");

  const isMgr   = hasManagerRole(req.user);
  const myEmail = req.user.email;

  let list = jobs
    .filter(j => teamAccess.journal(req.user,j))
    .filter(j => j.ts >= from && j.ts <= to)
    .filter(j => !projectId || j.projectId === projectId);

  if (!isMgr) {
    list = list
      .filter(j => j.email === myEmail)
      .filter(j => !isProjectLocked(j.projectId));
  } else if (email) {
    list = list.filter(j => j.email === email);
  }

  // kronoloĹˇko
  return list.sort((a, b) => a.ts - b.ts);
}

// helper: zdruĹľi dnevnike po dnevu
function groupJobsByDay(jobsList) {
  const groups = new Map();

  for (const j of jobsList) {
    const dateKey = new Date(j.ts).toISOString().slice(0, 10);

    let g = groups.get(dateKey);
    if (!g) {
      g = {
        date: dateKey,
        projects: new Set(),
        objects: new Set(),
        employees: new Set(),
        activityLines: new Set(),
        materialLines: new Set(),
        hours: 0
      };
      groups.set(dateKey, g);
    }

    // projekt
    const projName = projects.find(p => p.id === j.projectId)?.name || "";
    const objName = objectNameByIds(j.projectId, j.objectId);
    if (projName) g.projects.add(objName ? `${projName} / ${objName}` : projName);
    if (objName) g.objects.add(objName);

    // zaposleni â€“ ime ÄŤe obstaja, drugaÄŤe email
    const employeeName =
      j.employee || (users[j.email]?.name) || j.email;
    if (employeeName) g.employees.add(employeeName);

    // aktivnosti â€“ vrstica po vrstici, duplikate stran
    const actLines = String(j.activity || "")
      .split(/\r?\n/)
      .map(s => s.trim())
      .filter(Boolean);
    for (const line of actLines) g.activityLines.add(line);

    // materiali â€“ kombinacija 1x
    if (Array.isArray(j.materials)) {
      for (const m of j.materials) {
        const line = `${m.name || ""} (${m.qty || 1} ${m.uom || ""})`.trim();
        if (line && line !== "()") g.materialLines.add(line);
      }
    }

    g.hours += Number(j.hours || 0);
  }

  return Array.from(groups.values()).sort((a, b) =>
    a.date.localeCompare(b.date)
  );
}


function projectNameById(id){
  return projects.find(p => String(p.id) === String(id))?.name || "Brez projekta";
}
function objectNameByIds(projectId, objectId){
  if(!objectId) return "";
  const p = projects.find(x => String(x.id) === String(projectId));
  return (Array.isArray(p?.objects) ? p.objects : []).find(o => String(o.id) === String(objectId))?.name || "";
}
function projectObjectName(j){
  const p = projectNameById(j.projectId);
  const o = objectNameByIds(j.projectId, j.objectId);
  return o ? `${p} / ${o}` : p;
}
function employeeNameForJob(j){
  return j.employee || users[j.email]?.name || j.email || "Neznano";
}
function journalExportPrice(material){
  // unitPrice is the older journal field. Today's price list is not historical evidence.
  const raw=material.price==null||material.price===''?material.unitPrice:material.price;
  const n=require('./v5-core').amount(raw);
  return Number.isFinite(n)&&n>=0?n:null;
}
function buildJournalExportSummary(list){
  const byEmployee = new Map();
  const byProjectMaterials = new Map();
  const totalMaterials = new Map();
  let totalHours = 0;
  let totalMaterialValue = 0, missingPrices = false;

  for(const j of list || []){
    const hours = Number(j.hours || 0);
    totalHours += hours;
    const emp = employeeNameForJob(j);
    byEmployee.set(emp, (byEmployee.get(emp) || 0) + hours);

    const project = projectObjectName(j);
    if(!byProjectMaterials.has(project)) byProjectMaterials.set(project, new Map());
    const pMap = byProjectMaterials.get(project);

    for(const m of (Array.isArray(j.materials) ? j.materials : [])){
      const name = String(m.name || "").trim();
      if(!name) continue;
      const uom = String(m.uom || m.unit || "kos").trim() || "kos";
      const qty = Number(m.qty || 0);
      const unitPrice = journalExportPrice(m);
      const value = unitPrice==null ? null : qty * unitPrice;
      const key = name.toLowerCase() + "|" + uom + (value==null?"|unknown":"|known");
      for(const map of [pMap, totalMaterials]){
        const cur = map.get(key) || { name, uom, qty:0, value:value==null?null:0 };
        cur.qty += qty;
        if(value!=null)cur.value += value;
        map.set(key, cur);
      }
      if(value==null)missingPrices=true;
      else totalMaterialValue += value;
    }
  }

  return {
    totalHours,
    byEmployee: Array.from(byEmployee.entries()).sort((a,b)=>a[0].localeCompare(b[0])).map(([name,hours])=>({ name, hours })),
    byProjectMaterials: Array.from(byProjectMaterials.entries()).sort((a,b)=>a[0].localeCompare(b[0])).map(([project,map])=>({ project, items:Array.from(map.values()).sort((a,b)=>a.name.localeCompare(b.name)) })),
    totalMaterials: Array.from(totalMaterials.values()).sort((a,b)=>a.name.localeCompare(b.name)),
    totalMaterialValue,missingPrices
  };
}
function escHtml(v){
  return String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c] || c));
}
function repairText(v){
  return String(v ?? "")
    .replace(/ÄŤ/g, "č").replace(/ÄŚ/g, "Č")
    .replace(/Ĺˇ/g, "š").replace(/Ĺ /g, "Š")
    .replace(/Ĺľ/g, "ž").replace(/Ĺ˝/g, "Ž")
    .replace(/Ă/g, "Ø")
    .replace(/â€”/g, "—").replace(/â€“/g, "–")
    .replace(/â€˘/g, "•").replace(/â†’/g, "→")
    .replace(/â€¦/g, "…").replace(/âś”/g, "✓")
    .replace(/Koli\?ina/g, "Količina")
    .replace(/Napa\?na/g, "Napačna")
    .replace(/napa\?na/g, "napačna");
}
function clean(v){ return repairText(v); }
function cleanHtml(v){ return escHtml(clean(v)); }
function fmtNum(v){
  const n = Number(v || 0);
  return Math.round(n * 100) / 100;
}
function fmtMoney(v){
  return v==null ? "Cena ni znana" : v.toFixed(2);
}
function logoPath(){
  const p = path.join(WEB_DIR, "img", "logo.png");
  return fs.existsSync(p) ? p : null;
}
function logoDataUri(){
  const p = logoPath();
  if(!p) return "";
  try{ return "data:image/png;base64," + fs.readFileSync(p).toString("base64"); }
  catch{ return ""; }
}
function addExcelLogoAndTitle(wb, ws, title, subtitle){
  const p = logoPath();
  if(p){
    try{
      const imgId = wb.addImage({ filename: p, extension: "png" });
      ws.addImage(imgId, { tl: { col: 0, row: 0 }, ext: { width: 96, height: 48 } });
    }catch{}
  }
  ws.getCell("B1").value = clean(title);
  ws.getCell("B1").font = { bold: true, size: 16 };
  ws.getRow(1).height = 28;
  ws.getRow(2).height = 18;
  if(subtitle){
    ws.getCell("B2").value = clean(subtitle);
    ws.getCell("B2").font = { size: 11, color: { argb: "FF64748B" } };
  }
}
function styleExcelHeader(row){
  row.font = { bold: true };
  row.eachCell(cell => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE5E7EB" } };
    cell.border = {
      top: { style: "thin" }, left: { style: "thin" },
      bottom: { style: "thin" }, right: { style: "thin" }
    };
  });
}
function appendJournalSummaryToSheet(ws, summary, heading){
  ws.addRow([]);
  ws.addRow([heading || "Skupni povzetek"]);
  ws.lastRow.font = { bold: true, size: 14 };
  ws.addRow(["Skupaj ure", fmtNum(summary.totalHours), "h"]);
  ws.addRow([summary.missingPrices?"Znana vrednost materiala":"Skupna vrednost materiala", summary.totalMaterialValue, "EUR"]);

  ws.addRow([]);
  ws.addRow(["Ure po osebah"]);
  ws.lastRow.font = { bold: true };
  styleExcelHeader(ws.addRow(["Oseba", "Ure"]));
  summary.byEmployee.forEach(e => ws.addRow([clean(e.name), fmtNum(e.hours)]));
  if(!summary.byEmployee.length) ws.addRow(["Ni ur.", ""]);

  ws.addRow([]);
  ws.addRow(["Material po objektih/projektih"]);
  ws.lastRow.font = { bold: true };
  summary.byProjectMaterials.forEach(p => {
    ws.addRow([clean(p.project)]);
    ws.lastRow.font = { bold: true };
    styleExcelHeader(ws.addRow(["Material", "Količina", "Enota", "Vrednost (EUR)"]));
    p.items.forEach(m => ws.addRow([clean(m.name), fmtNum(m.qty), clean(m.uom), m.value??"Cena ni znana"]));
    if(!p.items.length) ws.addRow(["Ni materiala.", "", "", ""]);
  });

  ws.addRow([]);
  ws.addRow(["Skupaj material"]);
  ws.lastRow.font = { bold: true };
  styleExcelHeader(ws.addRow(["Material", "Količina", "Enota", "Vrednost (EUR)"]));
  summary.totalMaterials.forEach(m => ws.addRow([clean(m.name), fmtNum(m.qty), clean(m.uom), m.value??"Cena ni znana"]));
  if(!summary.totalMaterials.length) ws.addRow(["Ni materiala.", "", "", ""]);
}
function journalProjects(list){
  const groups = new Map();
  for(const job of list || []){
    const projectId = String(job.projectId || "");
    if(!groups.has(projectId)) groups.set(projectId, { projectId, name: projectNameById(projectId), jobs: [] });
    groups.get(projectId).jobs.push(job);
  }
  return Array.from(groups.values()).sort((a, b) => a.name.localeCompare(b.name, "sl"));
}
function sanitizeExcelSheetBase(raw){
  let name = clean(raw)
    .replace(/[\\/?*[\]:]/g, " ")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^'+|'+$/g, "")
    .trim();
  name = name.slice(0, 31).trim().replace(/^'+|'+$/g, "").trim();
  if(name.toLowerCase() === "history") name = "";
  return name;
}
function uniqueExcelSheetName(base, used){
  let name = String(base || "").slice(0, 31).trim() || "Projekt";
  let n = 2;
  while(used.has(name.toLowerCase()) || name.toLowerCase() === "history"){
    const suffix = " " + n;
    let stem = String(base || "Projekt").slice(0, 31 - suffix.length).trim().replace(/^'+|'+$/g, "").trim();
    if(!stem) stem = "Projekt";
    name = (stem + suffix).slice(0, 31).trim();
    n += 1;
  }
  used.add(name.toLowerCase());
  return name;
}
function excelProjectSheetName(raw, used, fallbackNumber){
  return uniqueExcelSheetName(sanitizeExcelSheetBase(raw) || ("Projekt " + fallbackNumber), used);
}
function appendProjectJournalSheet(wb, group, sheetName, filterByEmployee){
  const ws = wb.addWorksheet(sheetName);
  const cols = [
    { header: "Datum", key: "date", width: 15 },
    { header: "Objekt", key: "object", width: 28 }
  ];
  if(!filterByEmployee) cols.push({ header: "Zaposleni", key: "employee", width: 25 });
  cols.push(
    { header: "Aktivnost", key: "activity", width: 60 },
    { header: "Ure", key: "hours", width: 10 },
    { header: "Materiali", key: "materials", width: 40 }
  );
  ws.columns = cols;
  ws.spliceRows(1, 0, [], [], []);
  addExcelLogoAndTitle(wb, ws, group.name || "Projekt", "Dnevnik projekta");
  styleExcelHeader(ws.getRow(4));
  for(const g of groupJobsByDay(group.jobs)){
    const rowData = {
      date: g.date,
      object: clean(Array.from(g.objects).join(", ")),
      activity: clean(Array.from(g.activityLines).join("\n")),
      hours: fmtNum(g.hours),
      materials: clean(Array.from(g.materialLines).join(", "))
    };
    if(!filterByEmployee) rowData.employee = clean(Array.from(g.employees).join(", "));
    ws.addRow(rowData);
  }
  appendJournalSummaryToSheet(ws, buildJournalExportSummary(group.jobs), "Povzetek projekta");
  return ws;
}
function journalWordProjectSection(group, filterByEmployee){
  const summary = buildJournalExportSummary(group.jobs);
  const days = groupJobsByDay(group.jobs);
  let header = "<th>Datum</th><th>Objekt</th>";
  if(!filterByEmployee) header += "<th>Zaposleni</th>";
  header += "<th>Aktivnost</th><th>Ure</th><th>Materiali</th>";
  const body = days.map(g => {
    const cells = [
      `<td>${cleanHtml(g.date)}</td>`,
      `<td>${cleanHtml(Array.from(g.objects).join(", "))}</td>`
    ];
    if(!filterByEmployee) cells.push(`<td>${cleanHtml(Array.from(g.employees).join(", "))}</td>`);
    cells.push(
      `<td>${Array.from(g.activityLines).map(cleanHtml).join("<br>")}</td>`,
      `<td style="text-align:right;">${fmtNum(g.hours)}</td>`,
      `<td>${cleanHtml(Array.from(g.materialLines).join(", "))}</td>`
    );
    return `<tr>${cells.join("")}</tr>`;
  }).join("");
  const people = summary.byEmployee.map(e => `<tr><td>${cleanHtml(e.name)}</td><td style="text-align:right;">${fmtNum(e.hours)}</td></tr>`).join("") || '<tr><td colspan="2">Ni ur.</td></tr>';
  const byObject = summary.byProjectMaterials.map(p => `
        <h3>${cleanHtml(p.project)}</h3>
        <table><thead><tr><th>Material</th><th>Količina</th><th>Enota</th><th>Vrednost</th></tr></thead><tbody>
          ${p.items.map(m => `<tr><td>${cleanHtml(m.name)}</td><td style="text-align:right;">${fmtNum(m.qty)}</td><td>${cleanHtml(m.uom)}</td><td style="text-align:right;">${fmtMoney(m.value)}</td></tr>`).join("") || '<tr><td colspan="4">Ni materiala.</td></tr>'}
        </tbody></table>`).join("");
  const totals = summary.totalMaterials.map(m => `<tr><td>${cleanHtml(m.name)}</td><td style="text-align:right;">${fmtNum(m.qty)}</td><td>${cleanHtml(m.uom)}</td><td style="text-align:right;">${fmtMoney(m.value)}</td></tr>`).join("") || '<tr><td colspan="4">Ni materiala.</td></tr>';
  return `
          <h2>${cleanHtml(group.name)}</h2>
          <table>
            <thead><tr>${header}</tr></thead>
            <tbody>${body}</tbody>
          </table>
          <h3>Skupaj ure</h3>
          <table><tbody>
            <tr><th>Skupaj ure</th><td style="text-align:right;">${fmtNum(summary.totalHours)}</td><td>h</td></tr>
            <tr><th>${summary.missingPrices?"Znana vrednost materiala":"Skupaj vrednost materiala"}</th><td style="text-align:right;">${summary.totalMaterialValue.toFixed(2)}</td><td>EUR</td></tr>
          </tbody></table>
          <h3>Ure po osebah</h3>
          <table><thead><tr><th>Oseba</th><th>Ure</th></tr></thead><tbody>${people}</tbody></table>
          <h3>Material po objektih/projektih</h3>
          ${byObject || "<p>Ni materiala.</p>"}
          <h3>Skupaj material</h3>
          <table><thead><tr><th>Material</th><th>Količina</th><th>Enota</th><th>Vrednost</th></tr></thead><tbody>${totals}</tbody></table>
          <div style="page-break-after: always;"></div>
        `;
}

// ===== DNEVNIKI â†’ EXCEL (zdruĹľeno po dnevu, Aktivnostâ€“Ureâ€“Materiali) =====
app.get("/journals/export", authRequired, requireRole(["Owner","CEO","vodja","racunovodja","računovodja"]), async (req, res) => {
  try {
    const list    = filterJobsForExport(req);
    const grouped = groupJobsByDay(list);

    const filterByProject  = !!req.query.projectId;
    const filterByEmployee = !!req.query.email;

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Dnevniki");

    const cols = [{ header: "Datum", key: "date", width: 15 }];
    if (!filterByProject) {
      cols.push({ header: "Projekt", key: "project", width: 25 });
    }
    if (!filterByEmployee) {
      cols.push({ header: "Zaposleni", key: "employee", width: 25 });
    }
    cols.push(
      { header: "Aktivnost", key: "activity",  width: 60 },
      { header: "Ure",       key: "hours",     width: 10 },
      { header: "Materiali", key: "materials", width: 40 }
    );
    ws.columns = cols;
    ws.spliceRows(1, 0, [], [], []);
    addExcelLogoAndTitle(wb, ws, "Obračunski list", "");
    styleExcelHeader(ws.getRow(4));

    for (const g of grouped) {
      const rowData = {
        date: g.date,
        activity: clean(Array.from(g.activityLines).join("\n")),
        hours: fmtNum(g.hours),
        materials: clean(Array.from(g.materialLines).join(", "))
      };

      if (!filterByProject) {
        rowData.project = clean(Array.from(g.projects).join(", "));
      }
      if (!filterByEmployee) {
        rowData.employee = clean(Array.from(g.employees).join(", "));
      }

      ws.addRow(rowData);
    }
    appendJournalSummaryToSheet(ws, buildJournalExportSummary(list));

    const usedSheetNames = new Set(["dnevniki", "history"]);
    let fallbackNumber = 0;
    for(const group of journalProjects(list)){
      if(!sanitizeExcelSheetBase(group.name)) fallbackNumber += 1;
      const sheetName = excelProjectSheetName(group.name, usedSheetNames, fallbackNumber || 1);
      appendProjectJournalSheet(wb, group, sheetName, filterByEmployee);
    }

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    setExportDisposition(res, exportNameParts(req, "Dnevnik", "Dnevniki"), ".xlsx");
    await wb.xlsx.write(res);
    res.end();
  } catch (e) {
    console.error("JOURNALS Excel export error:", e);
    res.status(500).json({ error: "Napaka pri izvozu (Excel)" });
  }
});

// ===== DNEVNIKI → WORD (Obračunski list z logom, projekt na stran) =====
app.get("/journals/export-word", authRequired, requireRole(["Owner","CEO","vodja","racunovodja","računovodja"]), async (req, res) => {
  try {
    const list    = filterJobsForExport(req);
    const projectsInRange = journalProjects(list);

    const filterByEmployee = !!req.query.email;

    // Obdobje za naslov
    const fromNum = Number(req.query.from || 0);
    const toNum   = Number(req.query.to   || 0);
    const fromIso = fromNum ? new Date(fromNum).toISOString().slice(0, 10) : "";
    const toIso   = toNum   ? new Date(toNum).toISOString().slice(0, 10)   : "";
    const periodText = (fromIso && toIso) ? `${fromIso} – ${toIso}` : "";

    const sectionsHtml = projectsInRange.length
      ? projectsInRange.map(group => journalWordProjectSection(group, filterByEmployee)).join("")
      : "<p>Ni dnevnikov za izbrani filter.</p>";

    const summary = buildJournalExportSummary(list);
    const summaryHtml = `
      <h2>Skupni povzetek</h2>
      <table><tbody>
        <tr><th>Skupaj ure</th><td style="text-align:right;">${fmtNum(summary.totalHours)}</td><td>h</td></tr>
        <tr><th>${summary.missingPrices?"Znana vrednost materiala":"Skupaj vrednost materiala"}</th><td style="text-align:right;">${summary.totalMaterialValue.toFixed(2)}</td><td>EUR</td></tr>
      </tbody></table>
      <h2>Ure po osebah</h2>
      <table><thead><tr><th>Oseba</th><th>Ure</th></tr></thead><tbody>
        ${summary.byEmployee.map(e => `<tr><td>${cleanHtml(e.name)}</td><td style="text-align:right;">${fmtNum(e.hours)}</td></tr>`).join("") || '<tr><td colspan="2">Ni ur.</td></tr>'}
      </tbody></table>
      <h2>Material po objektih/projektih</h2>
      ${summary.byProjectMaterials.map(p => `
        <h3>${cleanHtml(p.project)}</h3>
        <table><thead><tr><th>Material</th><th>Količina</th><th>Enota</th><th>Vrednost</th></tr></thead><tbody>
          ${p.items.map(m => `<tr><td>${cleanHtml(m.name)}</td><td style="text-align:right;">${fmtNum(m.qty)}</td><td>${cleanHtml(m.uom)}</td><td style="text-align:right;">${fmtMoney(m.value)}</td></tr>`).join("") || '<tr><td colspan="4">Ni materiala.</td></tr>'}
        </tbody></table>
      `).join("")}
      <h2>Skupaj material</h2>
      <table><thead><tr><th>Material</th><th>Količina</th><th>Enota</th><th>Vrednost</th></tr></thead><tbody>
        ${summary.totalMaterials.map(m => `<tr><td>${cleanHtml(m.name)}</td><td style="text-align:right;">${fmtNum(m.qty)}</td><td>${cleanHtml(m.uom)}</td><td style="text-align:right;">${fmtMoney(m.value)}</td></tr>`).join("") || '<tr><td colspan="4">Ni materiala.</td></tr>'}
      </tbody></table>
    `;
    const logoSrc = logoDataUri();

    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Obračunski list</title>
  <style>
    body { font-family: Arial, sans-serif; font-size: 11pt; }
    .header { display:flex; align-items:center; margin-bottom: 16px; }
    .header img { max-height: 50px; }
    .header-title { margin-left: 12px; }
    .header-title h1 { margin: 0; font-size: 18pt; }
    .header-title .sub { font-size: 10pt; color: #555; margin-top: 4px; }

    h2 { margin-top: 24px; margin-bottom: 4px; font-size: 13pt; }
    table { border-collapse: collapse; width: 100%; margin-top: 4px; }
    th, td { border: 1px solid #000; padding: 4px; vertical-align: top; }
    th { background: #e5e5e5; }
  </style>
</head>
<body>
  <div class="header">
    <div class="logo">
      ${logoSrc ? `<img src="${logoSrc}" alt="Logo podjetja">` : ""}
    </div>
    <div class="header-title">
      <h1>Obračunski list</h1>
      ${periodText ? `<div class="sub">Obdobje: ${cleanHtml(periodText)}</div>` : ""}
    </div>
  </div>

  ${sectionsHtml}
  ${summaryHtml}
</body>
</html>`;

    res.setHeader("Content-Type", "application/msword; charset=utf-8");
    setExportDisposition(res, exportNameParts(req, "Dnevnik", "Dnevniki"), ".doc");
    res.send(html);
  } catch (e) {
    console.error("JOURNALS Word export error:", e);
    res.status(500).json({ error: "Napaka pri izvozu (Word)" });
  }
});

function buildReportsPayload(req) {
  const from = Number(req.query.from || 0);
  const to   = Number(req.query.to   || Date.now());
  const projectId = String(req.query.projectId || "");
  const email = String(req.query.email || "");

  // prisotnost
  const presList = presence
    .filter(p => !teamPolicy.leaderRole(req.user)||teamAccess.person(req.user,p.email))
    .filter(p => p.ts >= from && p.ts <= to)
    .filter(p => !projectId || p.projectId === projectId)
    .filter(p => !email || p.email === email);

  const presSummary = computePresenceHours(presList);

  // dnevnik
  const jobsList = jobs
    .filter(j => teamAccess.journal(req.user,j))
    .filter(j => j.ts >= from && j.ts <= to)
    .filter(j => !projectId || j.projectId === projectId)
    .filter(j => !email || j.email === email);

  const jobsSummary = {
    byProject: {},
    byEmployee: {}
  };

  for (const j of jobsList) {
    const pid = j.projectId || "";
    jobsSummary.byProject[pid] = (jobsSummary.byProject[pid] || 0) + (j.hours || 0);
    jobsSummary.byEmployee[j.email] = (jobsSummary.byEmployee[j.email] || 0) + (j.hours || 0);
  }

  // dopusti & bolniĹˇke (upoĹˇtevaj filtrirani datum iz query from/to)
  const ymdLocalFromTs = (ts) => {
    const d = new Date(Number(ts)||0);
    const z = new Date(d.getTime() - d.getTimezoneOffset()*60000);
    return z.toISOString().slice(0,10);
  };
  const fromISOq = ymdLocalFromTs(from);
  const toISOq   = ymdLocalFromTs(to);

  const leavesApproved = leaves.filter(l => l.status === "approved"&&teamAccess.person(req.user,l.email)&&(!email||l.email===email));
  const leavesInRange = leavesApproved.filter(l => {
    const lf = l.from;
    const lt = l.to || l.from;
    return (lf <= toISOq) && (lt >= fromISOq);
  });

  const leavesSummary = {};
  for (const l of leavesInRange) {
    const mail = l.email;
    if (!leavesSummary[mail]) leavesSummary[mail] = { Dopust: 0, BolniĹˇka: 0 };

    const type = l.type === "leave" ? "Dopust" : "BolniĹˇka";

    const lf = l.from;
    const lt = l.to || l.from;

    // presek intervalov: clamp na [fromISOq..toISOq]
    const sISO = (lf > fromISOq) ? lf : fromISOq;
    const eISO = (lt < toISOq)   ? lt : toISOq;

    const days = 1 + (new Date(eISO) - new Date(sISO)) / (1000*60*60*24);
    leavesSummary[mail][type] += days;
  }

  return {
    presence: presSummary,
    jobs: jobsSummary,
    leavesSummary
  };
}


app.get("/reports/summary", authRequired, requireRole(["Owner","CEO","vodja","racunovodja","računovodja"]), async (req, res) => {
  try {
    const payload = buildReportsPayload(req);
    res.json(payload);
  } catch (e) {
    console.error("GET /reports/summary error:", e);
    res.status(500).json({ error: "Napaka pri poroÄŤilih" });
  }
});

app.get("/reports/export-excel", authRequired, requireRole(["Owner","CEO","vodja","racunovodja","računovodja"]), async (req, res) => {
  try {
    const rep = buildReportsPayload(req);

    const wb = new ExcelJS.Workbook();

    // 1) Prisotnost â€” ure po zaposlenih
    const wsPresEmp = wb.addWorksheet("Prisotnost zaposleni");
    wsPresEmp.columns = [
      { header: "Zaposleni", key: "employee", width: 30 },
      { header: "Ure",       key: "hours",    width: 10 }
    ];
    wsPresEmp.spliceRows(1, 0, [], [], []);
    addExcelLogoAndTitle(wb, wsPresEmp, "Poročila", "Prisotnost - ure po zaposlenih");
    styleExcelHeader(wsPresEmp.getRow(4));
    const presEntries = Object.entries(rep.presence.byEmployee || {});
    presEntries.sort((a,b)=>b[1]-a[1]);
    presEntries.forEach(([mail, hrs]) => {
      const name = (users[mail]?.name) || mail;
      wsPresEmp.addRow({
        employee: clean(name),
        hours: Math.round(hrs*100)/100
      });
    });

    // 2) Dnevnik â€” ure po projektih
    const wsJobsProj = wb.addWorksheet("Dnevnik projekti");
    wsJobsProj.columns = [
      { header: "Projekt", key: "project", width: 35 },
      { header: "Ure",     key: "hours",   width: 10 }
    ];
    wsJobsProj.spliceRows(1, 0, [], [], []);
    addExcelLogoAndTitle(wb, wsJobsProj, "Poročila", "Dnevnik - ure po projektih");
    styleExcelHeader(wsJobsProj.getRow(4));
    const jobsProjEntries = Object.entries(rep.jobs.byProject || {});
    jobsProjEntries.sort((a,b)=>b[1]-a[1]);
    jobsProjEntries.forEach(([pid, hrs]) => {
      const pname = projects.find(p => p.id === pid)?.name || "—";
      wsJobsProj.addRow({
        project: clean(pname),
        hours: Math.round(hrs*100)/100
      });
    });

    // 3) Dnevnik â€” ure po zaposlenih
    const wsJobsEmp = wb.addWorksheet("Dnevnik zaposleni");
    wsJobsEmp.columns = [
      { header: "Zaposleni", key: "employee", width: 30 },
      { header: "Ure",       key: "hours",    width: 10 }
    ];
    wsJobsEmp.spliceRows(1, 0, [], [], []);
    addExcelLogoAndTitle(wb, wsJobsEmp, "Poročila", "Dnevnik - ure po zaposlenih");
    styleExcelHeader(wsJobsEmp.getRow(4));
    const jobsEmpEntries = Object.entries(rep.jobs.byEmployee || {});
    jobsEmpEntries.sort((a,b)=>b[1]-a[1]);
    jobsEmpEntries.forEach(([mail, hrs]) => {
      const name = (users[mail]?.name) || mail;
      wsJobsEmp.addRow({
        employee: clean(name),
        hours: Math.round(hrs*100)/100
      });
    });

    // 4) Dopusti & bolniške
    const wsLeaves = wb.addWorksheet("Dopusti & bolniške");
    wsLeaves.columns = [
      { header: "Zaposleni",  key: "employee", width: 30 },
      { header: "Dopust (dni)", key: "leave",  width: 15 },
      { header: "Bolniška (dni)", key: "sick", width: 15 }
    ];
    wsLeaves.spliceRows(1, 0, [], [], []);
    addExcelLogoAndTitle(wb, wsLeaves, "Poročila", "Dopusti & bolniške");
    styleExcelHeader(wsLeaves.getRow(4));
    const leavesEntries = Object.entries(rep.leavesSummary || {});
    leavesEntries.forEach(([mail, rec]) => {
      const name = (users[mail]?.name) || mail;
      wsLeaves.addRow({
        employee: clean(name),
        leave: rec.Dopust || 0,
        sick:  rec.Bolniška || rec["BolniĹˇka"] || 0
      });
    });

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    setExportDisposition(res, exportNameParts(req, "Poročilo", "Poročila"), ".xlsx");
    await wb.xlsx.write(res);
    res.end();
  } catch (e) {
    console.error("REPORTS Excel export error:", e);
    res.status(500).json({ error: "Napaka pri izvozu poročil (Excel)" });
  }
});

app.get("/reports/export-word", authRequired, requireRole(["Owner","CEO","vodja","racunovodja","računovodja"]), async (req, res) => {
  try {
    const rep = buildReportsPayload(req);

    const presRowsHtml = (() => {
      const entries = Object.entries(rep.presence.byEmployee || {});
      entries.sort((a,b)=>b[1]-a[1]);
      if (!entries.length) {
        return '<tr><td colspan="2">Ni podatkov</td></tr>';
      }
      return entries.map(([mail, hrs]) => {
        const name = (users[mail]?.name) || mail;
        const h = (Math.round(hrs*100)/100).toFixed(2);
        return `<tr><td>${cleanHtml(name)}</td><td style="text-align:right;">${h}</td></tr>`;
      }).join("");
    })();

    const jobsProjRowsHtml = (() => {
      const entries = Object.entries(rep.jobs.byProject || {});
      entries.sort((a,b)=>b[1]-a[1]);
      if (!entries.length) return '<tr><td colspan="2">Ni podatkov</td></tr>';
      return entries.map(([pid, hrs]) => {
        const pname = projects.find(p => p.id === pid)?.name || "—";
        const h = (Math.round(hrs*100)/100).toFixed(2);
        return `<tr><td>${cleanHtml(pname)}</td><td style="text-align:right;">${h}</td></tr>`;
      }).join("");
    })();

    const jobsEmpRowsHtml = (() => {
      const entries = Object.entries(rep.jobs.byEmployee || {});
      entries.sort((a,b)=>b[1]-a[1]);
      if (!entries.length) return '<tr><td colspan="2">Ni podatkov</td></tr>';
      return entries.map(([mail, hrs]) => {
        const name = (users[mail]?.name) || mail;
        const h = (Math.round(hrs*100)/100).toFixed(2);
        return `<tr><td>${cleanHtml(name)}</td><td style="text-align:right;">${h}</td></tr>`;
      }).join("");
    })();

    const leavesRowsHtml = (() => {
      const entries = Object.entries(rep.leavesSummary || {});
      if (!entries.length) return '<tr><td colspan="3">Ni podatkov</td></tr>';
      return entries.map(([mail, rec]) => {
        const name = (users[mail]?.name) || mail;
        const dopust = rec.Dopust || 0;
        const bolniska = rec.Bolniška || rec["BolniĹˇka"] || 0;
        return `<tr><td>${cleanHtml(name)}</td><td style="text-align:right;">${dopust}</td><td style="text-align:right;">${bolniska}</td></tr>`;
      }).join("");
    })();
    const logoSrc = logoDataUri();

    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Poročila</title>
  <style>
    body { font-family: Arial, sans-serif; font-size: 11pt; }
    .header { display:flex; align-items:center; margin-bottom: 16px; }
    .header img { max-height: 50px; }
    .header-title { margin-left: 12px; }
    h2 { margin: 0; }
    h3 { margin-top: 24px; }
    table { border-collapse: collapse; width: 100%; margin-top: 4px; }
    th, td { border: 1px solid #000; padding: 4px; vertical-align: top; }
    th { background: #e5e5e5; }
  </style>
</head>
<body>
  <div class="header">
    ${logoSrc ? `<img src="${logoSrc}" alt="Logo podjetja">` : ""}
    <div class="header-title"><h2>Poročila</h2></div>
  </div>

  <h3>Prisotnost — ure po zaposlenih</h3>
  <table>
    <thead><tr><th>Zaposleni</th><th>Ure</th></tr></thead>
    <tbody>${presRowsHtml}</tbody>
  </table>

  <h3>Dnevnik — ure po projektih</h3>
  <table>
    <thead><tr><th>Projekt</th><th>Ure</th></tr></thead>
    <tbody>${jobsProjRowsHtml}</tbody>
  </table>

  <h3>Dnevnik — ure po zaposlenih</h3>
  <table>
    <thead><tr><th>Zaposleni</th><th>Ure</th></tr></thead>
    <tbody>${jobsEmpRowsHtml}</tbody>
  </table>

  <h3>Dopusti &amp; bolniške</h3>
  <table>
    <thead><tr><th>Zaposleni</th><th>Dopust (dni)</th><th>Bolniška (dni)</th></tr></thead>
    <tbody>${leavesRowsHtml}</tbody>
  </table>
</body>
</html>`;

    res.setHeader("Content-Type", "application/msword; charset=utf-8");
    setExportDisposition(res, exportNameParts(req, "Poročilo", "Poročila"), ".doc");
    res.send(html);
  } catch (e) {
    console.error("REPORTS Word export error:", e);
    res.status(500).json({ error: "Napaka pri izvozu poročil (Word)" });
  }
});



// ---- FINANCE (proxy) ----
app.get("/finance/embed", authRequired, (req, res) => {
  // ÄŚe bi Ĺľelel kasneje zaĹˇÄŤititi svoj OneDrive link
  res.redirect("https://onedrive.live.com/embed?resid=TVOJ_EXCEL_ID&authkey=!KODA&em=2");
});


// ---- LEAVES / HOLIDAYS ----

// SI holidays helpers
function easterSunday(year){
  const f=Math.floor; const a=year%19; const b=f(year/100); const c=year%100;
  const d=f(b/4); const e=b%4; const g=f((8*b+13)/25); const h=(19*a+b-d-g+15)%30;
  const i=f(c/4); const k=c%4; const l=(32+2*e+2*i-h-k)%7; const m=f((a+11*h+22*l)/451);
  const month=f((h+l-7*m+114)/31); const day=((h+l-7*m+114)%31)+1; return new Date(year, month-1, day);
}
function siHolidays(year){
  const H = new Set();
  const add = (d)=>{ const wd = d.getDay(); if(wd>=1 && wd<=5) H.add(d.toISOString().slice(0,10)); };
  [[1,1],[1,2],[2,8],[4,27],[5,1],[5,2],[6,25],[8,15],[10,31],[11,1],[12,25],[12,26]].forEach(([m,da])=> add(new Date(year, m-1, da)));
  const e = easterSunday(year); const em = new Date(e); em.setDate(e.getDate()+1); add(em);
  return Array.from(H).sort().map(d => ({ date: d, name: "Praznik" }));
}


const collectiveLeave=require('./collective-leave');
const collectiveAdmin=requireRole(['Owner','CEO']);
function collectiveGroups(){const groups=new Map();for(const row of leaves){if(row.collectiveId&&row.collectiveGroup)groups.set(row.collectiveId,row.collectiveGroup);}return [...groups.values()];}
app.get('/collective-leaves',authRequired,collectiveAdmin,(req,res)=>res.json({groups:collectiveGroups(),people:Object.entries(users).filter(([,u])=>collectiveLeave.eligible(u)).map(([email,u])=>({email,name:u.name||email})),teams:teams.map(t=>({id:t.id,name:t.name,members:t.members||[]}))}));
function saveCollective(req,res){
 try{
 const body=req.body||{},id=req.params.id||crypto.randomUUID();
 if(req.params.id&&!collectiveGroups().some(g=>g.id===id))return res.status(404).json({error:'Kolektivni dopust ne obstaja.'});
 if(!validDate(body.from)||!validDate(body.to)||body.to<body.from||(Date.parse(body.to)-Date.parse(body.from))/86400000>366)return res.status(400).json({error:'Neveljavno obdobje.'});
 const hol=new Set();for(let y=Number(body.from.slice(0,4));y<=Number(body.to.slice(0,4));y++){const stored=holidays.filter(h=>String(h.date).startsWith(String(y)));for(const h of (stored.length?stored:siHolidays(y)))hol.add(h.date);}
 const result=collectiveLeave.prepare(body,{users,leaves,holidays:hol,plan:readPlanRange(body.from,body.to),id,actor:req.user.email,uuid:()=>crypto.randomUUID(),now:Date.now()});
 if(result.conflicts.length&&body.confirmConflicts!==true)return res.status(409).json({error:'Obstoječi plan vsebuje delo za izbrane zaposlene.',code:'COLLECTIVE_PLAN_CONFLICT',conflicts:result.conflicts});
 const next=leaves.filter(l=>l.collectiveId!==id).concat(result.rows.map((r,i)=>i===0?{...r,collectiveGroup:result.group}:r));
 writeJSON(P.leaves,next);leaves=next;
 res.json({group:result.group,count:result.rows.length,skipped:result.skipped,conflicts:result.conflicts});
 }catch(e){res.status(400).json({error:e.message});}
}
app.post('/collective-leaves',authRequired,collectiveAdmin,saveCollective);
app.put('/collective-leaves/:id',authRequired,collectiveAdmin,saveCollective);
app.delete('/collective-leaves/:id',authRequired,collectiveAdmin,(req,res)=>{if(!collectiveGroups().some(g=>g.id===req.params.id))return res.status(404).json({error:'Kolektivni dopust ne obstaja.'});const next=leaves.filter(l=>l.collectiveId!==req.params.id);writeJSON(P.leaves,next);leaves=next;res.json({ok:true});});

app.post("/leaves", authRequired, (req, res) => {
  if (noLeave(req.user)) return res.status(403).json({error:'Študenti in sodelavci s.p. ne morejo oddati dopusta ali bolniške.'});
  const { type, from, to, reason } = req.body || {};
  if (!['leave','sick'].includes(type || '')) return res.status(400).json({ error: "type mora biti 'leave' ali 'sick'" });
  if (!from) return res.status(400).json({ error: "Manjka 'from' (YYYY-MM-DD)" });
  if(!validDate(from)||!validDate(to||from)||(to||from)<from)return res.status(400).json({error:'Izberi veljavno obdobje. Datum Do ne sme biti pred datumom Od.'});
  const item = { id: crypto.randomUUID(), email: req.user.email, name: (users[req.user.email]?.name) || req.user.email, type, from, to: to || from, reason: String(reason||'').slice(0, 500), status: 'pending', ts: Date.now() };
  leaves.push(item); saveLeaves();
  res.status(201).json(item);
});

app.get("/leaves", authRequired, (req, res) => {
  const { status } = req.query || {};
  const isMgr = canApproveLeaves(req.user);
  let list = leaves.filter(l=>teamAccess.person(req.user,l.email)&&(isMgr||l.email===req.user.email||l.status==='approved'));
  if (status) list = list.filter(l => l.status === status);
  list.sort((a,b)=> b.ts - a.ts);
  res.json(list.map(({collectiveGroup,...row})=>isMgr||row.email===req.user.email?row:({email:row.email,name:row.name,from:row.from,to:row.to,type:row.type,status:row.status})));
});

app.patch("/leaves/:id", authRequired, requireRole(["Owner","CEO","vodja"]), (req,res) => {
  if(!canApproveLeaves(req.user))return res.status(403).json({error:'Odsotnosti obravnava Owner, CEO ali posebej pooblaščeni vodja svoje ekipe.'});
  const id = req.params.id;
  const { status } = req.body || {};
  if (!['approved','rejected','pending'].includes(status||'')) return res.status(400).json({ error: "status mora biti approved/rejected/pending" });
  const i = leaves.findIndex(l => l.id === id);
  if (i === -1) return res.status(404).json({ error: "Ni proĹˇnje" });
  if(!teamAccess.person(req.user,leaves[i].email))return res.status(403).json({error:'Odsotnost ne pripada tvoji ekipi.'});
  if(leaves[i].collectiveId)return res.status(400).json({error:'Kolektivni dopust uredi kot skupino.'});
  if(status==='approved'&&leaves.some((l,j)=>j!==i&&l.collectiveId&&l.email===leaves[i].email&&l.status==='approved'&&l.from<=(leaves[i].to||leaves[i].from)&&(l.to||l.from)>=leaves[i].from))return res.status(409).json({error:'Obdobje se prekriva s kolektivnim dopustom.'});
  leaves[i].status = status;
  leaves[i].moderatedBy = req.user.email;
  leaves[i].moderatedTs = Date.now();
  saveLeaves();
  res.json(leaves[i]);
});

function easterSunday(year){
  const f=Math.floor; const a=year%19; const b=f(year/100); const c=year%100;
  const d=f(b/4); const e=b%4; const g=f((8*b+13)/25); const h=(19*a+b-d-g+15)%30;
  const i=f(c/4); const k=c%4; const l=(32+2*e+2*i-h-k)%7; const m=f((a+11*h+22*l)/451);
  const month=f((h+l-7*m+114)/31); const day=((h+l-7*m+114)%31)+1; return new Date(year, month-1, day);
}
function siHolidays(year){
  const H = new Set();
  const add = (d)=>{ const wd = d.getDay(); if(wd>=1 && wd<=5) H.add(d.toISOString().slice(0,10)); };
  [[1,1],[1,2],[2,8],[4,27],[5,1],[5,2],[6,25],[8,15],[10,31],[11,1],[12,25],[12,26]].forEach(([m,da])=> add(new Date(year, m-1, da)));
  const e = easterSunday(year); const em = new Date(e); em.setDate(e.getDate()+1); add(em); // velikonoÄŤni ponedeljek
  return Array.from(H).sort().map(d => ({ date: d, name: "Praznik" }));
}

// holidays: ÄŤe ni shranjenih, vrni auto za tekoÄŤe leto
app.get("/holidays", authRequired, (req,res)=> {
  const y = Number(req.query.year) || new Date().getFullYear();
  let out = (holidays||[]).filter(h => String(h.date||'').startsWith(String(y)));
  if (out.length === 0) out = siHolidays(y);
  res.json(out);
});
app.put("/holidays", authRequired, requireRole(["Owner","CEO"]), (req,res)=>{
  const arr = Array.isArray(req.body) ? req.body : [];
  holidays = arr.filter(h => typeof h?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(h.date));
  saveHolidays();
  res.json({ ok:true, count: holidays.length });
});

app.get("/me/summary", authRequired, async (req,res)=>{
  try{
    // varno preberi from/to
    const rawFrom = Number(req.query.from);
    const rawTo   = Number(req.query.to);

    const fromMs = Number.isFinite(rawFrom) && rawFrom > 0 ? rawFrom : 0;
    const toMs   = Number.isFinite(rawTo)   && rawTo   > 0 ? rawTo   : Date.now();

    const rangeFromISO = new Date(fromMs).toISOString().slice(0,10);
    const rangeToISO   = new Date(toMs).toISOString().slice(0,10);
    const me = req.user.email;

    const jobsList = jobs.filter(j => j.ts >= fromMs && j.ts <= toMs && j.email === me);
    const workHours = jobsList.reduce((s,j)=> s + (Number(j.hours)||0), 0);

    const isWeekday = (iso)=>{ const wd=new Date(iso+'T00:00:00Z').getUTCDay(); return wd>=1 && wd<=5; };
    const clip = (a,b,c,d)=>{ const from = a>b? a:b; const to = c<d? c:d; return from<=to ? [from,to] : null; };
    const daysBetween = (fromISO,toISO)=>{
      const out=[];
      let d=new Date(fromISO+'T00:00:00Z');
      const end=new Date(toISO+'T00:00:00Z');
      for(; d<=end; d.setUTCDate(d.getUTCDate()+1)) out.push(d.toISOString().slice(0,10));
      return out;
    };

    const mine = (leaves||[]).filter(l => l.email === me && l.status === 'approved');
    let sickHours=0, leaveHours=0;
    for(const l of mine){
      const Lfrom = l.from, Lto = l.to || l.from;
      const inter = clip(Lfrom, rangeFromISO, Lto, rangeToISO);
      if(!inter) continue;
      const [f,t] = inter;
      const ds = daysBetween(f,t).filter(isWeekday).length;
      if(l.type==='sick') sickHours += ds*8;
      else if(l.type==='leave') leaveHours += ds*8;
    }

    const holList = (holidays && holidays.length>0) ? holidays : siHolidays(new Date(rangeFromISO).getFullYear());
    const holSet = new Set(holList.map(h=>h.date));
    const allDays = daysBetween(rangeFromISO, rangeToISO);
    const holidayHours = allDays.filter(d => holSet.has(d) && isWeekday(d)).length * 8;

    res.json({ workHours: Math.round(workHours*100)/100, leaveHours, sickHours, holidayHours });
  }catch(e){
    console.error("GET /me/summary error:", e);
    res.status(500).json({ error:"Napaka pri povzetku" });
  }
});


// ---- JOBS ----
function isProjectLocked(projectId){
  if (!projectId) return false;
  const p = projects.find(x => x.id === projectId);
  return !!(p && p.locked);
}

const journalWrite=require('./journal-write');
function replayJournal(res,req,receipt){
  const found=receipt&&journalReceipts[receipt.key];
  if(!found)return false;
  const row=jobs.find(j=>j.id===found.id);
  if(!row||found.payload!==receipt.payload){
    res.status(409).json({error:'Zahteva je bila že shranjena. Osveži dnevnike in preveri spremembe.'});
  }else if((row.email!==req.user.email&&!hasManagerRole(req.user))||
    (isProjectLocked(row.projectId)&&!canAccessLockedProject(req.user,row.projectId))){
    res.status(403).json({error:'Ni dovoljenja za ogled dnevnika.'});
  }else res.status(200).json(row);
  return true;
}

// Stage all writes synchronously. A failed inventory change must also cancel
// the corresponding journal entry and leave the request key available.
function commitJournal(next,prev,actor,receipt){
  const row=next||prev;
  const before={jobs,materials,materialTx,journalReceipts};
  if(inboundWrites)throw Error('Zapis že poteka.');
  inboundWrites=new Map();
  try{
    if(next!==prev){
      jobs=prev?(next?jobs.map(j=>j.id===prev.id?next:j):jobs.filter(j=>j.id!==prev.id)):[...jobs,next];
      saveJobs();
      if(prev?.materials?.length||next?.materials?.length){
        materials=materials.map(m=>({...m}));
        materialTx=materialTx.slice();
        upsertMaterialsFromLogs(next?.materials);
        applyJobMaterialsDelta(prev?.materials||[],next?.materials||[],actor,{
          jobId:row.id,projectId:row.projectId,action:!next?'delete':prev?'update':'create'
        });
      }
    }
    if(receipt){
      journalReceipts={...journalReceipts,[receipt.key]:{payload:receipt.payload,id:row.id}};
      writeJSON(P.journalReceipts,journalReceipts);
    }
    importTx.commit(DATA_DIR,inboundWrites,durable.recordGroup);
  }catch(error){
    ({jobs,materials,materialTx,journalReceipts}=before);
    throw error;
  }finally{inboundWrites=null;}
}
function upsertMaterialsFromLogs(mats){
  if (!Array.isArray(mats)) return;
  let changed = false;
  mats.forEach(m=>{
    if (m?.ownership === 'own') return;
    const name = String(m?.name||"").trim();
    if (!name) return;
    const uom  = String(m?.uom||"kos").trim() || "kos";
    const hit = findMaterialById(m.materialId||m.id)||findMaterialByName(name);
    if (!hit){
      materials.push(ensureMaterialShape({ id: crypto.randomUUID(), name, uom, qty:0 }));
      changed = true;
    }
  });
  if (changed) saveMaterials();
}

function restoreStoredThumbs(incoming, existing) {
  const stored = new Map();
  const seen = new WeakSet();
  const visit = node => {
    if (!node || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (typeof node.url === 'string' && typeof node.thumb === 'string' && thumbnails.THUMB_NAME_RE.test(node.thumb)) stored.set(node.url, node.thumb);
    for (const key of Object.keys(node)) visit(node[key]);
  };
  visit(existing);
  const list = Array.isArray(incoming) ? incoming : [];
  for (const item of list) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.url !== 'string') continue;
    // Client thumbs are already stripped. Prior journal photos win; otherwise the upload index.
    const thumb = stored.get(item.url) || thumbnails.lookupUploadThumb(DATA_DIR, item.url);
    if (thumb) item.thumb = thumb;
  }
  return list;
}

app.post("/jobs", authRequired, (req, res) => {
  // NOTE: dateISO omogoÄŤa vnos za pretekli datum (YYYY-MM-DD)
  thumbnails.stripClientThumbs(req.body);
  let fields;
  try { fields = journalFields(prepareJournalMaterials(req.body || {}, {email:req.user.email,canUseOwn:contractor(req.user),companyLine:journalWrite.companyLine(materials,centralCatalog,catalogMaterial)}), projects); }
  catch(e){ return res.status(400).json({error:e.message}); }
  const { projectId, hours, photos: photosBody, timeFrom, timeTo } = req.body || {};
  const { objectId, activity } = fields;
  if (!projectId || !activity) return res.status(400).json({ error: "Manjka projectId ali activity" });
  if(!Number.isFinite(Number(hours))||Number(hours)<=0||Number(hours)>24)return res.status(400).json({error:'Vnesi veljavno število ur (več kot 0 in največ 24).'});

  const targetProject=projects.find(p=>p.id===projectId);
  if(targetProject&&targetProject.locked===true&&!canAccessLockedProject(req.user,projectId))return res.status(403).json({error:'PROJECT_LOCKED'});
  if(!(targetProject&&targetProject.locked!==true)&&!teamAccess.project(req.user,projectId))return res.status(403).json({error:'Projekt ni dodeljen tvoji ekipi.'});

  const email = req.user.email;
  const employee = users[email]?.name || email;
  const receipt=journalWrite.receipt(req);
  if(replayJournal(res,req,receipt))return;

  // omogoÄŤi vnos za pretekli datum (YYYY-MM-DD). ÄŚe ni podan, uporabimo Date.now().
  let tsVal = Date.now();
  const dateISO = (req.body && typeof req.body.dateISO === "string") ? req.body.dateISO.trim() : "";
  if(dateISO){if(!validDate(dateISO))return res.status(400).json({error:'Neveljaven datum dnevnika.'});tsVal=workTimestamp(dateISO);}

  const slot={dateISO:dateISO||journalDay({ts:tsVal}),ts:tsVal,timeFrom:String(timeFrom||'').trim(),timeTo:String(timeTo||'').trim()};
  const duplicateReview=journalDuplicates.review({fields,projectId,email,jobs,slot,materials,catalog:centralCatalog,actor:email,decisions:req.body.materialDuplicateDecisions});
  if(duplicateReview.conflicts.length)return res.status(409).json({error:'Drug sodelavec je za ta objekt že vpisal enak ali podoben material. Preveri porabo.',code:'JOURNAL_MATERIAL_REVIEW_REQUIRED',conflicts:visibleDuplicateConflicts(req,duplicateReview.conflicts)});
  fields=duplicateReview.fields;
  const mats=fields.materials;

  const service=centralCatalog.items.find(c=>c.id===req.body?.serviceCatalogId&&c.kind!=='MATERIAL'&&['h','ura'].includes(c.uom.toLowerCase()))||centralCatalog.items.find(c=>c.defaultWorkRate);
  if(req.body?.serviceCatalogId&&service?.id!==req.body.serviceCatalogId)return res.status(400).json({error:'Izbrana storitev ne obstaja v centralnem ceniku.'});
  const prior = jobs.find(j => journalGrouping.sameInterval({ email, projectId, dateISO: dateISO || journalDay({ ts: tsVal }), ts: tsVal, timeFrom: String(timeFrom || ''), timeTo: String(timeTo || '') }, j));
  const photos = restoreStoredThumbs(Array.isArray(photosBody) ? photosBody : [], prior && prior.photos);
  const item = {
    id: crypto.randomUUID(),
    projectId,
    ...fields,
    materialDuplicateReviews:duplicateReview.audit,
    objectId: String(objectId || ""),
    activity: String(activity).trim(),
    hours: Number(hours || 0),
    timeFrom:slot.timeFrom,timeTo:slot.timeTo,
    serviceCatalogId:service?.id||'',serviceName:service?.name||'',serviceRate:service?.activePrice!=null&&Number.isFinite(Number(service.activePrice))?Number(service.activePrice):null,serviceVat:service?.vat??22,
    materials:mats,
    photos,
    email,
    employee,
    ts: tsVal,
    dateISO: dateISO || journalDay({ts:tsVal}),createdAt:Date.now()
  };

  const protectedIds=new Set([...finDocs,...workSettlements].flatMap(d=>d.sourceJobIds||[]));
  const grouping=journalGrouping.planAppend(item,jobs,projects,protectedIds);
  if(grouping.action==='conflict')return res.status(409).json({error:grouping.error,code:'JOURNAL_INTERVAL_EXISTS',jobIds:grouping.ids});
  const savedItem=grouping.job;
  try{
    commitJournal(savedItem,grouping.action==='unchanged'?savedItem:grouping.previous,email,receipt);
  }catch(e){
    console.error('POST /jobs',e);
    return res.status(500).json({error:'Dnevnik in zaloga nista bila shranjena. Poskusi znova.'});
  }
  res.status(grouping.action==='create'?201:200).json(savedItem);
});

app.get("/jobs", authRequired, (req, res) => {
  const from = Number(req.query.from || 0);
  const to   = Number(req.query.to   || 32503680000000);
  const emailQ = String(req.query.email || "");
  const projectId = String(req.query.projectId || "");

  // Owner/CEO/vodja -> vidi vse, raÄŤunovodja -> vidi vse (tudi zaklenjene projekte)
  const isPriv = hasManagerRole(req.user) || hasAccountantRole(req.user);
  const myEmail = req.user.email;

  let list = jobs
    .filter(j => teamAccess.journal(req.user,j) || canReadOwnJob(req.user,j))
    .filter(j => j.ts >= from && j.ts <= to)
    .filter(j => !projectId || j.projectId === projectId);

  if (!isPriv) {
    // navaden zaposleni vidi samo svoje + ne zaklenjene projekte
    list = list
      .filter(j => j.email === myEmail)
      .filter(j => !isProjectLocked(j.projectId));
  } else {
    // admin / raÄŤunovodja: opcijsko filtriraj po zaposlenem
    if (emailQ) list = list.filter(j => j.email === emailQ);
  }

  list=list.filter(j=>!req.query.id||j.id===req.query.id);
  if(req.query.summary==='hours')return res.json(require('./journal-summary').hours(list));
  if(req.query.summary==='materials')return res.json(require('./journal-summary').materials(list,req.query.mode));
  list = list.sort((a, b) => b.ts - a.ts);
  require('./paging').send(req,res,list);
});


app.put("/jobs/:id", authRequired, (req, res) => {
  try {
    if (typeof thumbnails !== 'undefined') thumbnails.stripClientThumbs(req.body);
    const id = req.params.id;
    const idx = jobs.findIndex(j => j.id === id);
    if (idx === -1) return res.status(404).json({ error: "Dnevnik ne obstaja" });

    const baseline=jobs[idx];
    const j={...baseline};
    const admin = hasManagerRole(req.user);
    const owner = j.email === req.user.email;
    if (!admin && !owner) return res.status(403).json({ error: "Ni dovoljenja" });

    const { projectId, objectId, activity, hours, materials: mats, photos, dateISO, timeFrom, timeTo } = req.body || {};
    if(isProjectLocked(j.projectId)&&!canAccessLockedProject(req.user,j.projectId))return res.status(403).json({error:'PROJECT_LOCKED'});
    if(typeof projectId==='string'&&projectId.trim()){
      const nextId=projectId.trim();
      if(isProjectLocked(nextId)&&!canAccessLockedProject(req.user,nextId))return res.status(403).json({error:'PROJECT_LOCKED'});
      const unlocked=projects.some(p=>p.id===nextId&&p.locked!==true);
      if(!teamAccess.project(req.user,nextId)&&!(owner&&unlocked))return res.status(403).json({error:'Projekt ni dodeljen tvoji ekipi.'});
    }
    const receipt=journalWrite.receipt(req);
    if(replayJournal(res,req,receipt))return;
    if(hours!==undefined&&(!Number.isFinite(Number(hours))||Number(hours)<=0||Number(hours)>24))return res.status(400).json({error:'Vnesi veljavno število ur (več kot 0 in največ 24).'});
    if(dateISO&&!validDate(dateISO.trim()))return res.status(400).json({error:'Neveljaven datum dnevnika.'});
    let fields;
    try { fields = journalFields(prepareJournalMaterials({...j,...req.body}, {email:j.email,canUseOwn:contractor(users[j.email])||(j.materials||[]).some(m=>m.ownership==='own'),companyLine:journalWrite.companyLine(materials,centralCatalog,catalogMaterial,baseline)}), projects, { allowHistoricalProject: !projectId || projectId === j.projectId }); }
    catch(e){ return res.status(400).json({error:e.message}); }
    const updatedSlot={...j,projectId:projectId?.trim()||j.projectId,dateISO:dateISO?.trim()||journalDay(j),
      timeFrom:typeof timeFrom==='string'?timeFrom.trim():j.timeFrom,timeTo:typeof timeTo==='string'?timeTo.trim():j.timeTo};
    const collision=jobs.find(other=>other.id!==j.id&&journalGrouping.sameInterval(updatedSlot,other));
    if(collision)return res.status(409).json({error:'Za isti projekt, datum in termin že obstaja drug dnevnik tega zaposlenega. Uredi obstoječi dnevnik.',code:'JOURNAL_INTERVAL_EXISTS',jobIds:[collision.id]});

    const duplicateReview=journalDuplicates.review({fields,projectId:updatedSlot.projectId,email:j.email,jobs,baseline,slot:updatedSlot,materials,catalog:centralCatalog,actor:req.user.email,decisions:req.body.materialDuplicateDecisions});
    if(duplicateReview.conflicts.length)return res.status(409).json({error:'Drug sodelavec je za ta objekt že vpisal enak ali podoben material. Preveri porabo.',code:'JOURNAL_MATERIAL_REVIEW_REQUIRED',conflicts:visibleDuplicateConflicts(req,duplicateReview.conflicts)});
    fields=duplicateReview.fields;

    if (typeof projectId === "string" && projectId.trim()) j.projectId = projectId.trim();
    if (typeof objectId === "string") j.objectId = objectId.trim();
    if (typeof activity === "string") j.activity = activity.trim();
    if (typeof timeFrom === "string") j.timeFrom = timeFrom.trim();
    if (typeof timeTo === "string") j.timeTo = timeTo.trim();
    if (typeof hours !== "undefined" && !Number.isNaN(Number(hours))) j.hours = Number(hours);
    if (Array.isArray(mats)) j.materials = mats;
    if (Array.isArray(photos)) j.photos = typeof restoreStoredThumbs === 'function' ? restoreStoredThumbs(photos, j.photos) : photos;
    if (fields) Object.assign(j, fields);
    if(duplicateReview.audit.length)j.materialDuplicateReviews=[...(j.materialDuplicateReviews||[]),...duplicateReview.audit.map(a=>({...a,reviewedBy:req.user.email}))];

    if (typeof dateISO === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateISO.trim())) {
      j.dateISO=dateISO.trim();j.ts=workTimestamp(j.dateISO);
    }

    j.dateISO ||= journalDay(j);j.updatedAt=Date.now();
    commitJournal(j,baseline,req.user.email,receipt);
    res.json(j);
  } catch (e) {
    console.error("PUT /jobs/:id error:", e);
    res.status(500).json({ error: "Napaka pri posodobitvi dnevnika" });
  }
});

app.delete("/jobs/:id", authRequired, (req, res) => {
  try {
    const id = req.params.id;
    const idx = jobs.findIndex(j => j.id === id);
    if (idx === -1) return res.status(404).json({ error: "Dnevnik ne obstaja" });

    const j = jobs[idx];
    const admin = hasManagerRole(req.user);
    const owner = j.email === req.user.email;
    if (!admin && !owner) return res.status(403).json({ error: "Ni dovoljenja" });
    if(isProjectLocked(j.projectId)&&!canAccessLockedProject(req.user,j.projectId))return res.status(403).json({error:'PROJECT_LOCKED'});

    commitJournal(null,j,req.user.email);
    res.status(204).end();
  } catch (e) {
    console.error("DELETE /jobs/:id error:", e);
    res.status(500).json({ error: "Napaka pri brisanju dnevnika" });
  }
});

// ---- upload fotografij ----
app.post("/upload", authRequired, upload.array("photos", 10), async (req, res) => {
  const files = [];
  for (const f of req.files || []) {
    const fileUrl = `/uploads/${f.filename}`;
    const item = { url: fileUrl, name: projectDisplayName(f.originalname), size: f.size, mime: f.mimetype };
    try {
      const generated = await thumbnails.createThumbnail(f.path, DATA_DIR);
      if (generated?.thumb) {
        item.thumb = generated.thumb;
        thumbnails.recordUploadThumb(DATA_DIR, fileUrl, generated.thumb);
      }
    } catch {}
    files.push(item);
  }
  res.json({ files });
});

// ---- helper: normalizacija people -> email ----
function toEmailLike(val) {
  if (!val) return val;
  const s = String(val).trim();
  if (!s) return s;
  if (s.includes("@")) return s.toLowerCase();
  const hit = Object.entries(users).find(([,u]) => (u?.name || "").toLowerCase() === s.toLowerCase());
  return hit ? hit[0].toLowerCase() : s;
}

// ---- Workplan (meseÄŤni plan) ----

function planTodoAudience(todo){
  return todo && todo.audience === "accountant" ? "accountant" : "workers";
}
function userIsAccountant(user){
  const roles = user?.roles || [];
  return roles.includes("racunovodja") || roles.includes("računovodja");
}
function planTodoVisible(todo, user){
  if(!todo || !teamAccess.project(user, todo.projectId)) return false;
  const audience = planTodoAudience(todo);
  if(isOwnerOrCEO(user)) return true;
  if(userIsAccountant(user)) return audience === "accountant";
  if(audience === "accountant") return false;
  if(hasManagerRole(user)) return true;
  const email = String(user?.email || "").toLowerCase();
  if(String(todo.by || "").toLowerCase() === email) return true;
  return Array.isArray(todo.people) && todo.people.map(x => String(x).toLowerCase()).includes(email);
}

app.get("/workplan/todos", authRequired, (req, res) => {
  const planId = String(req.query.planId || "").trim();
  const projectId=String(req.query.projectId||''),objectId=String(req.query.objectId||'');
  if (!planId&&!projectId) return res.status(400).json({ error: "Izberi projekt." });
  const list = (todos || [])
    .filter(t => require('./planning-tools').objectScope(t,{planId,projectId,objectId}))
    .filter(t => !t || t.audience !== "accountant" || isOwnerOrCEO(req.user) || userIsAccountant(req.user))
    .filter(t => planTodoVisible(t, req.user))
    .sort((a,b)=> (a.done === b.done ? (a.ts||0)-(b.ts||0) : (a.done ? 1 : -1)));
  require('./paging').send(req,res,list);
});

app.post("/workplan/todos", authRequired, (req, res) => {
  const planId = String(req.body?.planId || "").trim();
  const projectId = String(req.body?.projectId || "").trim();
  const text = String(req.body?.text || "").trim();
  if(!teamAccess.project(req.user,projectId))return res.status(403).json({error:'Projekt ni dodeljen tvoji ekipi.'});
  if (!planId) return res.status(400).json({ error: "Manjka planId" });
  if (!text) return res.status(400).json({ error: "Manjka text" });
  const objectId=String(req.body.objectId||'');
  if(!projects.some(p=>p.id===projectId&&(!objectId||(p.objects||[]).some(o=>o.id===objectId))))return res.status(400).json({error:'Izberi veljaven projekt in objekt.'});
  const item = {
    id: crypto.randomUUID(),
    planId,
    projectId,
    objectId,
    text,
    done: false,
    ts: Date.now(),
    by: req.user.email,
    due: null,
    priority: normalizePriority(req.body?.priority),
    doneAt: null,
    audience: "workers",
    source: "workplan",
  };
  todos.push(item);
  saveTodos();
  res.status(201).json(item);
});

app.patch("/workplan/todos/:tid", authRequired, (req, res) => {
  const i = todos.findIndex(t => t.id === req.params.tid && t.planId);
  if (i === -1) return res.status(404).json({ error: "Ni naloge" });
  if (!planTodoVisible(todos[i], req.user)) return res.status(403).json({ error: "Ni dovoljenja" });
  if(typeof req.body?.text==='string'&&!req.body.text.trim())return res.status(400).json({error:'Vnesi besedilo naloge.'});
  if(!todoPolicy.canEdit(req.user)&&Object.keys(req.body||{}).some(key=>key!=='done'))return res.status(403).json({error:'Študent ne more urejati To-Do nalog.'});
  const reopenError=todoPolicy.transitionError(todos[i],req.body?.done,Date.now(),req.user);
  if(reopenError)return res.status(403).json({error:reopenError,code:'TODO_REOPEN_WINDOW_CLOSED'});
  if (typeof req.body?.text === "string") todos[i].text = req.body.text.trim();
  if (typeof req.body?.done === "boolean") {
    todoPolicy.setDone(todos[i],req.body.done,Date.now(),req.user);
  }
  if (typeof req.body?.priority !== "undefined") todos[i].priority = normalizePriority(req.body.priority);
  saveTodos();
  res.json(todos[i]);
});

app.delete("/workplan/todos/:tid", authRequired, (req, res) => {
  if(!todoPolicy.canEdit(req.user))return res.status(403).json({error:"Študent ne more brisati To-Do nalog."});
  const i = todos.findIndex(t => t.id === req.params.tid && t.planId);
  if (i === -1) return res.status(404).json({ error: "Ni naloge" });
  if(!planTodoVisible(todos[i],req.user))return res.status(403).json({error:'Ni dovoljenja.'});
  const owner = String(todos[i].by || "").toLowerCase() === String(req.user.email || "").toLowerCase();
  if (!owner && !hasManagerRole(req.user) && !isOwnerOrCEO(req.user)) return res.status(403).json({ error: "Ni dovoljenja" });
  todos.splice(i, 1);
  saveTodos();
  res.status(204).end();
});

function ensurePlanItemId(it){
  return { ...it, id: it?.id || crypto.randomUUID(), people: Array.isArray(it?.people) ? it.people.map(toEmailLike) : [] };
}

function workplanYearMonth(start) {
  if (typeof start !== "string") return "";
  const match = /^(\d{4}-(?:0[1-9]|1[0-2]))(?:-(?:0[1-9]|[12]\d|3[01]))?$/.exec(start);
  if (!match) return "";
  const yearMonth = match[1];
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(yearMonth) ? yearMonth : "";
}

app.get("/workplan/month", authRequired, (req, res) => {
  try {
    const { start } = req.query;
    if (!start) return res.status(400).json({ error: "Manjka parameter start" });
    const yearMonth = workplanYearMonth(start);
    if (!yearMonth) return res.status(400).json({ error: "INVALID_MONTH" });
    const planFile = path.join(P.workplans, `plan-${yearMonth}.json`);
    if(isTvOnly(req.user)){
      const raw=fs.existsSync(planFile)?JSON.parse(fs.readFileSync(planFile,'utf8')):{days:{}};
      const source=raw&&raw.days&&typeof raw.days==='object'&&!Array.isArray(raw.days)?raw.days:{};
      const days={};
      for(const dayKey of Object.keys(source)){
        const items=Array.isArray(source[dayKey])?source[dayKey]:[];
        days[dayKey]=items.filter(it=>!projects.some(p=>p&&p.id===it?.projectId&&p.locked===true)).map(tvPlanItem);
      }
      return res.json({days});
    }
    if (fs.existsSync(planFile)) {
      const raw = JSON.parse(fs.readFileSync(planFile, "utf8"));
      if (raw && raw.days) {
        let changed = false;
        for (const dayKey of Object.keys(raw.days)) {
          raw.days[dayKey] = (raw.days[dayKey] || []).map(it => {
            if (!it?.id) changed = true;
            return ensurePlanItemId(it);
          });
        }
        if (changed) writeJSON(planFile, raw);
      }
      return res.json(teamAccess.viewPlan(req.user,raw || { days: {} }));
    }
    res.json({ days: {} });
  } catch (e) {
    console.error("GET /workplan/month error:", e);
    res.status(500).json({ error: "Napaka pri branju plana" });
  }
});

app.put("/workplan/month", authRequired, (req, res) => {
  try {
    const { start, days } = req.body || {};
    if (!start || typeof days !== "object") return res.status(400).json({ error: "Manjka parameter start ali days" });

    const yearMonth = String(start).slice(0, 7);
    const planFile = path.join(P.workplans, `plan-${yearMonth}.json`);

    const current = fs.existsSync(planFile) ? JSON.parse(fs.readFileSync(planFile, "utf8")) : { days: {} };
    if (!current.days) current.days = {};

    const isManager = hasManagerRole(req.user);
    // Keep existing history intact when editing another assignment in the same month.
    function hasIneligibleAddition(incoming) {
      return Object.entries(incoming).some(([date, items]) => items.some(item => {
        const old = (current.days[date] || []).find(x => x.id === item.id);
        return (item.people || []).some(email => !old?.people?.includes(email) && !require("./team-planner").eligible(users[email]));
      }));
    }
    if(teamPolicy.leaderRole(req.user)&&teamAccess.led(req.user).length){
      try{
        for(const items of Object.values(days))for(const item of items||[])if(projects.some(p=>p.id===item?.projectId&&p.locked===true))return res.status(403).json({error:'PROJECT_LOCKED'});
        for(const items of Object.values(days))for(const item of items||[])if(!item.id)item.id=crypto.randomUUID();
        const merged=teamAccess.mergePlan(req.user,current,days,yearMonth);
        if (hasIneligibleAddition(merged.days)) return res.status(400).json({error:"Oseba nima delovne vloge za plan."});
        writeJSON(planFile,merged);return res.json({success:true,mode:'team-merge'});
      }catch(e){return res.status(403).json({error:e.message});}
    }
    if (isManager) {
      const normalized = { days: {} };
      for (const dayKey of Object.keys(days)) {
        const arr = Array.isArray(days[dayKey]) ? days[dayKey] : [];
        normalized.days[dayKey] = arr.map(ensurePlanItemId);
      }
      if (hasIneligibleAddition(normalized.days)) return res.status(400).json({error:"Oseba nima delovne vloge za plan."});
      writeJSON(planFile, normalized);
      return res.json({ success: true, mode: "replace" });
    }

    // zaposleni: posodobijo samo svoj status
    const email = req.user.email.toLowerCase();
    for (const dayKey of Object.keys(days || {})) {
      const incomingArr = Array.isArray(days[dayKey]) ? days[dayKey] : [];
      const existingArr = Array.isArray(current.days[dayKey]) ? current.days[dayKey] : [];
      for (const inc of incomingArr) {
        const ex = existingArr.find(item => item?.id && item.id === inc?.id);
        if (ex && projects.some(p => p.id === ex.projectId && p.locked === true)) return res.status(403).json({ error: "PROJECT_LOCKED" });
      }
    }
    const merged = { days: { ...current.days } };
    for (const dayKey of Object.keys(days || {})) {
      const incomingArr = Array.isArray(days[dayKey]) ? days[dayKey] : [];
      const existingArr = Array.isArray(merged.days[dayKey]) ? merged.days[dayKey] : [];
      const max = Math.min(incomingArr.length, existingArr.length);
      for (let i = 0; i < max; i++) {
        const inc = incomingArr[i] || {};
        const matched=existingArr.findIndex(item=>item.id&&item.id===inc.id);
        if(matched<0)continue;
        const ex  = existingArr[matched] || {};
        ex.people = Array.isArray(ex.people) ? ex.people.map(toEmailLike) : [];
        if (ex.people.includes(email)) {
          const incStatuses = inc.statuses || {};
          if (Object.prototype.hasOwnProperty.call(incStatuses, email)) {
            ex.statuses = ex.statuses || {};
            const current = ex.statuses[email] || 'V teku';
            const incoming = incStatuses[email];
            if (!(current === 'Opravljeno' && incoming !== 'Opravljeno')) {
              ex.statuses[email] = incoming;
            }
            existingArr[matched] = ex;
          }
        }
      }
      merged.days[dayKey] = existingArr;
    }
    writeJSON(planFile, merged);
    res.json({ success: true, mode: "merge-status" });
  } catch (e) {
    console.error("PUT /workplan/month error:", e);
    res.status(500).json({ error: "Napaka pri shranjevanju plana" });
  }
});

function readPlanRange(from, to) {
  const days = {};
  const months = [];
  for (const date of teamPlan.eachDate(from, to)) {
    const month = teamPlan.monthKey(date);
    if (!months.includes(month)) months.push(month);
  }
  for (const month of months) {
    const raw = readJSON(path.join(P.workplans, "plan-" + month + ".json"), null);
    const stored = raw && raw.days && typeof raw.days === "object" && !Array.isArray(raw.days) ? raw.days : null;
    if (!stored) continue;
    for (const date of Object.keys(stored)) {
      if (date < from || date > to || !teamPlan.isIsoDate(date)) continue;
      days[date] = stored[date];
    }
  }
  return days;
}
function planError(res, error) {
  if (!error || !error.status) {
    console.error("team-plan", error);
    return res.status(500).json({ error: "PLAN_FAILED" });
  }
  return res.status(error.status).json({ error: error.code || "INVALID_PLAN", code: error.code || "INVALID_PLAN" });
}
function projectClosedForPlan(project) {
  const status = String(project && (project.status || project.state) || "").toLowerCase();
  return !!(project && (project.completed || project.done || status === "done" || status === "completed" || status === "zaključen"));
}
function openTeamPlanTodos(list, projectList) {
  const projectsById = new Map();
  for (const project of Array.isArray(projectList) ? projectList : []) {
    if (!project || project.id == null || project.locked === true || projectClosedForPlan(project)) continue;
    projectsById.set(String(project.id), project);
  }
  const open = [];
  for (const todo of Array.isArray(list) ? list : []) {
    if (!todo || typeof todo !== "object" || Array.isArray(todo)) continue;
    if (todo.audience === "accountant") continue;
    if (todo.done === true || todo.completed === true) continue;
    const status = String(todo.status || todo.state || "").toLowerCase();
    if (status === "done" || status === "completed") continue;
    const projectId = todo.projectId == null ? "" : String(todo.projectId);
    if (!projectsById.has(projectId)) continue;
    const item = { projectId, priority: typeof todo.priority === "string" ? todo.priority : "" };
    if (typeof todo.objectId === "string") item.objectId = todo.objectId;
    if (todo.audience === "workers" && !todo.planId && typeof todo.text === "string") {
      item.audience = "workers";
      item.text = todo.text;
      item.due = require("./planning-tools").dueDate(todo.due);
    }
    open.push(item);
  }
  return open;
}
app.post("/workplan/team-plan/propose", authRequired, (req, res) => {
  if (!isOwnerOrCEO(req.user)) return res.status(403).json({ error: "Ni dovoljenja" });
  try {
    const body = req.body || {};
    const range = teamPlan.assertRange(body.from, body.to);
    const existingDays = readPlanRange(range.from, range.to);
    const safeLeaves = (leaves || []).map(leave => ({ email: leave && leave.email, status: leave && leave.status, from: leave && leave.from, to: leave && leave.to }));
    const proposal = {
      from: range.from,
      to: range.to,
      projectIds: body.projectIds,
      keepExisting: body.keepExisting,
      mode: body.mode
    };
    if (body && Object.prototype.hasOwnProperty.call(body, "crewByProject")) proposal.crewByProject = body.crewByProject;
    res.json(teamPlan.propose(proposal, {
      projects,
      teams,
      users,
      leaves: safeLeaves,
      existingDays,
      todos: openTeamPlanTodos(todos, projects)
    }));
  } catch (error) {
    planError(res, error);
  }
});
app.post("/workplan/team-plan/apply", authRequired, (req, res) => {
  if (!isOwnerOrCEO(req.user)) return res.status(403).json({ error: "Ni dovoljenja" });
  try {
    const ready = teamPlan.buildApply(req.body || {}, { projects, users, teams, leaves, loadExisting: readPlanRange });
    const months = ready.mode === "merge"
      ? [...new Set(Object.keys(ready.days).map(date => teamPlan.monthKey(date)))]
      : [...new Set(ready.dates.map(date => teamPlan.monthKey(date)))];
    let daysUpdated = 0;
    for (const month of months) {
      const file = path.join(P.workplans, "plan-" + month + ".json");
      const current = readJSON(file, { days: {} });
      const base = current && typeof current === "object" && !Array.isArray(current) ? current : { days: {} };
      const days = base.days && typeof base.days === "object" && !Array.isArray(base.days) ? { ...base.days } : {};
      const monthDates = ready.mode === "merge" ? Object.keys(ready.days).filter(date => teamPlan.monthKey(date) === month) : ready.dates.filter(date => teamPlan.monthKey(date) === month);
      for (const date of monthDates) {
        const incoming = (ready.days[date] || []).map(ensurePlanItemId);
        if (ready.mode === "merge") days[date] = (Array.isArray(days[date]) ? days[date] : []).concat(incoming);
        else days[date] = incoming;
        daysUpdated += 1;
      }
      writeJSON(file, { ...base, days });
    }
    res.json({ ok: true, monthsUpdated: months, daysUpdated });
  } catch (error) {
    planError(res, error);
  }
});

// ===== FINANCE STORAGE (JSON persistenca) =====
const FIN = {
  customers: path.join(DATA_DIR, "finance_customers.json"),
  services: path.join(DATA_DIR, "finance_services.json"),
  materialPrices: path.join(DATA_DIR, "finance_material_prices.json"),
  docs: path.join(DATA_DIR, "finance_docs.json"),
  settings: path.join(DATA_DIR, "finance_settings.json"),
  accounts: path.join(DATA_DIR, "finance_accounts.json"),
  transactions: path.join(DATA_DIR, "finance_transactions.json"),
  received: path.join(DATA_DIR, "finance_received.json"),
  learned: path.join(DATA_DIR, "finance_learned.json"),
};

let finCustomers = readJSON(FIN.customers, []);
let finServices = readJSON(FIN.services, []);
let finMaterialPrices = readJSON(FIN.materialPrices, { byId: {} });
let finDocs = readJSON(FIN.docs, []);
let finSettings = readJSON(FIN.settings, {});
const bankAccounts=require('./bank-accounts');
let finAccounts=readJSON(FIN.accounts,[]);
let finTransactions = readJSON(FIN.transactions, []);
let finReceived = readJSON(FIN.received, []);
let finLearned = readJSON(FIN.learned, { invoiceSuppliers:{}, priceSources:[] });
// Keep earlier Finance records visible without changing their original stores.
const legacyPayments=readJSON(path.join(DATA_DIR,'finance_payments.json'),[]);
for(const r of readJSON(path.join(DATA_DIR,'finance_incoming_invoices.json'),[]))if(!finReceived.some(x=>x.id===r.id))finReceived.push({...r,supplier:r.supplierName||r.supplier||'',vatId:r.supplierVatId||'',no:r.invoiceNo||r.no||'',date:r.issueDate||r.date||'',amount:r.totalGross??r.amount??0,net:r.netAmount??r.net??0,sourceFile:r.fileUrl||'',legacyStatus:r.status,status:/plačano/i.test(r.status)?'Plačano':/pregled/i.test(r.status)?'Za pregled':'Odprto',legacySource:'finance_incoming_invoices'});
for(const s of readJSON(path.join(DATA_DIR,'finance_settlements.json'),[]))if(!finDocs.some(x=>x.id===s.id))finDocs.push({...s,type:'internal',no:s.no||'',date:s.date||(s.createdAt?new Date(s.createdAt).toISOString().slice(0,10):''),project:s.projectName||'',items:s.lines||[],priceSnapshot:JSON.parse(JSON.stringify(s.lines||[])),legacySource:'finance_settlements'});

const saveFinCustomers = () => {writeJSON(FIN.customers, finCustomers);refreshFinanceSearch();};
const saveFinServices = () => writeJSON(FIN.services, finServices);
const saveFinMaterialPrices = () => writeJSON(FIN.materialPrices, finMaterialPrices);
const financeSearch=require('./finance-search');
let financeSearchDirty=true;
function refreshFinanceSearch(){financeSearchDirty=true;}
function ensureFinanceSearch(){
 if(!financeSearchDirty)return;
 const docs=(finDocs||[]).map(d=>({...d,searchKind:'document'}));
 const editors=(settlementEditors||[]).map(d=>({...d,type:'internal',searchKind:'editor'}));
 const works=(workSettlements||[]).map(d=>({...d,type:'internal',searchKind:'settlement'}));
 const received=finReceived.map(d=>({...d,searchKind:'received',type:'received'}));
 const transactions=finTransactions.map(t=>({...t,searchKind:'transaction',type:'transaction'}));
 const customers=finCustomers.map(c=>({...c,searchKind:'customer',type:'customer'}));
 const catalog=(centralCatalog.items||[]).filter(c=>!c.archived&&!c.archivedAt&&c.active!==false).map(c=>({...c,searchKind:'catalog',type:'catalog',targetId:c.serviceId||c.materialId||c.id}));
 financeSearch.rebuild([...docs,...editors,...works,...received,...transactions,...customers,...catalog]);financeSearchDirty=false;
}
// Publish only after a successful write. Imports stage writeJSON in their own
// transaction, while ordinary edits persist counters with the document list.
const electronicInvoice=require('./e-invoice');
function saveFinDocs(next=finDocs,{counters=false,xmlFiles=new Map()}={}){
  if(counters){
    const settings=structuredClone(finSettings);
    syncFinanceCountersFromDocs(next,settings);
    importTx.commit(DATA_DIR,new Map([[FIN.docs,next],[FIN.settings,settings],...xmlFiles]),durable.recordGroup);
    finSettings=settings;
  }else writeJSON(FIN.docs,next);
  finDocs=next;
  refreshFinanceSearch();
}
const financePdfLib=require('./finance-pdf');const financePdf=financePdfLib.create({dataDir:DATA_DIR,webDir:WEB_DIR,drive:driveArchive});
const upnQr=require('./upn-qr');
const documentCheck=require('./legal/document-check');
const legalSnapshot=require('./legal/snapshot');
async function archiveFinancePdf(kind,record){if(record.importedOriginal)return null;try{return await financePdf.prepare(kind,record,{retry:true});}catch(e){if(record.pdfArchive?.pdfSha256)return null;record.pdfArchive={status:'error',error:e.message};return null;}}
const saveFinSettings = () => writeJSON(FIN.settings, finSettings);
const saveFinTransactions = () => {writeJSON(FIN.transactions, finTransactions);refreshFinanceSearch();};
const saveFinReceived = () => {writeJSON(FIN.received, finReceived);refreshFinanceSearch();};
const saveFinLearned = () => writeJSON(FIN.learned, finLearned);

const FIN_DOC_TYPES = new Set(["invoice", "proforma", "advance", "credit", "offer", "internal"]);
// Separate official series. Invoice stays unprefixed; the others use one letter so numbers cannot collide.
const FIN_DOC_SERIES = {invoice:'', proforma:'P', advance:'A', credit:'D', offer:'O', internal:'I'};
function normalizeFinDocType(type){
  const t = String(type || "invoice").toLowerCase();
  if(t.includes("pred") || t === "proforma") return "proforma";
  if(t.includes("avan") || t === "advance") return "advance";
  if(t.includes("dobrop") || t === "credit" || t === "credit_note" || t === "credit-note") return "credit";
  if(t.includes("ponud") || t === "offer") return "offer";
  if(t.includes("intern") || t === "internal") return "internal";
  return "invoice";
}
function parseFinDocNo(no){
  const m = String(no || "").trim().match(/^([A-Z]?)(\d+)\/(\d{4})$/);
  if(!m) return null;
  const seq = Number(m[2]), year = Number(m[3]);
  if(!Number.isInteger(seq)||seq<1||!Number.isInteger(year)) return null;
  return { prefix:m[1], seq, year };
}
function formatFinDocNo(type, seq, year){
  const prefix = FIN_DOC_SERIES[normalizeFinDocType(type)] || '';
  return prefix + String(seq).padStart(3,'0') + '/' + String(year);
}
function finDocDraft(d){return String(d?.status||'').toLowerCase()==='osnutek';}
function finDocYear(d){
  const date = String(d?.date||'');
  if(!require('./journal-date').validDate(date)) return null;
  const year = Number(date.slice(0,4));
  return year>=2000&&year<=2199 ? year : null;
}
function maxSeriesSeq(docs, prefix, year, ignoreIds){
  let max = 0;
  for(const d of docs||[]){
    if(d?.external===true&&!d.importedOriginal||finDocDraft(d)||ignoreIds?.has(d.id)) continue;
    const parsed = parseFinDocNo(d.no||d.number||d.docNo);
    if(d.importedOriginal&&FIN_DOC_SERIES[normalizeFinDocType(d.type)]!==prefix)continue;
    if(parsed&&parsed.prefix===prefix&&parsed.year===year&&parsed.seq>max) max=parsed.seq;
  }
  return max;
}
function syncFinanceCountersFromDocs(docs=finDocs,settings=finSettings){
  settings.docCounters ||= {};
  for(const type of FIN_DOC_TYPES) settings.docCounters[type] ||= {};
  for(const d of docs || []){
    if(d.external===true&&!d.importedOriginal) continue;
    const type = normalizeFinDocType(d.type || d.docType);
    const parsed = parseFinDocNo(d.no || d.number || d.docNo);
    if(!parsed||parsed.prefix!==(FIN_DOC_SERIES[type]||'')) continue;
    const prev = Number(settings.docCounters[type][parsed.year] || 0);
    settings.docCounters[type][parsed.year] = Math.max(prev, parsed.seq);
  }
}
let financeWriteTail = Promise.resolve();
function withFinanceWrite(fn){
  const run = financeWriteTail.then(fn, fn);
  financeWriteTail = run.then(()=>{}, ()=>{});
  return run;
}
function nextObrNumber(list, year){
  let max = 0;
  for(const row of list||[]){
    const m = String(row.number||'').match(new RegExp('^OBR-'+year+'-(\\d+)$'));
    if(m) max = Math.max(max, Number(m[1]));
  }
  return `OBR-${year}-${String(max+1).padStart(4,'0')}`;
}
function normalizeFinanceDocs(list){
  // Never silently discard historical records that happen to share a number.
  return (Array.isArray(list) ? list : []).map(d => ({ ...d, type: normalizeFinDocType(d.type || d.docType) }));
}
function financeAccess(req,res,next){
  if(!req.user.roles.some(r=>['Owner','CEO','racunovodja','računovodja','finance'].includes(r)))return res.status(403).json({error:'FINANCE_ACCESS_DENIED'});
  return FINANCE_REQUIRE_2FA?finance2faRequired(req,res,next):next();
}

app.get("/finance/customers", authRequired, financeAccess, (req,res)=> res.json(finCustomers || []));
app.put("/finance/customers", authRequired, financeAccess, (req,res)=>{
  finCustomers = Array.isArray(req.body) ? req.body : [];
  saveFinCustomers();
  logFinance("put_customers", { by:req.user.email, count: finCustomers.length });
  res.json(finCustomers);
});

app.get("/finance/services", authRequired, financeAccess, (req,res)=> res.json(finServices || []));
app.put("/finance/services", authRequired, financeAccess, (req,res)=>{
  if(!Array.isArray(req.body))return res.status(400).json({error:'Pričakovan seznam storitev.'});
  for(const row of req.body){if(!Number.isFinite(parseMoneySI(row.price))||parseMoneySI(row.price)<0)return res.status(400).json({error:'Neveljavna cena storitve.'});}
  for(const row of req.body){const old=finServices.find(x=>x.id===row.id);if(old&&(old.name!==row.name||old.category!==row.category||old.price!==row.price))rememberRule({type:'catalog-confirmation',from:old.name,to:row.name,category:row.category||'',price:parseMoneySI(row.price),uom:row.uom||''},req.user.email);row.price=parseMoneySI(row.price);}
  finServices = Array.isArray(req.body) ? req.body : [];
  saveFinServices();
  syncCatalogFromLegacy(true);
  logFinance("put_services", { by:req.user.email, count: finServices.length });
  res.json(finServices);
});

app.get("/finance/material-prices", authRequired, financeAccess, (req,res)=> res.json(finMaterialPrices || { byId:{} }));
app.put("/finance/material-prices", authRequired, financeAccess, (req,res)=>{
  const values=req.body?.byId;
  if(!values||typeof values!=='object'||Array.isArray(values))return res.status(400).json({error:'Preveri cene materiala.'});
  const byId={...finMaterialPrices.byId};
  const next=structuredClone(materials),catalog=structuredClone(centralCatalog);
  const links=new Map(catalog.items.filter(c=>c.materialId).map(c=>[c.materialId,c]));
  const known=new Map(next.map(m=>[m.id,m]));
  for(const [id,value] of Object.entries(values)){
    const row=known.get(id),item=links.get(id);
    if(!row||!item)return res.status(409).json({error:'Artikel se je spremenil. Osveži cenik.'});
    const price=value==null||value===''?null:typeof value==='number'?value:NaN;
    if(price!==null&&(!Number.isFinite(price)||price<0))return res.status(400).json({error:'Cena mora biti nenegativna ali prazna.'});
    if(Object.hasOwn(req.body,'previousPrice')&&req.body.previousPrice!==(item.activePrice??null))
      return res.status(409).json({error:'Cena se je medtem spremenila. Osveži cenik in preveri znesek.'});
    if(item.activePrice!==price){
      item.priceHistory||=[];
      item.priceHistory.push({price:item.activePrice,at:Date.now(),source:'manual-previous',by:req.user.email});
    }
    byId[id]=row.price=item.activePrice=price;
  }
  const prices={...finMaterialPrices,byId};
  importTx.commit(DATA_DIR,new Map([[P.materials,next],[finCatalog,catalog],[FIN.materialPrices,prices]]),durable.recordGroup);
  materials=next;centralCatalog=catalog;finMaterialPrices=prices;refreshFinanceSearch();
  res.json(finMaterialPrices);
});

app.get('/finance/agreements',authRequired,financeAccess,(req,res)=>{
  const id=String(req.query.projectId||'');
  if(!projects.some(p=>p.id===id))return res.status(400).json({error:'Izberi obstoječi projekt.'});
  res.set('Cache-Control','private, no-store').json(require('./quote-agreements').active(finDocs,id));
});
app.get("/finance/docs", authRequired, financeAccess, (req,res)=> res.json(finDocs || []));
app.get("/finance/docs/:id", authRequired, financeAccess, (req,res)=>{
  const d = (finDocs || []).find(x => String(x.id) === String(req.params.id));
  if(!d) return res.status(404).json({ error: "Dokument ne obstaja" });
  res.json(d);
});
app.get('/finance/search', authRequired, financeAccess, (req,res)=>{
  if(isTvOnly(req.user)) return res.status(403).json({error:'TV_READ_ONLY'});
  const dateOk=value=>!value||/^\d{4}-\d{2}-\d{2}$/.test(String(value));
  if(!dateOk(req.query.dateFrom)||!dateOk(req.query.dateTo)) return res.status(400).json({error:'Neveljaven datum.'});
  try{
    ensureFinanceSearch();
    const found=financeSearch.search(req.query.q, {kind:req.query.kind,type:req.query.type||req.query.docType, status:req.query.status, dateFrom:req.query.dateFrom, dateTo:req.query.dateTo, limit:req.query.limit});
    res.set('Cache-Control','no-store').json(found);
  }catch(e){res.status(e.status||400).json({error:e.message});}
});
app.delete('/finance/docs/:id', authRequired, financeAccess, (req,res,next)=>withFinanceWrite(async()=>{
  if(isTvOnly(req.user)) return res.status(403).json({error:'TV_READ_ONLY'});
  const existing=(finDocs||[]).find(doc=>String(doc.id)===String(req.params.id));
  if(!existing) return res.status(404).json({error:'Dokument ne obstaja'});
  if(!req.user.roles.some(r=>['Owner','CEO'].includes(r)))return res.status(403).json({error:'Brisanje osnutka lahko potrdi samo Owner ali CEO.'});
  if(existing.importedOriginal||documentCheck.isImmutableDocument(existing)||!finDocDraft(existing)) return res.status(409).json({error:'Izdanega ali arhiviranega dokumenta ni dovoljeno brisati. Uporabi ustrezen popravek oziroma dobropis.'});
  if(req.body?.confirmation!=='IZBRIŠI OSNUTEK')return res.status(400).json({error:'Potrdi brisanje osnutka.'});
  if(finDocs.some(d=>d.id!==existing.id&&[d.sourceDocId,d.parentDocId,d.convertedFrom,...(d.advanceDocIds||[])].includes(existing.id)))return res.status(409).json({error:'Osnutek je povezan z drugim dokumentom.'});
  saveFinDocs(finDocs.filter(doc=>String(doc.id)!==String(req.params.id)));
  logFinance('delete_draft',{by:req.user.email,id:existing.id});
  res.json({ok:true,id:req.params.id});
}).catch(next));
app.put("/finance/docs", authRequired, financeAccess, (req,res,next)=>withFinanceWrite(async()=>{
  if(!Array.isArray(req.body)) return res.status(400).json({error:'Pričakovan seznam dokumentov.'});
  if(req.body.some(d=>!d||typeof d!=='object'||Array.isArray(d)))return res.status(400).json({error:'Neveljaven dokument.'});
  const incoming = normalizeFinanceDocs(req.body);
  for(const d of incoming){
    const old=finDocs.find(x=>x.id===d.id);
    try{
      if((!old||finDocDraft(old))&&d.objectId&&!projects.find(p=>p.id===d.projectId)?.objects?.some(o=>o.id===d.objectId))
        return res.status(400).json({error:'Izberi objekt izbranega projekta.'});
      if(old?.bankPayments?.length&&(d.status!==old.status||d.paidDate!==old.paidDate))
        return res.status(409).json({error:'Dokument ima bančna plačila. Osveži seznam in preveri zneske v Banki.'});
      if(!old||finDocDraft(old)){
        delete d.eInvoice;
        if(d.type!=='invoice')delete d.eInvoiceRequested;
        else{
          if(d.eInvoiceRequested===undefined&&old?.eInvoiceRequested)d.eInvoiceRequested=true;
          if(d.eInvoiceRequested!==undefined&&typeof d.eInvoiceRequested!=='boolean')
            return res.status(400).json({error:'Izberi način izdaje računa.'});
          if(d.eInvoiceRequested&&(d.external||d.importedOriginal))
            return res.status(422).json({error:'EINVOICE_INVALID',message:'Uvoženi dokument ne more postati nov izdan e-račun.'});
        }
        for(const key of ['bankTransactionId','bankPayments','paymentMatch','paidAmount','remaining'])delete d[key];
      }
      if(old?.sourceSettlementRowIds){
        d.sourceSettlementId=old.sourceSettlementId;
        d.sourceSettlementNo=old.sourceSettlementNo;
        d.sourceSettlementRowIds=old.sourceSettlementRowIds;
      }
      const trusted=companyScope.applyScope(d);
      if(!old||finDocDraft(old))Object.assign(d,trusted);
    }catch(error){return res.status(403).json({error:error.message});}
    if(companyScope.current&&(!old||finDocDraft(old))&&!finDocDraft(d)&&!d.external&&
       (companyScope.current.taxJurisdiction!=='SI'||d.currency!=='EUR')){
      return res.status(400).json({error:'LEGAL_BLOCKED',documentCheck:documentCheck.checkDocument(d)});
    }
  }
  if(new Set(incoming.map(d=>d.id)).size!==incoming.length)return res.status(400).json({error:'Podvojeni ID dokumenta.'});
  if(finDocs.some(old=>!incoming.some(d=>d.id===old.id)))return res.status(400).json({error:'Seznam dokumentov se je spremenil. Osveži Finance pred shranjevanjem.'});
  const lockedFiscal=old=>old&&!finDocDraft(old)&&(['invoice','credit','advance'].includes(normalizeFinDocType(old.type))||documentCheck.isImmutableDocument(old));
  // Resolve linked records from trusted stored fields, irrespective of request order.
  for(const d of incoming){
    const old=finDocs.find(x=>x.id===d.id);
    if(!lockedFiscal(old)||old.importedOriginal)continue;
    if(finDocDraft(d)||String(d.no??'')!==String(old.no??''))return res.status(400).json({error:finDocDraft(d)?'Izdanega dokumenta ni dovoljeno vrniti v osnutek.':'Številke izdanega dokumenta ni dovoljeno spreminjati.'});
    const {status,paidDate}=d;
    for(const key of Object.keys(d))delete d[key];
    Object.assign(d,structuredClone(old));
    if(['Izdano','Plačano','Stornirano','Zapadlo','Delno plačano','Arhivirano'].includes(status))d.status=status;
    if(d.type!=='advance'&&require('./journal-date').validDate(paidDate))d.paidDate=paidDate;
  }
  try{billing.validate(billingInput(),incoming);}
  catch(e){return res.status(e.status||400).json({error:e.message});}
  for(const d of incoming){
    const old=finDocs.find(x=>x.id===d.id);
    const track=String(d.type||'');
    if(track==='invoice'&&d.billingVersion)continue;
    if((track!=='invoice'&&track!=='internal')||String(d.status||'').toLowerCase()==='osnutek'||(old&&String(old.status||'').toLowerCase()!=='osnutek'))continue;
    const ids=new Set((d.sourceJobIds||[]).map(String));if(ids.size!==(d.sourceJobIds||[]).length)return res.status(400).json({error:'Dokument vsebuje isti dnevnik večkrat.'});
    const other=incoming.find(x=>x.id!==d.id&&finJobBillingDoc(x,track)&&(x.sourceJobIds||[]).some(id=>ids.has(String(id))));
    if(other)return res.status(400).json({error:`Dnevniki so že obračunani v dokumentu ${other.no||other.id}. Odstrani jih ali storniraj drugi dokument.`});
  }
  const freshIssue=new Set(incoming.filter(d=>{if(d.external===true||finDocDraft(d))return false;const old=finDocs.find(x=>x.id===d.id);return !old||finDocDraft(old);}).map(d=>d.id));
  for(const d of incoming){
    const old=finDocs.find(x=>x.id===d.id);d.pdfArchive=old?.pdfArchive;
    if(lockedFiscal(old)&&!old.importedOriginal)continue;
    if(old?.importedOriginal){const status=d.status,paidAt=d.paidAt;for(const key of Object.keys(d))delete d[key];Object.assign(d,structuredClone(old));if(['Izdano','Plačano','Stornirano'].includes(status)){d.status=status;if(status==='Plačano'&&require('./journal-date').validDate(paidAt))d.paidAt=paidAt;}continue;}
    if(d.importedOriginal&&!old?.importedOriginal)return res.status(400).json({error:'Uvožene dokumente potrdi v Uvoz / izvoz.'});
    if(old && old.status && String(old.status).toLowerCase()!=='osnutek'){
      if(String(d.status||'').toLowerCase()==='osnutek')return res.status(400).json({error:'Izdanega dokumenta ni dovoljeno vrniti v osnutek.'});
      if(d.external!==true&&old.external!==true&&String(d.no??'')!==String(old.no??''))return res.status(400).json({error:'Številke izdanega dokumenta ni dovoljeno spreminjati.'});
      if(d.type!==old.type||!!d.external!==!!old.external)return res.status(400).json({error:'Vrste izdanega dokumenta ni dovoljeno spreminjati.'});
      d.no=old.no;
      if(d.type==='proforma'&&old.legalSnapshot&&!old.external){
        d.legalSnapshot=old.legalSnapshot;
        if(JSON.stringify(old)===JSON.stringify(d))continue;
        try{d.totals=require('../web/finance-calc').issuedDocumentTotals(d.items);}catch(e){return res.status(400).json({error:e.message});}
        const fieldErrors=require('../web/finance-calc').issueFieldErrors(d);
        if(fieldErrors.length)return res.status(400).json({error:fieldErrors[0],fields:fieldErrors});
        try{financePdfLib.prepareProforma(d);}catch(e){return res.status(400).json({error:e.message});}
        const check=documentCheck.checkDocument(d,{purpose:'finance-issue'});
        if(!check.canIssue)return res.status(400).json({error:'LEGAL_BLOCKED',documentCheck:check});
        d.legalSnapshot=legalSnapshot.createDocumentSnapshot(d,check);
        d.priceSnapshot=structuredClone(d.items);
        delete d.pdfArchive;
      }else delete d.legalSnapshot;
    } else if(String(d.status||'').toLowerCase()!=='osnutek'){
      delete d.legalSnapshot;
      delete d.pdfArchive;
      if(!Array.isArray(d.items)||d.items.some(i=>!i||typeof i!=='object'))return res.status(400).json({error:'Neveljavne postavke dokumenta.'});
      if(!d.status||/^(draft|predlog)$/i.test(d.status))return res.status(400).json({error:'Neveljavno stanje izdaje.'});
      const fieldErrors=require('../web/finance-calc').issueFieldErrors(d);
      if(fieldErrors.length)return res.status(400).json({error:fieldErrors[0]});
      const linkedAdvance=d.type==='advance'&&!!d.referenceDocId;
      if(d.type==='advance'&&d.external!==true){
        const validDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
        const localToday=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Ljubljana'}).format(new Date());
        if(!validDate(d.paidDate)||!validDate(d.date)||d.paidDate>d.date||d.paidDate>localToday)return res.status(400).json({error:'Avansni račun zahteva dejanski datum prejetega plačila, najpozneje na datum izdaje.'});
        d.dueDate='';d.serviceDate='';d.serviceRange={from:'',to:''};d.status='Plačano';
        if(linkedAdvance){
          const source=incoming.find(x=>x.id===d.referenceDocId&&['offer','proforma'].includes(x.type));
          if(!source||source.customer?.id!==d.customer?.id||String(source.projectId||'')!==String(d.projectId||'')||/^(osnutek|storn|preklic)/i.test(source.status||''))return res.status(400).json({error:'Izberi veljavno izdano podlago iste stranke in projekta.'});
          const previous=incoming.filter(x=>x.id!==d.id&&x.type==='advance'&&x.referenceDocId===source.id&&!/^(osnutek|storn|preklic)/i.test(x.status||'')&&!freshIssue.has(x.id));
          try{d.items=require('../web/finance-calc').advanceItems(source,Number(d.advanceAmount),d.advanceAmountMode,previous);}catch(e){return res.status(400).json({error:e.message});}
          d.vatMode=source.vatMode||'standard';d.taxProfile=source.taxProfile||{};d.propertyAddress=source.propertyAddress||'';
          const offerDoc=source.type==='offer'?source:incoming.find(x=>x.type==='offer'&&x.id===(source.sourceOfferId||source.referenceDocId));
          d.sourceOfferId=source.type==='offer'?source.id:(offerDoc?.id||source.sourceOfferId||source.id);
          d.sourceOfferNo=source.type==='offer'?(source.no||''):(offerDoc?.no||source.sourceOfferNo||source.no||'');
          d.sourceDocumentNo=source.no||'';
          if(d.sourceOfferId)d.sourceKey='offer:'+d.sourceOfferId;
        }
      }
      const tax=linkedAdvance?d.items:require('./v5-core').evaluateTax((d.items||[]).filter(i=>!i.advanceDeduction).map(i=>({...i,taxCategory:i.taxCategory|| (i.refKind==='material'?'goods':i.refKind==='service'?'service':undefined)})),d.taxProfile||{});
      if(tax.some(i=>i.tax.vat==null)){
        if(d.taxManualConfirmed!==true||String(d.taxManualReason||'').trim().length<20)return res.status(400).json({error:'Pred izdajo preveri DDV profil. Za poseben primer izberi stopnje ter izrecno potrdi ročno odločitev z obrazložitvijo.'});
        for(const item of tax.filter(i=>i.tax.vat==null)){if(![0,5,9.5,22].includes(Number(item.vat)))return res.status(400).json({error:'Neveljavna ročno potrjena stopnja DDV.'});item.tax={vat:Number(item.vat),mode:'manual-reviewed',reason:String(d.taxManualReason).trim()};}
        d.taxManualReview={at:Date.now(),by:req.user.email,reason:String(d.taxManualReason).trim(),items:tax.map(i=>({id:i.id,vat:i.tax.vat}))};
      }
      let advanced;try{advanced=require('./v5-core').applyAdvances({...d,items:tax.map(i=>({...i,vat:i.tax.vat}))},incoming);}catch(e){return res.status(400).json({error:e.message});}d.items=advanced.items;d.advanceDocIds=advanced.advanceDocIds;d.ddvClause=require('./v5-core').taxClause(d.items);d.taxReview=false;d.taxRulesVersion='SI-2026-reviewed-input-v1';
      try{d.totals=require('../web/finance-calc').issuedDocumentTotals(d.items);}catch(e){return res.status(400).json({error:e.message,message:e.message});}
      d.priceSnapshot=JSON.parse(JSON.stringify(d.items||[]));
      if(d.external===true){
        // A legacy reference may be listed, but it does not authorize local issuance or a replacement PDF.
        d.externalReferenceOnly=true;
        continue;
      }
      delete d.externalReferenceOnly;
      const year=finDocYear(d);if(!year)return res.status(400).json({error:'Neveljaven datum dokumenta.'});
      const type=normalizeFinDocType(d.type),prefix=FIN_DOC_SERIES[type]||'';
      const wasFresh=freshIssue.has(d.id);
      d.no=formatFinDocNo(type, maxSeriesSeq(incoming, prefix, year, freshIssue)+1, year);
      freshIssue.delete(d.id);
      if(type==='internal'||type==='offer')continue;
      if(type==='credit'){
        const source=finDocs.find(x=>x.id===d.referenceDocId&&x.type==='invoice'&&x.no&&!/^(osnutek|storn|preklic)/i.test(x.status||''));
        const original=legalSnapshot.verifyDocumentSnapshot(source);
        const customerKey=c=>String(c?.id||c?.vatId||c?.name||'').trim();
        if(!source||!original.valid||source.date>d.date||!customerKey(source.customer)||customerKey(source.customer)!==customerKey(d.customer)||
           incoming.some(x=>x.id===source.id&&/^(storn|preklic)/i.test(x.status||''))||
           d.totals.vatBreakdown.some(row=>{
             const matches=r=>r.rate===row.rate&&r.reverseCharge===row.reverseCharge;
             const available=source.totals?.vatBreakdown?.find(matches)?.net;
             const used=incoming.filter(x=>x.id!==d.id&&x.type==='credit'&&x.referenceDocId===source.id&&!/^(osnutek|storn|preklic)/i.test(x.status||''))
               .reduce((n,x)=>n+Math.round((x.totals?.vatBreakdown?.find(matches)?.net||0)*100),0);
             return !Number.isFinite(available)||Math.round(row.net*100)+used>Math.round(available*100);
           }))return res.status(400).json({error:'Dobropis zahteva preverjen izvirni račun iste stranke in ustrezno preostalo osnovo po stopnji DDV.'});
        for(const key of ['originalInvoiceNumber','referencedInvoiceNumber','creditNoteFor','originalDocumentId'])delete d[key];
        d.originalDocNumber=d.sourceDocumentNo=source.no;
        d.context={...d.context,originalDocNumber:source.no,originalRuleVersion:source.legalSnapshot.packVersion};
      }
      if(type==='proforma'){
        try{financePdfLib.prepareProforma(d);}catch(e){return res.status(400).json({error:e.message});}
      }
      const legalBlock=documentCheck.financeIssueGate(d);
      if(legalBlock)return res.status(400).json({error:'LEGAL_BLOCKED',message:'Dokumenta ni dovoljeno izdati.',documentCheck:legalBlock});
      if(['invoice','advance','credit'].includes(type)){
        const missing=require('../web/finance-calc').issueFieldErrors(d,{strict:true});
        if(missing.length)return res.status(400).json({error:missing[0],fields:missing});
      }
      if(wasFresh){
        d.taxRulesVersion=require('./legal/release').current.version;
        d.legalSnapshot=legalSnapshot.createDocumentSnapshot(d,documentCheck.checkDocument(d,{purpose:'finance-issue'}));
      }
    }
  }
  for(const d of incoming)if(finDocDraft(d)){d.no='';delete d.legalSnapshot;}
  if(!req.user.roles.some(role=>['Owner','CEO'].includes(role))){
    for(const d of incoming){
      const old=finDocs.find(x=>x.id===d.id);
      if(!d.agreement&&!old?.agreement)continue;
      if(JSON.stringify(old?.agreement)!==JSON.stringify(d.agreement)||
        (d.agreement?.confirmed&&(!old||finDocDraft(old)!==finDocDraft(d)||old.status!==d.status)))
        return res.status(403).json({error:'Dogovor o obsegu sme potrditi ali spremeniti samo direktor.'});
    }
  }
  try{if(incoming.some(d=>d.agreement)||finDocs.some(d=>d.agreement))require('./quote-agreements').validate(incoming,finDocs,projects,finCustomers);}
  catch(e){return res.status(400).json({error:e.message});}
  const issuedNumbers=new Set();
  for(const d of incoming){
    if(d.external===true&&!d.importedOriginal||finDocDraft(d)) continue;
    const parsed=parseFinDocNo(d.no);if(!parsed||d.importedOriginal&&parsed.prefix!==(FIN_DOC_SERIES[normalizeFinDocType(d.type)]||'')) continue;
    const key=parsed.prefix+'|'+parsed.year+'|'+parsed.seq;
    if(issuedNumbers.has(key))return res.status(409).json({error:'DUPLICATE_NUMBER'});
    issuedNumbers.add(key);
  }
  for(const d of incoming)if(String(d.status||'').toLowerCase()==='osnutek'&&(d.advanceDocIds||[]).length){try{const advanced=require('./v5-core').applyAdvances(d,incoming);d.items=advanced.items;d.advanceDocIds=advanced.advanceDocIds;}catch(e){return res.status(400).json({error:e.message});}}
  const xmlFiles=new Map();
  for(const d of incoming){
    const old=finDocs.find(x=>x.id===d.id);
    if(lockedFiscal(old)||d.externalReferenceOnly)continue;
    try{prepareInvoiceDisplay(d,old);}catch(e){return res.status(e.status||400).json({error:e.message});}
    if(d.type==='invoice'&&!finDocDraft(d)&&!d.importedOriginal&&(!old||finDocDraft(old))){
      try{electronicInvoice.stage(d,DATA_DIR,xmlFiles);}
      catch(error){
        if(error.message==='COMPANY_SCOPE_MISMATCH')return res.status(403).json({error:'Napačno podjetje.'});
        return res.status(422).json({error:'EINVOICE_INVALID',message:error.message});
      }
    }
  }
  for(const d of incoming){
    const old=finDocs.find(x=>x.id===d.id);
    if(lockedFiscal(old)||d.externalReferenceOnly)continue;
    if(!old||JSON.stringify(old)!==JSON.stringify(d)||!d.pdfArchive){
      const pdf=await archiveFinancePdf('document',d);
      if(!pdf&&d.legalSnapshot&&!d.importedOriginal)return res.status(400).json({error:'Izdaja ustavljena. Lokalnega PDF ni mogoče pripraviti.'});
    }
  }
  saveFinDocs(incoming,{counters:true,xmlFiles});
  logFinance("put_docs", { by:req.user.email, count: finDocs.length });
  res.json(finDocs);
}).catch(next));

const payrollSettings=require('./payroll-settings');
const PAYROLL_AUDIT=path.join(DATA_DIR,'payroll_audit.json');
function appendPayrollAudit(entry){
  const current=readJSON(PAYROLL_AUDIT,[]);
  const list=Array.isArray(current)?current:[];
  list.push(entry);
  writeJSON(PAYROLL_AUDIT,list);
}
function managerPayrollGuard(mode){
  return (req,res,next)=>{
    const access=payrollSettings.accessFor(req.user,finSettings&&finSettings.payroll);
    req.payrollAccess=access;
    if(mode==='write'? !access.canWrite : !access.canRead)return res.status(403).json({error:'PAYROLL_ACCESS_DENIED'});
    return FINANCE_REQUIRE_2FA ? finance2faRequired(req,res,next) : next();
  };
}
function payrollSettingsPayload(user){
  const payroll=finSettings&&finSettings.payroll;
  return {payroll:payrollSettings.present(payroll,users),access:payrollSettings.accessFor(user,payroll),membersDirectory:payrollSettings.directory(users,payroll)};
}
function financeSettingsPayload(req){const result=payrollSettings.redactFinanceSettings(finSettings||{},req.user);if(req.query.omitPayroll==='1')delete result.payroll;return result;}
app.get("/finance/settings", authRequired, financeAccess, (req,res)=> res.json(financeSettingsPayload(req)));
app.use((err,req,res,next)=>{
  if(req.method==='PUT'&&req.path==='/finance/settings'&&err&&err.type==='entity.parse.failed'&&typeof err.body==='string'&&!/^\s*[{[]/.test(err.body))return res.status(400).json({error:'INVALID_FINANCE_SETTINGS'});
  next(err);
});
app.put("/finance/settings", authRequired, financeAccess, (req,res,next)=>withFinanceWrite(()=>{
  const body=req.body;
  const plain=!!body&&typeof body==="object"&&!Array.isArray(body);
  if(!plain)return res.status(400).json({error:'INVALID_FINANCE_SETTINGS'});
  const calc=require('../web/finance-calc');
  if(body.paymentDays!=null&&!calc.dueDateFrom('2026-01-01',body.paymentDays))return res.status(400).json({error:'Preveri število dni za plačilo.'});
  if(body.defaultAdvancePercent!=null&&body.defaultAdvancePercent!==''){
    try{calc.validAdvancePercent(body.defaultAdvancePercent);}catch(e){return res.status(400).json({error:e.message});}
  }
  if(documentCheck.monthlyCharge(body.pdfPaymentTerm)||Number(body.pdfLatePercent||0)!==0)return res.status(400).json({error:'Odstrani mesečni pribitek iz plačilnih pogojev.'});
  if(payrollSettings.payrollPayloadDiffers(body, finSettings&&finSettings.payroll))return res.status(403).json({error:'PAYROLL_SETTINGS_FORBIDDEN'});
  const preserved=finSettings&&finSettings.payroll;
  finSettings=body;
  if(preserved===undefined)delete finSettings.payroll;
  else finSettings.payroll=preserved;
  syncFinanceCountersFromDocs();
  if(body.hourlyRate!==undefined){const c=centralCatalog.items.find(x=>x.defaultWorkRate);if(c){const price=parseMoneySI(body.hourlyRate);if(Number.isFinite(price)&&price>=0){if(c.activePrice!==price)c.priceHistory.push({at:Date.now(),price:c.activePrice,source:'previous-default-rate'});c.activePrice=price;const service=finServices.find(s=>s.id===c.serviceId);if(service)service.price=price;saveCatalog();saveFinServices();}}}
  saveFinSettings();
  res.json(financeSettingsPayload(req));
}).catch(next));
// Payroll documents are kept outside /uploads and require both finance authentication and payroll access.
const payrollArchiveLib=require('./payroll-archive'),payrollArchive=payrollArchiveLib.create(DATA_DIR,writeJSON);
const payrollArchiveUpload=require('multer')({storage:require('multer').memoryStorage(),limits:{fileSize:8*1024*1024,files:1,fields:2,fieldSize:100,parts:3}}).single('file');
app.get('/finance/payroll/documents',authRequired,financeAccess,managerPayrollGuard('read'),(req,res)=>{
 if(req.query.month&&!payrollArchiveLib.validMonth(req.query.month))return res.status(400).json({error:'Neveljaven mesec.'});
 try{res.set('Cache-Control','no-store').json({documents:payrollArchive.list(req.query.month),canWrite:req.payrollAccess.canWrite});}catch(e){res.status(500).json({error:'Arhiv plač trenutno ni dosegljiv.'});}
});
app.post('/finance/payroll/documents',authRequired,financeAccess,managerPayrollGuard('write'),(req,res)=>{
 payrollArchiveUpload(req,res,error=>{if(error||!req.file)return res.status(400).json({error:'Izberi eno PDF/XML datoteko do 8 MB.'});
  try{const row=payrollArchive.add({bytes:req.file.buffer,name:req.file.originalname,month:req.body.month,type:req.body.type,by:req.user.email});res.set('Cache-Control','no-store').status(201).json(row);}catch(e){res.status(400).json({error:e.message});}
 });
});
app.get('/finance/payroll/documents/:id',authRequired,financeAccess,managerPayrollGuard('read'),(req,res)=>{
 try{const row=payrollArchive.get(req.params.id);if(!row)return res.sendStatus(404);res.set({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}).type(row.mime).attachment(row.filename).sendFile(row.target);}catch(e){res.status(500).json({error:'Dokument ni dosegljiv.'});}
});
// Draft creation never bypasses the legal issuance guard and never posts to banking or tax systems.
const payrollDraft=require('./payroll-draft'),monthPayroll=require('./payroll-month-preparation');
const monthPayrollFile=path.join(DATA_DIR,'private-payroll','monthly-preparation.json');
function monthPayrollRows(){const rows=readJSON(monthPayrollFile,[]);return Array.isArray(rows)?rows:[];}
function monthPayrollPerson(email){const person=Object.hasOwn(users,email)?users[email]:null;if(!person||person.disabled===true)throw Error('Izberi aktivnega zaposlenega.');const member=payrollSettings.present(finSettings.payroll,users).members[email];if(!member||member.active===false||!['full_time','part_time'].includes(member.contract.employmentType))throw Error('Najprej potrdi pogodbo osebe v Manager PRO.');return {person,member};}
app.get('/manager/payroll-month',authRequired,managerPayrollGuard('read'),(req,res)=>{
 if(!monthPayroll.validMonth(req.query.month))return res.status(400).json({error:'Izberi mesec.'});
 res.set('Cache-Control','no-store').json({rows:monthPayrollRows().filter(r=>r.month===req.query.month),canWrite:req.payrollAccess.canWrite});
});
app.put('/manager/payroll-month',authRequired,managerPayrollGuard('write'),(req,res,next)=>withFinanceWrite(()=>{
 try{const body=req.body||{},email=String(body.email||''),{member}=monthPayrollPerson(email),row=monthPayroll.prepare({month:body.month,email,body,member,by:req.user.email});
 const rows=monthPayrollRows().filter(r=>!(r.month===row.month&&r.email===email));rows.push(row);writeJSON(monthPayrollFile,rows);fs.chmodSync(monthPayrollFile,0o600);res.set('Cache-Control','no-store').json(row);
 }catch(e){res.status(400).json({error:e.message});}
}).catch(next));
app.get('/finance/payroll/month',authRequired,financeAccess,managerPayrollGuard('read'),(req,res)=>{
 if(!monthPayroll.validMonth(req.query.month))return res.status(400).json({error:'Izberi mesec.'});
 const rows=monthPayrollRows().filter(r=>r.month===req.query.month).flatMap(r=>{try{const {person}=monthPayrollPerson(r.email);return [{email:r.email,name:person.name||r.email,baseGross:r.baseGross,meal:r.input.meal,transport:r.input.transport,verifiedGross:r.tax?.gross??null,revision:r.updatedAt}];}catch{return [];}});
 res.set('Cache-Control','no-store').json({rows,canWrite:req.payrollAccess.canWrite});
});
app.post('/finance/payroll/draft',authRequired,financeAccess,managerPayrollGuard('write'),(req,res,next)=>withFinanceWrite(()=>{
 try{
  const body=req.body||{},email=String(body.email||''),{person}=monthPayrollPerson(email);
  const prepared=monthPayrollRows().find(r=>r.month===body.month&&r.email===email);if(!prepared||prepared.updatedAt!==body.revision)throw Error('Mesečna podlaga manjka ali se je spremenila. Osveži iz Manager PRO.');
  const result=monthPayroll.preview(prepared,{additions:body.additions,deductions:body.deductions,deductionConfirmed:body.deductionConfirmed});
  if(body.save!==true)return res.set('Cache-Control','no-store').json(result);
  const bytes=payrollDraft.pdf(result,{person:person.name||email,companyName:finSettings.companyName});
  const document=payrollArchive.add({bytes,name:'Osnutek-place-'+result.period+'-'+crypto.randomUUID().slice(0,8)+'.pdf',month:result.period,type:'draft',by:req.user.email});
  res.set('Cache-Control','no-store').status(201).json({document,result});
 }catch(e){res.status(400).json({error:e.message});}
}).catch(next));
app.get('/manager/payroll-settings', authRequired, managerPayrollGuard('read'), (req,res)=>{
  res.json(payrollSettingsPayload(req.user));
});
app.put('/manager/payroll-settings', authRequired, managerPayrollGuard('write'), (req,res,next)=>withFinanceWrite(()=>{
  const body=req.body;
  if(body&&typeof body==='object'&&!Array.isArray(body)&&Object.hasOwn(body,'permissions')&&!(req.payrollAccess&&req.payrollAccess.canManagePermissions))return res.status(403).json({error:'PAYROLL_PERMISSIONS_FORBIDDEN'});
  const result=payrollSettings.applyUpdate({stored:finSettings&&finSettings.payroll, body, users, canManagePermissions:!!(req.payrollAccess&&req.payrollAccess.canManagePermissions)});
  if(!result.ok)return res.status(result.status).json({error:result.error, message:result.message});
  if(!finSettings||typeof finSettings!=='object'||Array.isArray(finSettings))finSettings={};
  finSettings.payroll=result.payroll;
  saveFinSettings();
  appendPayrollAudit(payrollSettings.auditEntry({who:req.user.email, when:new Date().toISOString(), changedKeys:result.changedKeys}));
  res.json(payrollSettingsPayload(req.user));
}).catch(next));
app.get('/manager/payroll-preview', authRequired, managerPayrollGuard('read'), (req,res)=>{
  const range=payrollSettings.parseRange(req.query?req.query.from:undefined, req.query?req.query.to:undefined);
  if(!range.ok)return res.status(400).json({error:'INVALID_PAYROLL_RANGE', message:range.message});
  res.set('Cache-Control','no-store').json(payrollSettings.buildPreview({from:range.from, to:range.to, jobs, leaves, payroll:finSettings&&finSettings.payroll, users}));
});

app.get("/finance/next-number", authRequired, financeAccess, (req,res)=>{
  const type = normalizeFinDocType(req.query.type);
  const year = Number(req.query.year || new Date().getFullYear());
  if(!Number.isInteger(year)||year<2000||year>2199)return res.status(400).json({error:"Neveljavno leto dokumenta."});
  const seq = maxSeriesSeq(finDocs, FIN_DOC_SERIES[type]||'', year) + 1;
  const no = formatFinDocNo(type, seq, year);
  res.json({ no, seq, year, type, preview:true });
});


function accountSummary(query={}){
 return bankAccounts.summary(finAccounts,finTransactions,query);
}
app.get('/finance/accounts',authRequired,financeAccess,(req,res)=>{
 try{res.json(accountSummary(req.query));}catch(e){res.status(400).json({error:e.message});}
});
app.post('/finance/accounts',authRequired,financeAccess,(req,res)=>{
 try{
   const next=bankAccounts.save(finAccounts,req.body||{},finTransactions);
   writeJSON(FIN.accounts,next);finAccounts=next;res.json(accountSummary());
 }catch(e){res.status(400).json({error:e.message});}
});
app.patch('/finance/accounts/:id/archive',authRequired,financeAccess,(req,res)=>{
 if(typeof req.body?.archived!=='boolean'||req.body?.confirmed!==true)return res.status(400).json({error:'Potrdi spremembo računa.'});
 try{const next=bankAccounts.setArchived(finAccounts,req.params.id,req.body.archived);writeJSON(FIN.accounts,next);finAccounts=next;res.json(accountSummary());}catch(e){res.status(400).json({error:e.message});}
});
app.post('/finance/catalog/price-tier',authRequired,financeAccess,(req,res)=>{
  const body=req.body||{}, price=Number(body.price);
  if(!Number.isFinite(price)||price<0) return res.status(400).json({error:'Neveljavna cena.'});
  const qty=Number(body.qty), tier={price, qty:Number.isFinite(qty)&&qty>0?qty:1, date:String(body.date||'').slice(0,10), docNo:String(body.docNo||''), at:Date.now(), source:'manual-tier'};
  let item=centralCatalog.items.find(c=>c.id===body.catalogId)||centralCatalog.items.find(c=>String(c.name||'').trim().toLowerCase()===String(body.name||'').trim().toLowerCase()&&String(c.uom||'')===String(body.uom||'kos'));
  if(!item){
    item={id:crypto.randomUUID(), name:String(body.name||'Postavka').trim()||'Postavka', uom:body.uom||'kos', kind:body.kind==='material'?'MATERIAL':'STORITVE', category:body.kind==='material'?'MATERIAL':'STORITVE', activePrice:price, priceHistory:[tier], priceTiers:[tier], vat:22, createdAt:Date.now()};
    centralCatalog.items.push(item);
  }else{
    item.priceTiers||=[]; item.priceHistory||=[];
    item.priceTiers.push(tier); item.priceHistory.push(tier);
    if(item.activePrice==null||item.activePrice==='') item.activePrice=price;
  }
  saveCatalog();
  res.json({item});
});
app.get('/finance/docs/:id/upn-qr.svg', authRequired, financeAccess, async (req, res) => {
  try {
    const doc = (finDocs || []).find(item => String(item.id) === String(req.params.id));
    if (!doc) return res.status(404).json({error:'NOT_FOUND'});
    if (finDocDraft(doc)) return res.status(400).json({error:'DRAFT'});
    if(doc.externalReferenceOnly||doc.type==='credit'||(doc.type!=='advance'&&/^(plačano|paid|poravnano)$/i.test(doc.status)))return res.status(400).json({error:'NO_PAYMENT'});
    if(doc.legalSnapshot&&!legalSnapshot.verifyDocumentSnapshot(doc).valid)return res.status(400).json({error:'INVALID_SNAPSHOT'});
    const payee=doc.legalSnapshot&&doc.settingsSnapshot||finSettings;
    const reference = financePdfLib.paymentReference(doc);
    if (!reference) return res.status(400).json({error:'DRAFT'});
    const iban = String((payee && payee.iban) || '').replace(/[\s\u0000-\u001F\u007F]/g, '');
    if (!iban) return res.status(400).json({error:'MISSING_IBAN'});
    const totals = doc.totals || {};
    const reverse = doc.vatMode === 'reverse' || Number(totals.reverseChargeVat) > 0 || (Array.isArray(totals.vatBreakdown) && totals.vatBreakdown.some(row => row && row.reverseCharge));
    const customer = doc.customer || {};
    const qr = await upnQr.buildUpnQr({
      amount: Number(doc.type==='proforma'&&doc.legalSnapshot&&doc.proformaPayment?doc.proformaPayment.amount:doc.legalSnapshot?totals.gross:reverse?totals.net:totals.gross),
      payerName: customer.name,
      payerAddress: customer.address,
      payerCity: customer.post || customer.city,
      payeeIban: payee.iban,
      payeeName: payee.companyName,
      payeeAddress: payee.address,
      payeeCity: payee.post || payee.city,
      reference,
      purposeCode: payee.purposeCode || 'OTHR',
      purpose: 'Plačilo '+({proforma:'predračuna',advance:'avansa'}[doc.type]||'računa')+' '+String(doc.no||''),
      dueDate: doc.dueDate || ''
    });
    res.set({'Content-Type':'image/svg+xml', 'X-Content-Type-Options':'nosniff', 'Cache-Control':'no-store'});
    res.send(qr.svg);
  } catch (error) {
    res.status(400).json({error: error.code || 'UPN_QR'});
  }
});
app.get('/finance/docs/:id/ubl',authRequired,financeAccess,(req,res)=>{
  const doc=finDocs.find(d=>d.id===req.params.id);
  if(!doc)return res.sendStatus(404);
  res.set('Cache-Control','private, no-store').set('X-Content-Type-Options','nosniff');
  try{
    const xml=electronicInvoice.download(doc,DATA_DIR,readJSON);
    res.attachment('Racun-'+doc.no.replace(/[^A-Za-z0-9-]/g,'-')+'.xml').type('application/xml').send(xml);
  }catch(e){
    if(e.message==='COMPANY_SCOPE_MISMATCH')return res.status(403).json({error:'Napačno podjetje.'});
    res.status(e.status||409).json({error:e.message});
  }
});
app.get('/finance/docs/:id/pdf',authRequired,financeAccess,async(req,res)=>{try{const d=finDocs.find(d=>d.id===req.params.id);if(!d)return res.sendStatus(404);if(d.importedOriginal){if(!/^[-a-f0-9]{36}\.pdf$/.test(d.importedOriginal))return res.sendStatus(404);const original=path.join(DATA_DIR,'inbound-originals',d.importedOriginal);if(!fs.existsSync(original)||!fs.lstatSync(original).isFile())return res.status(404).json({error:'Izvirni PDF ni dosegljiv.'});if(d.importHash&&crypto.createHash('sha256').update(fs.readFileSync(original)).digest('hex')!==d.importHash)throw Error('Kontrolna vsota izvirnika se ne ujema.');
return res.type('application/pdf').set('Cache-Control','no-store').attachment(financePdfLib.downloadName(d)).sendFile(original);}const result=await financePdf.prepare('document',d);saveFinDocs();res.type('application/pdf').set('Content-Disposition',financePdfLib.contentDisposition(financePdfLib.downloadName(d))).sendFile(result.file);}catch(e){res.status(400).json({error:e.message});}});
app.post('/finance/pdf/archive-existing',authRequired,financeAccess,async(req,res)=>{
 if(!driveArchive.status().configured)return res.status(400).json({error:'Najprej poveži OneDrive.'});
 const validTypes=['invoice','offer','proforma','advance','credit','internal'];if(req.body.types!==undefined&&(!Array.isArray(req.body.types)||req.body.types.some(t=>!validTypes.includes(t))))return res.status(400).json({error:'Neveljavne vrste PDF.'});
 const selectedTypes=new Set(req.body.types||validTypes),skip=new Set(Array.isArray(req.body.skipIds)?req.body.skipIds:[]);
 const destinations={};for(const type of ['invoice','offer','proforma','advance','credit','internal'])try{destinations[type]=await driveArchive.pdfDestination(type);}catch{}
 const rows=[...finDocs.map(record=>({kind:'document',record})),...workSettlements.map(record=>({kind:'settlement',record}))].filter(({kind,record})=>!record.importedOriginal&&selectedTypes.has(kind==='settlement'?'internal':record.type)&&!skip.has(kind+':'+record.id)).filter(({kind,record})=>record.pdfArchive?.status!=='archived'||destinations[kind==='settlement'?'internal':record.type]?.folderId&&record.pdfArchive.folderId!==destinations[kind==='settlement'?'internal':record.type].folderId);
 const batch=rows.slice(0,10);let archived=0,errors=[];for(const {kind,record}of batch){await archiveFinancePdf(kind,record);if(record.pdfArchive?.status==='archived')archived++;else errors.push(record.pdfArchive?.error||'PDF ni arhiviran.');}
 saveFinDocs();writeJSON(settlementFile,workSettlements);res.json({archived,remaining:rows.length-archived,unprocessed:rows.length-batch.length,processedIds:batch.map(({kind,record})=>kind+':'+record.id),errors});
});
const financeProjects=require('./finance-projects');
function projectCosts(user){
 const director=isOwnerOrCEO(user);
 return financeProjects.costs({projects,received:finReceived,transactions:finTransactions,docs:finDocs,
   jobs,materials,payroll:director?finSettings.payroll:undefined,director,legacyPayments});
}
app.get('/finance/project-costs',authRequired,financeAccess,(req,res)=>{
 res.set('Cache-Control','no-store').json(projectCosts(req.user));
});
function validateAssignments(body,previous,kind,res){
 if(!bankMatch.protectedLinks(previous,body,kind)){
   res.status(409).json({error:'Plačilo ali povezava se je spremenila. Osveži seznam in znova preveri preostanek.'});return false;
 }
 try{financeProjects.validate(body,previous,projects,{kind,jobs});}
 catch(e){res.status(400).json({error:e.message});return false;}
 return true;
}
app.get("/finance/transactions", authRequired, financeAccess, (req,res)=> res.json(finTransactions || []));
app.put("/finance/transactions", authRequired, financeAccess, (req,res)=>{ if(!Array.isArray(req.body)||req.body.some(t=>!t||!['in','out'].includes(t.type)||!Number.isFinite(Number(t.amount))||Number(t.amount)<=0||!require('./journal-date').validDate(t.date)||t.accountId&&!finAccounts.some(a=>a.id===t.accountId&&a.currency===(t.currency||'EUR'))))return res.status(400).json({error:'Preveri znesek, datum in poslovni račun transakcije.'});if(!require('./receipt-fx').protectedRows(finTransactions,req.body))return res.status(409).json({error:'Povezanega valutnega plačila ni mogoče prepisati.'});
  if(!validateAssignments(req.body,finTransactions,'transaction',res))return;
  writeJSON(FIN.transactions,req.body);finTransactions=req.body;refreshFinanceSearch();res.json(finTransactions);
});
const finReceivedUploadDir = path.join(DATA_DIR, "uploads", "finance-received");
fs.mkdirSync(finReceivedUploadDir, { recursive:true });
const finReceivedUpload = uploadPolicy.createUploader((req, file, cb) => cb(null, finReceivedUploadDir),{fileSize:require('./bounded-zip').LIMITS.entry});
function isoDateFromInvoice(v){
  const m=String(v||"").match(/\b(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{4})\b/);
  return m ? `${m[3]}-${String(m[2]).padStart(2,"0")}-${String(m[1]).padStart(2,"0")}` : "";
}
function numSI(v){return parseMoneySI(v);}
function extractInvoiceText(text){
  const t=String(text||"").replace(/\r/g,"\n"); const lines=t.split(/\n+/).map(x=>x.trim()).filter(Boolean);
  const own=String(finSettings.companyVat||'').replace(/\D/g,'');const candidates=[...new Set([...t.matchAll(/\bSI\s?\d{8}\b/gi)].map(m=>m[0].replace(/\s/g,'').toUpperCase()).filter(v=>v.slice(2)!==own))];const vat=candidates.length===1?candidates[0]:'';
  const iban=(t.match(/\bSI56\s?(?:\d[ -]?){15}\b/i)||t.match(/\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]){11,30}\b/i)||[])[0]?.replace(/\s/g,"")||"";
  const ref=(t.match(/(?:sklic|referenca|reference)\s*[:\-]?\s*((?:SI\d{2}\s*)?[0-9\- ]{5,})/i)||[])[1]?.trim()||"";
  const no=(t.match(/(?:št(?:evilka)?\.?\s*(?:računa)?|račun\s*(?:št\.?|no\.?|number)?|invoice\s*(?:no\.?|number)?)\s*[:#-]?\s*([A-Z0-9][A-Z0-9\/_\-.]{2,})/i)||[])[1]||"";
  const dueRaw=(t.match(/(?:rok\s*plačila|zapade|datum\s*zapadlosti|due\s*date)\s*[:\-]?\s*(\d{1,2}[.\/-]\d{1,2}[.\/-]\d{4})/i)||[])[1]||"";
  const dateRaw=(t.match(/(?:datum\s*(?:računa|izdaje)?|izdano|invoice\s*date)\s*[:\-]?\s*(\d{1,2}[.\/-]\d{1,2}[.\/-]\d{4})/i)||[])[1]||"";
  const amountMatches=[...t.matchAll(/(?:za\s*plačilo|skupaj\s*z\s*ddv|skupaj|total|amount\s*due)\s*[:\-]?\s*(?:EUR|€)?\s*([0-9. ]+,[0-9]{2})/gi)].map(m=>numSI(m[1]));
  const vatMatches=[...t.matchAll(/(?:ddv|vat)[^\n]{0,30}?([0-9. ]+,[0-9]{2})/gi)].map(m=>numSI(m[1]));
  const amount=amountMatches.length?Math.max(...amountMatches):null; const vatAmount=vatMatches.length?vatMatches[vatMatches.length-1]:null;
  let supplier=lines.slice(0,10).find(x=>x.length>2 && /[a-zčšž]{2}/i.test(x) && !/račun|invoice|datum|stran|page|www\.|@|SI\d{8}/i.test(x))||"";
  return {supplier,vatId:vat,no,date:isoDateFromInvoice(dateRaw),dueDate:isoDateFromInvoice(dueRaw),amount,vatAmount,net:amount!==null&&vatAmount!==null?Math.max(0,amount-vatAmount):null,iban,reference:ref};
}
app.post("/finance/received/analyze", authRequired, financeAccess, finReceivedUpload.single("invoice"), async (req,res)=>{
  if(!req.file) return res.status(400).json({error:"PDF_REQUIRED"});
  try{
    let text=""; let parser="local"; let analysisError="";
    try { text=await imports.documentText(req.file); } catch(e) {
      if(e.code==='PDF_LIMIT'){
        await fs.promises.rm(req.file.path,{force:true});
        return res.status(413).json({error:e.message});
      }
      parser="unavailable"; analysisError=e.message;
    }
    let data=extractInvoiceText(text);
    const learned=activeCorrections().filter(r=>r.type==='supplier-mapping'&&r.supplier&&r.supplier.toLowerCase()===String(data.supplier||'').toLowerCase());
    for(const rule of learned){if(rule.category)data.category=rule.category;if(rule.projectId)data.projectId=rule.projectId;}
    const known=(finCustomers||[]).find(c=>data.vatId && String(c.vatId||"").replace(/\s/g,"").toUpperCase()===data.vatId);
    if(known) data.supplier=known.name||data.supplier;
    const filled=[data.supplier,data.vatId,data.no,data.date,data.dueDate,data.amount,data.iban].filter(Boolean).length;
    res.json({...data,source:"pdf",sourceFile:`/uploads/finance-received/${req.file.filename}`,analysisConfidence:Math.round(filled/7*100),analysisMessage: analysisError ? "Analiza: "+analysisError+". Preverite podatke ročno." : parser==="unavailable" ? "PDF je shranjen, vendar PDF analizator na strežniku še ni nameščen. Po namestitvi odvisnosti pdf-parse bo analiza delovala samodejno." : `Samodejno prepoznanih ${filled}/7 ključnih polj (${Math.round(filled/7*100)} %). Pred shranjevanjem preveri podatke.`});
  }catch(e){ res.status(500).json({error:"PDF_ANALYSIS_FAILED",message:e.message}); }
});

app.get("/finance/received", authRequired, financeAccess, (req,res)=> res.json(finReceived || []));
app.patch('/finance/received/:id/payment',authRequired,financeAccess,(req,res)=>{
  const row=finReceived.find(r=>String(r.id)===req.params.id);if(!row)return res.status(404).json({error:'Račun ne obstaja.'});
  if(row.bankPayments?.length)return res.status(409).json({error:'Račun ima bančna plačila. Preostanek poravnaj v Banki.'});
  if(/pregled|review/i.test(row.status)||row.reviewed===false)return res.status(409).json({error:'Račun najprej preglej in potrdi.'});
  if(row.fx)return res.status(409).json({error:'Valutni račun poveži z odlivom v Banki.'});
  if(/stornirano|cancelled/i.test(String(row.status)))return res.status(409).json({error:'Storniranega računa ni mogoče označiti kot plačanega.'});
  if(/plačano|paid|poravnano/i.test(String(row.status)))return res.status(409).json({error:'Račun je že plačan. Osveži seznam.'});
  const date=req.body?.paidDate,today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Ljubljana'}).format(new Date());
  if(!require('./journal-date').validDate(date)||date>today)return res.status(400).json({error:'Vnesi veljaven dejanski datum plačila.'});
  const paid={...row,status:'Plačano',paidDate:date,paidAt:date};
  const next=finReceived.map(r=>r===row?paid:r);
  writeJSON(FIN.received,next);finReceived=next;refreshFinanceSearch();logFinance('received_payment',{by:req.user.email,id:row.id,date});res.json(paid);
});
app.put("/finance/received", authRequired, financeAccess, (req,res)=>{
  if(!Array.isArray(req.body))return res.status(400).json({error:'Pričakovan seznam računov.'});
  if(req.body.some(r=>r?.currency&&r.currency!=='EUR'))return res.status(400).json({error:'Tujo valuto potrdi v Uvoz / izvoz.'});
  if(!require('./receipt-fx').protectedRows(finReceived,req.body))return res.status(409).json({error:'Izvirnik in preračun sta zaklenjena. Plačilo potrdi v Banki.'});
  if(!validateAssignments(req.body,finReceived,'received',res))return;
  for(const row of req.body){
    const old=finReceived.find(x=>x.id===row.id);
    if((old?.sourceFile&&row.sourceFile!==old.sourceFile)||row.balanceDue!==old?.balanceDue)
      return res.status(409).json({error:'Izvirnik in odprti znesek uvoženega računa morata ostati nespremenjena.'});
  }
  for(const r of req.body){const old=finReceived.find(x=>x.id===r.id);if(r.supplier&&(r.category||r.projectId))rememberRule({type:'supplier-mapping',from:r.supplier,to:r.category||r.projectId,supplier:r.supplier,category:r.category||'',projectId:r.projectId||''},req.user.email);const original=old?.no||r.recognizedInvoiceNo;if(original&&original!==r.no)rememberRule({type:'invoice-correction',from:original,to:r.no,supplier:r.supplier},req.user.email);}
  writeJSON(FIN.received,req.body);finReceived=req.body;refreshFinanceSearch();res.json(finReceived);
});

// Project / people settlements are immutable snapshots, separate from invoices and stock.
const {buildSettlement,settlementOptions,reviewSettlement}=require('./settlement-core');
const payrollReview=require('./legal/payroll-review');
const {settlementWorkbook}=require('./settlement-export');
const settlementFile=path.join(DATA_DIR,'finance_work_settlements.json');
let workSettlements;
try { workSettlements=fs.existsSync(settlementFile)?JSON.parse(fs.readFileSync(settlementFile,'utf8')):[]; if(!Array.isArray(workSettlements))throw new Error('Pričakovan seznam.'); }
catch(e){throw new Error('Obračunov ni mogoče prebrati: '+e.message);}
const workFlow=require('./work-flow');
function currentWork(input){
  const enhanced=input.workflow===true||!!input.pricingMode;
  const agreements=enhanced&&input.kind==='projects'?require('./quote-agreements').active(finDocs,input.projectId):[];
  const result=reviewSettlement(input,{jobs,projects,users,settings:finSettings,catalog:centralCatalog.items,
    leaves,confirmedRules:v5Knowledge.confirmedRules(),pzi:v5Knowledge.pzi(),agreements,asOf:journalDay({ts:Date.now()})});
  if(enhanced)workFlow.describe(result.report,input,{projects,customers:finCustomers,users});
  return result;
}
function persistWork(rows){
  importTx.commit(DATA_DIR,new Map([[settlementFile,rows]]),durable.recordGroup);
  workSettlements=rows;
  refreshFinanceSearch();
}
app.get('/finance/work-settlements/options',authRequired,financeAccess,(req,res)=>{
  const pzi=v5Knowledge.pzi().map(({id,projectId,objectId,name,date})=>({id,projectId,objectId,name,date}));
  res.json({...settlementOptions(jobs,projects,users),pzi});
});
app.get('/finance/work-settlements',authRequired,financeAccess,(req,res)=>res.json(workSettlements.map(
  ({id,number,title,from,to,totals,createdAt,status,recipient,version,workflow})=>
   ({id,number,title,from,to,totals,createdAt,status,recipient,version,workflow})).reverse()));
app.post('/finance/work-settlements/preview',authRequired,financeAccess,companyScope.scopeRequest,(req,res)=>{
  try {
    const reviewed=currentWork(req.body||{});
    res.json(Object.assign({}, reviewed.report.kind==='projects'?billingBook().preview(reviewed.report):reviewed.report, {payrollReview:reviewed.review,analysis:intelligenceReview.settlementReview(reviewed.report)}));
  }
  catch(e){res.status(400).json(intelligenceReview.failure(e));}
});
app.post('/finance/work-settlements',authRequired,financeAccess,companyScope.scopeRequest,async(req,res)=>{
  try {
    await withFinanceWrite(async()=>{
    const ticket=req.body?.workflow===true||req.body?.pricingMode?workFlow.stamp(req):null;
    const repeat=workFlow.repeat(workSettlements,ticket);
    if(repeat)return res.json(workFlow.publicRecord(repeat,settlementIsCeo(req.user)));
    const reviewed=currentWork(req.body||{});
    const report=reviewed.report, payrollLegal=reviewed.review;
    if(req.body?.monthlyAdjustments?.some(a=>a.kind==='deduction')&&req.body.deductionsConfirmed!==true)return res.status(400).json({error:'Potrdi zakonito podlago odbitkov.'});
    if(payrollLegal.canIssue!==true)return res.status(400).json({error:'LEGAL_BLOCKED',message:'Informativnega obračuna ni dovoljeno shraniti.',payrollReview:payrollLegal});
    if(!report.work.length&&!report.adjustments.length&&!(report.workflow&&report.material.length))return res.status(400).json({error:'Za izbrane filtre ni dnevnikov.'});
    if(report.issues.length)return res.status(400).json({error:report.issues[0],issues:report.issues});
      const year=Number(journalDay({ts:Date.now()}).slice(0,4));
      if(report.workflow){
        const row=workFlow.create(workSettlements,report,req.body.previousId,req.user.email,nextObrNumber([...workSettlements,...settlementEditors],year),ticket);
        persistWork([...workSettlements,row]);
        return res.status(201).json({...workFlow.publicRecord(row,settlementIsCeo(req.user)),payrollReview:payrollLegal});
      }
      Object.assign(report,{id:crypto.randomUUID(),number:nextObrNumber([...workSettlements,...settlementEditors], year),createdAt:Date.now(),createdBy:req.user.email});
      await archiveFinancePdf('settlement',report);
      const next=[...workSettlements,report];writeJSON(settlementFile,next);workSettlements=next;refreshFinanceSearch();
      res.status(201).json(Object.assign({}, report, {payrollReview:payrollLegal}));
    });
  }catch(e){res.status(e.status||400).json({error:e.message});}
});
app.post('/finance/payroll/review',authRequired,financeAccess,companyScope.scopeRequest,(req,res)=>{
  const body=req.body&&typeof req.body==='object'&&!Array.isArray(req.body)?req.body:{};
  res.json(payrollReview.reviewPayroll(body));
});
app.post('/finance/payroll/issue',authRequired,financeAccess,companyScope.scopeRequest,(req,res)=>{
  const decision=payrollReview.payrollIssueDecision(req.body);
  res.status(decision.status).json(decision.body);
});
app.post('/finance/work-settlements/:id/action',authRequired,financeAccess,(req,res)=>{
  if(!settlementIsCeo(req.user))return res.status(403).json({error:'Spremembo potrdi direktor.'});
  return withFinanceWrite(async()=>{
    const report=workSettlements.find(x=>x.id===req.params.id);
    if(!report)return res.status(404).json({error:'Obračun ne obstaja.'});
    const {rows,next}=workFlow.change(workSettlements,report,req.body||{},req.user.email,finDocs);
    persistWork(rows);
    res.json(workFlow.publicRecord(next,true));
  }).catch(e=>res.status(e.status||400).json({error:e.message}));
});
app.get('/finance/work-settlements/:id',authRequired,financeAccess,(req,res)=>{
  const report=workSettlements.find(s=>s.id===req.params.id);
  if(!report)return res.status(404).json({error:'Obračun ne obstaja.'});
  res.set('Cache-Control','private, no-store').json(workFlow.publicRecord(report,settlementIsCeo(req.user)));
});
function workProfileOptions(req){
  const options=profileOptions(req);
  for(const key of ['showQuantities','showSections','showDescriptions','showAdjustments']){
    if(req.query[key]!=null)options.external[key]=req.query[key]==='1'||req.query[key]==='true';
  }
  return options;
}
async function sendWork(req,res,format){
  try{
    const report=workSettlements.find(s=>s.id===req.params.id);
    if(!report)return res.status(404).json({error:'Obračun ne obstaja.'});
    res.set('Cache-Control','private, no-store');
    if(format==='excel'&&settlementIsCeo(req.user)&&!report.workflow&&!req.query.profile){
      const wb=settlementWorkbook(report,ExcelJS);
      return res.attachment(report.number+'.xlsx').type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        .send(Buffer.from(await wb.xlsx.writeBuffer()));
    }
    const profiles=require('./work-profile');
    const options=workProfileOptions(req);
    if(options.profile==='external'&&report.kind==='people')return res.status(403).json({error:'Obračun osebe je interni dokument.'});
    if(req.forceSettlementPerson&&!['work','material','adjustments'].some(k=>report[k]?.some(r=>r.email===req.user.email)))
      return res.status(403).json({error:'V tem obračunu nimaš postavk.'});
    const view=profiles.project(report,options);
    if(format==='preview')return res.json(view);
    const name=view.number+'-v'+(view.version||1)+'-'+view.profile;
    if(format==='pdf')return res.attachment(name+'.pdf').type('application/pdf').send(await profiles.pdf(view));
    res.attachment(name+'.xlsx').type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(await profiles.excel(view));
  }catch(e){if(!res.headersSent)res.status(e.status||400).json({error:e.status?e.message:'Preveri profil in možnosti izvoza obračuna.'});}
}
for(const format of ['preview','pdf','excel']){
  app.get('/finance/work-settlements/:id/'+format,authRequired,editorExportAccess,(req,res)=>sendWork(req,res,format));
}
// Obračun editor writes only its own document. Journals, stock and projects stay untouched.
const settlementEditor=require('./settlement-editor');
const settlementEditorFile=path.join(DATA_DIR,'finance_settlement_editor.json');
let settlementEditors=[];
try{settlementEditors=fs.existsSync(settlementEditorFile)?JSON.parse(fs.readFileSync(settlementEditorFile,'utf8')):[];if(!Array.isArray(settlementEditors))throw new Error('Pričakovan seznam.');}
catch(e){throw new Error('Urejevalnika obračunov ni mogoče prebrati: '+e.message);}
function saveSettlementEditors(){writeJSON(settlementEditorFile,settlementEditors);refreshFinanceSearch();}
refreshFinanceSearch();
app.get('/finance/settlement-editor',authRequired,financeAccess,(req,res)=>res.json(settlementEditors.map(({id,number,title,periodFrom,periodTo,totals,createdAt,status,mode})=>({id,number,title,from:periodFrom,to:periodTo,totals,createdAt,status,mode,editor:true})).reverse()));
app.get('/finance/settlement-editor/:id',authRequired,financeAccess,editorExportAccess,(req,res)=>{
  const record=settlementEditors.find(row=>row.id===req.params.id);
  if(!record)return res.status(404).json({error:'Obračun ne obstaja.'});
  try{res.json(req.query.profile?settlementProfiles.response(record,profileOptions(req)):settlementResponse(req,record));}
  catch(error){res.status(400).json({error:error.message});}
});
app.post('/finance/settlement-editor',authRequired,financeAccess,async(req,res)=>{
  try{
    const body=req.body&&typeof req.body==='object'&&!Array.isArray(req.body)?req.body:{};
    if(!settlementIsCeo(req.user))body.notes='';
    const compiled=settlementEditor.compile(body.snapshot?settlementEditor.snapshot(jobs,body):body);
    await withFinanceWrite(async()=>{
      const record={...compiled,id:crypto.randomUUID(),number:nextObrNumber([...workSettlements,...settlementEditors],new Date().getFullYear()),status:'Osnutek',issued:false,archived:false,createdAt:Date.now(),createdBy:req.user.email};
      settlementEditors=[...settlementEditors,record];
      saveSettlementEditors();
      res.status(201).json(settlementResponse(req,record));
    });
  }catch(e){if(!res.headersSent)res.status(400).json({error:e.message});}
});
const obracunPdf=require('./settlement-pdf');
const obracunExcel=require('./settlement-excel');
const settlementProfiles=require('./settlement-profiles');
function settlementRoles(user){return user?.roles||[];}
function settlementIsCeo(user){const roles=settlementRoles(user);return roles.includes('Owner')||roles.includes('CEO');}
function settlementIsFinance(user){return settlementRoles(user).some(role=>['Owner','CEO','racunovodja','računovodja','finance'].includes(role));}
function settlementResponse(req,record){
  return settlementIsCeo(req.user)?record:settlementProfiles.project(record,{profile:'accounting'});
}
function profileOptions(req){
  const forced=req.forceSettlementPerson;
  const person=forced||{email:String(req.query.personEmail||''),name:String(req.query.personName||''),id:String(req.query.personId||'')};
  const external={};
  for(const key of ['showHours','showMaterials','showPrices','showNotes','showPeopleNames']) if(req.query[key]!=null) external[key]=req.query[key]==='1'||req.query[key]==='true';
  if(!settlementIsCeo(req.user))external.showNotes=false;
  const people=Object.entries(users).map(([email,u])=>({email,name:u.name}));
  return {people,profile:req.query.profile||(settlementIsCeo(req.user)?'ceo':'accounting'),groupBy:req.query.groupBy,parts:req.query.parts,person,external};
}
function profileAccess(req,res,next){
  try{
    if(isTvOnly(req.user)) return res.status(403).json({error:'TV_READ_ONLY'});
    const profile=settlementProfiles.normalizeProfile(req.query.profile);
    if(req.query.groupBy) settlementProfiles.normalizeGroup(req.query.groupBy);
    const financeUser=settlementIsFinance(req.user);
    const needsFinance=profile!=='individual'||financeUser;
    const proceed=()=>{
      if(profile==='ceo'&&!settlementIsCeo(req.user)) return res.status(403).json({error:'PROFILE_DENIED'});
      if(!financeUser&&profile!=='individual') return res.status(403).json({error:'PROFILE_DENIED'});
      if(!financeUser) req.forceSettlementPerson={email:req.user.email};
      next();
    };
    if(needsFinance) return financeAccess(req,res,proceed);
    return proceed();
  }catch(e){if(!res.headersSent)res.status(e.status||400).json({error:e.message});}
}
function editorExportAccess(req,res,next){return req.query.profile?profileAccess(req,res,next):financeAccess(req,res,next);}
function editorCompany(){return {name:finSettings.companyName||'HOUSETECH',address:finSettings.address||'',post:finSettings.post||'',vat:finSettings.companyVat||'',email:finSettings.email||''};}
async function sendEditorExport(req,res,kind){
  const stored=req.previewDraft||settlementEditors.find(row=>row.id===req.params.id);
  if(!stored)return res.status(404).json({error:'Obračun ne obstaja.'});
  let record;
  try{record=settlementProfiles.project(stored,profileOptions(req));}
  catch(e){return res.status(e.status||400).json({error:e.message});}
  const company=record.company&&record.company.name?record.company:editorCompany();
  if(kind==='excel'){
    const buffer=await obracunExcel.workbook(record,company).xlsx.writeBuffer();
    const name=obracunPdf.filename(record.number,'xlsx');
    res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition',obracunPdf.contentDisposition('attachment',name));
    return res.send(Buffer.from(buffer));
  }
  const name=obracunPdf.filename(record.number,'pdf');
  res.setHeader('Content-Type','application/pdf');
  res.setHeader('Content-Disposition',obracunPdf.contentDisposition(kind==='preview'?'inline':'attachment',name));
  res.send(Buffer.from(obracunPdf.create(record,company).output('arraybuffer')));
}
// Transient PDF. No number, write, archive or journal update.
app.post('/finance/settlement-editor/preview',authRequired,financeAccess,editorExportAccess,async(req,res)=>{
  try{
    req.previewDraft={...settlementEditor.compile(req.body),number:'PREDOGLED'};
    await sendEditorExport(req,res,'preview');
  }catch(error){if(!res.headersSent)res.status(400).json({error:error.message});}
});
app.get('/finance/settlement-editor/:id/view',authRequired,profileAccess,(req,res)=>{const record=settlementEditors.find(row=>row.id===req.params.id);if(!record)return res.status(404).json({error:'Obračun ne obstaja.'});try{res.json(settlementProfiles.response(record,profileOptions(req)));}catch(e){res.status(e.status||400).json({error:e.message});}});
app.get('/finance/settlement-editor/:id/preview',authRequired,editorExportAccess,(req,res)=>sendEditorExport(req,res,'preview').catch(()=>{if(!res.headersSent)res.status(500).json({error:'Predogled obračuna ni uspel.'});}));
app.get('/finance/settlement-editor/:id/pdf',authRequired,editorExportAccess,(req,res)=>sendEditorExport(req,res,'pdf').catch(()=>{if(!res.headersSent)res.status(500).json({error:'PDF obračuna ni uspel.'});}));
app.get('/finance/settlement-editor/:id/excel',authRequired,editorExportAccess,(req,res)=>sendEditorExport(req,res,'excel').catch(()=>{if(!res.headersSent)res.status(500).json({error:'Excel obračuna ni uspel.'});}));
const billing=require('./billing-ledger');
function billingInput(){
  return {docs:finDocs,jobs,catalog:centralCatalog.items,work:workSettlements,editors:settlementEditors,
    projects,customers:finCustomers,settings:finSettings};
}
function billingBook(){return billing.ledger(billingInput());}
// A director may inspect figures after the same second factor as Finance PRO.
// The overview is read-only and contains projections, never the source stores.
app.get('/manager/project-dashboard',authRequired,requireRole(['Owner','CEO']),financeAccess,(req,res)=>{
  res.set('Cache-Control','no-store');
  if(Object.keys(req.query).length)return res.status(403).json({error:'Pregled je omejen na prijavljeno podjetje.'});
  try{
    const {jobs,projects,docs,work,catalog,editors}=billingInput();
    const {assertOwner}=require('./knowledge-context');
    for(const group of [jobs,projects,docs,work,catalog,editors,legacyPayments]){
      for(const row of group||[])assertOwner(row);
    }
    const input={projects,jobs,docs,work,catalog,editors,legacyPayments,costs:projectCosts(req.user)};
    const {company,projects:summaries}=require('./project-dashboard').build(input);
    const warnings=require('./project-warnings').warnings(input);
    const byProject=new Map(summaries.map(p=>[p.id,p]));
    company.warnings=warnings;
    for(const p of summaries)p.warnings=[];
    for(const warning of warnings)byProject.get(warning.projectId)?.warnings.push(warning);
    const body=JSON.stringify({company,projects:summaries});
    res.vary('Accept-Encoding').type('application/json');
    if(body.length<16384||!req.acceptsEncodings('gzip'))return res.send(body);
    require('node:zlib').gzip(body,{level:3},(err,buffer)=>{
      if(res.destroyed)return;
      if(err)return res.send(body);
      res.set('Content-Encoding','gzip').send(buffer);
    });
  }catch(error){
    if(error.message==='COMPANY_SCOPE_MISMATCH')return res.status(403).json({error:'Podatki ne pripadajo temu podjetju.'});
    res.status(422).json({error:'Podatki za izračun niso usklajeni. Preveri izvirnike projekta in ponovno odpri pregled.'});
  }
});
function invoiceSource(doc){
  const matches=billingBook().records().filter(source=>source.record.id===doc.sourceSettlementId);
  if(matches.length!==1)throw Error('Izberi en veljaven obračun.');
  return matches[0].record;
}
function invoiceDisplay(doc){
  delete doc.settlementAttachment;
  if(doc.billingMode==='summary'){
    const people=Object.entries(users).map(([email,user])=>({email,name:user.name}));
    doc.settlementAttachment=require('./invoice-attachment').build(doc,invoiceSource(doc),people);
  }
  const shown=require('../web/invoice-display').project(doc);
  if(shown.warning)doc.billingWarning=shown.warning;
  else delete doc.billingWarning;
}
function prepareInvoiceDisplay(doc,old){
  if(old&&!finDocDraft(old))return;
  if(doc.type!=='invoice'||!old?.sourceSettlementId||!old?.billingVersion){
    delete doc.billingMode;
    delete doc.billingIntent;
    delete doc.billingWarning;
    delete doc.settlementAttachment;
    return;
  }
  if(JSON.stringify(old)===JSON.stringify(doc))return;
  if(!old.billingMode&&!doc.billingMode&&!doc.settlementAttachment)return;
  if(!doc.billingMode)doc.billingMode=old.billingMode||'selected';
  doc.sourceSettlementId=old.sourceSettlementId;
  doc.sourceSettlementNo=old.sourceSettlementNo;
  doc.sourceSettlementVersion=old.sourceSettlementVersion||1;
  invoiceDisplay(doc);
}
app.get('/finance/docs/:id/settlement.pdf',authRequired,financeAccess,async(req,res)=>{
  const doc=finDocs.find(d=>d.id===req.params.id);
  if(!doc?.settlementAttachment||doc.billingMode!=='summary')return res.status(404).json({error:'Račun nima pripetega obračuna.'});
  try{
    const pdf=await require('./invoice-attachment').pdf(doc);
    res.set('Cache-Control','private, no-store').attachment('Obracun-'+doc.sourceSettlementNo+'-v'+doc.sourceSettlementVersion+'.pdf').type('application/pdf').send(pdf);
  }catch(e){res.status(e.status||400).json({error:e.message});}
});
// A preview follows the same reservation and profile checks as saving. It
// never assigns a number, creates a document, or touches the PDF archive.
app.post('/finance/docs/:id/preview',authRequired,financeAccess,companyScope.scopeRequest,async(req,res)=>{
  try{
    const old=finDocs.find(d=>d.id===req.params.id);
    if(!old?.billingVersion||!old.sourceSettlementId||!finDocDraft(old)||req.body?.id!==old.id||
       req.body?.type!=='invoice'||!Array.isArray(req.body.items))return res.status(400).json({error:'Odpri shranjen osnutek računa iz obračuna.'});
    const doc={...req.body,id:old.id,status:'Osnutek',no:'',sourceSettlementId:old.sourceSettlementId,sourceSettlementNo:old.sourceSettlementNo};
    delete doc.pdfArchive;
    delete doc.legalSnapshot;
    billing.validate(billingInput(),finDocs.map(d=>d===old?doc:structuredClone(d)));
    prepareInvoiceDisplay(doc,old);
    doc.totals=require('../web/finance-calc').documentTotals(doc.items);
    const font=fs.readFileSync(path.join(WEB_DIR,'vendor/fonts/DejaVuSans.ttf')).toString('base64');
    const pdf=await financePdfLib.documentPdf(doc,font);
    res.set('Cache-Control','private, no-store').type('application/pdf').send(Buffer.from(pdf.output('arraybuffer')));
  }catch(e){res.status(e.status||400).json({error:e.message});}
});
function prepareInvoice(req,res,adapter){
  return withFinanceWrite(async()=>{
    const result=billingBook().transfer(req.params.id,req.body||{},req.user.email,adapter);
    if(result.created){
      invoiceDisplay(result.doc);
      saveFinDocs([...finDocs,result.doc]);
    }
    res.status(result.created?201:200).json(result.doc);
  }).catch(e=>{if(!res.headersSent)res.status(e.status||400).json({error:e.message});});
}
app.get('/finance/billable-settlements',authRequired,financeAccess,(req,res)=>{
  try{res.set('Cache-Control','no-store').json(billingBook().list());}
  catch(e){res.status(400).json({error:e.message});}
});
app.post('/finance/billable-settlements/:id/create-invoice',authRequired,financeAccess,companyScope.scopeRequest,(req,res)=>prepareInvoice(req,res));
app.post('/finance/settlement-editor/:id/create-invoice',authRequired,financeAccess,companyScope.scopeRequest,(req,res)=>prepareInvoice(req,res,'editor'));
app.put('/finance/settlement-editor/:id',authRequired,financeAccess,async(req,res)=>{
  try{
    const body=req.body&&typeof req.body==='object'&&!Array.isArray(req.body)?req.body:{};
    await withFinanceWrite(async()=>{
      const current=settlementEditors.find(row=>row.id===req.params.id);
      if(!current)return res.status(404).json({error:'Obračun ne obstaja.'});
      if(settlementEditor.isLocked(current))return res.status(409).json({error:'Izdan ali arhiviran obračun je nespremenljiv.'});
      if(!settlementIsCeo(req.user))body.notes=current.notes;
      const compiled=settlementEditor.compile({...current,...body,mode:body.mode||body.kind||current.mode,periodFrom:body.periodFrom||body.from||current.periodFrom,periodTo:body.periodTo||body.to||current.periodTo});
      const next={...compiled,id:current.id,number:current.number,status:'Osnutek',issued:false,archived:false,createdAt:current.createdAt,createdBy:current.createdBy,updatedAt:Date.now(),updatedBy:req.user.email};
      settlementEditors=settlementEditors.map(row=>row.id===current.id?next:row);
      saveSettlementEditors();
      res.json(settlementResponse(req,next));
    });
  }catch(e){if(!res.headersSent)res.status(400).json({error:e.message});}
});
app.post('/finance/settlement-editor/:id/issue',authRequired,financeAccess,async(req,res)=>{
  const archive=req.body&&req.body.status==='Arhivirano';
  try{
    await withFinanceWrite(async()=>{
      const current=settlementEditors.find(row=>row.id===req.params.id);
      if(!current)return res.status(404).json({error:'Obračun ne obstaja.'});
      if(settlementEditor.isLocked(current))return res.status(409).json({error:'Izdan ali arhiviran obračun je nespremenljiv.'});
      const next={...current,status:archive?'Arhivirano':'Izdano',issued:!archive,archived:archive,immutable:true,lockedAt:Date.now(),lockedBy:req.user.email};
      settlementEditors=settlementEditors.map(row=>row.id===current.id?next:row);
      saveSettlementEditors();
      res.json(settlementResponse(req,next));
    });
  }catch(e){if(!res.headersSent)res.status(400).json({error:e.message});}
});
// Finance bridge: dnevniki -> obračun. Ne spreminja obstoječih job zapisov.
// FIN-B1c: isti dnevnik je lahko enkrat na računu stranke (invoice) in enkrat na internem obračunu (internal). Znotraj tira šteje tudi osnutek; storno sprosti.
function finJobBillingDoc(d,track){return d&&String(d.type||'')===track&&(track==='invoice'||track==='internal')&&!/^storn/i.test(String(d.status||''));}
function finBilledJobIds(docs,track){const ids=new Set();for(const d of docs||[]){if(!finJobBillingDoc(d,track))continue;for(const id of d.sourceJobIds||[])ids.add(String(id));}return ids;}
app.get("/finance/unbilled-jobs", authRequired, financeAccess, (req,res)=>{
  const projectId=String(req.query.projectId||"");
  const objectId=String(req.query.objectId||"");
  const from=Number(req.query.from||0), to=Number(req.query.to||32503680000000);
  const track=req.query.track==='internal'?'internal':'invoice';
  const list=(jobs||[]).filter(j=>(!projectId||String(j.projectId)===projectId)&&(!objectId||(String(j.objectId||"")===objectId||(j.objectEntries||[]).some(e=>String(e.objectId)===objectId)))&&j.ts>=from&&j.ts<=to&&!j.financeDocId);
  const book=track==='invoice'?billingBook():null;
  const billed=book?new Set():finBilledJobIds(finDocs,track);
  const context=require('./knowledge-context').create({catalog:centralCatalog.items,confirmedRules:v5Knowledge.confirmedRules()});
  res.json(list.filter(j=>!billed.has(String(j.id))).map(j=>{
    context.check(j);
    return {...j,materials:(j.materials||[]).map(context.journalMaterial),
      ...(book?{billableLines:book.unbilled(j).filter(row=>!objectId||row.objectId===objectId)}:{})};
  }).filter(j=>!book||j.billableLines.length));
});
app.post("/finance/mark-jobs-billed", authRequired, financeAccess, (req,res)=>{
  const ids=new Set(Array.isArray(req.body?.jobIds)?req.body.jobIds.map(String):[]);
  const docId=String(req.body?.docId||"");
  let count=0;
  jobs=jobs.map(j=>{ if(ids.has(String(j.id))){count++;return {...j,financeDocId:docId,financeBilledAt:Date.now()};} return j; });
  saveJobs(); res.json({success:true,count});
});
// Adapter za DDV lookup. Najprej vedno preveri lokalne stranke. Zunanji register se priklopi preko nastavitev/API adapterja.
app.get("/finance/customer-by-vat/:vat", authRequired, financeAccess, async (req,res)=>{
  const vat=String(req.params.vat||"").replace(/\s+/g,"").toUpperCase();
  const local=(finCustomers||[]).find(c=>String(c.vatId||"").replace(/\s+/g,"").toUpperCase()===vat);
  if(local) return res.json({source:"local",customer:local});
  return res.status(404).json({error:"Stranka še ni v lokalni bazi. Za samodejni AJPES/VIES lookup nastavi zunanji DDV adapter.",vat,adapterRequired:true});
});

app.get("/finance/stats", authRequired, financeAccess, (req,res)=>{
  const docs = finDocs || [];
  const invoices = docs.filter(d => normalizeFinDocType(d.type) === "invoice");
  const paid = invoices.filter(d => String(d.status||"").toLowerCase().includes("pla"));
  const unpaid = invoices.filter(d => !String(d.status||"").toLowerCase().includes("pla"));
  const now = Date.now();
  const overdue = unpaid.filter(d => d.dueDate && new Date(d.dueDate).getTime() < now);
  const revenue = invoices.reduce((s,d)=>s + Number(d?.totals?.gross || 0),0);
  const vatLiability = docs.reduce((s,d)=>s + Number(d?.totals?.vat || 0) * (normalizeFinDocType(d.type)==="credit" ? -1 : 1),0);
  res.json({ invoiceCount: invoices.length, paidCount: paid.length, unpaidCount: unpaid.length, overdueCount: overdue.length, revenue, vatLiability, todo: "TODO: povezati odhodke/prejete ra?une, ko bo backend hranil expense dokumente." });
});


// Additive upgrade: existing JSON stores and IDs remain compatible.
const imports = require('./import-core');
const finImportDir=path.join(DATA_DIR,'uploads','finance-imports');fs.mkdirSync(finImportDir,{recursive:true});
const finImportUpload=uploadPolicy.createUploader((req, file, cb) => cb(null, finImportDir));
const finCatalog=path.join(DATA_DIR,'finance_catalog.json'),finRules=path.join(DATA_DIR,'finance_ai_rules.json');
let centralCatalog=readJSON(finCatalog,{version:2,items:[]}),aiRules=readJSON(finRules,[]);
centralCatalog.items ||= []; finLearned.priceSources ||= []; finMaterialPrices.byId ||= {};
const corrections=require('./confirmed-learning');
for(const rule of aiRules)require('./knowledge-context').assertOwner(rule);
const activeCorrections=()=>aiRules.filter(r=>!r.revokedAt);
const saveCatalog=()=>{writeJSON(finCatalog,centralCatalog);refreshFinanceSearch();},saveAiRules=()=>writeJSON(finRules,aiRules);
function parseMoneySI(v){return imports.money(v);}
function catalogKey(x){return String(x.name||'').toLowerCase().normalize('NFKC').replace(/\b(sistema|sistem)\b/g,'').replace(/[^a-z0-9čšž]+/gi,' ').trim().split(' ').sort().join(' ');}
function syncCatalogFromLegacy(updatePrices=false,materialId=null){
  for(const [kind,list]of [['MATERIAL',materials],['STORITVE',finServices]])for(const row of list||[]){
    if(materialId&&(kind!=='MATERIAL'||row.id!==materialId))continue;
    const field=kind==='MATERIAL'?'materialId':'serviceId';
    const identity=require('./item-identity');
    let c=centralCatalog.items.find(x=>x[field]===row.id);
    if(!c){
      const possible=centralCatalog.items.filter(x=>!x[field]&&x.kind===kind&&x.name===row.name&&x.uom===row.uom&&!identity.conflictsIn([row,x]).length);
      if(possible.length===1)c=possible[0];
    }
    const rawPrice=kind==='MATERIAL'?(finMaterialPrices.byId[row.id]??row.price):row.price;
    const price=rawPrice==null||!String(rawPrice).trim()?null:parseMoneySI(rawPrice);
    if(!c){c={...identity.properties(row),id:crypto.randomUUID(),[field]:row.id,name:row.name,category:row.category||kind,kind,uom:row.uom||null,activePrice:price,vat:row.vat??22,priceHistory:[],createdAt:Date.now()};centralCatalog.items.push(c);}
    else {c[field]=row.id;c.priceHistory ||= [];if(updatePrices){if(Number.isFinite(price)&&c.activePrice!==price)c.priceHistory.push({price:c.activePrice,at:Date.now(),source:'manual-previous'});Object.assign(c,{name:row.name,category:row.category||c.category,uom:row.uom||c.uom,activePrice:price,vat:row.vat??c.vat});}else{row.price=c.activePrice;if(kind==='MATERIAL')finMaterialPrices.byId[row.id]=c.activePrice;}}
  }
  const defaultRate=centralCatalog.items.find(c=>c.defaultWorkRate);if(defaultRate&&finSettings.hourlyRate!==defaultRate.activePrice){finSettings.hourlyRate=defaultRate.activePrice;saveFinSettings();}
  saveCatalog();
}
function catalogMaterial(m){const c=centralCatalog.items.find(x=>x.materialId===m.id);const listed=c?.activePrice??finMaterialPrices.byId[m.id]??m.price;return {...m,price:require('./knowledge-matching').price({activePrice:listed}),catalogId:c?.id};}
if(!fs.existsSync(finCatalog)){
  const migrationBackup=path.join(DATA_DIR,'backups','before-central-catalog-v2');fs.mkdirSync(migrationBackup,{recursive:true});
  for(const file of [P.materials,FIN.services,FIN.materialPrices,FIN.docs,FIN.settings])if(fs.existsSync(file)&&!fs.existsSync(path.join(migrationBackup,path.basename(file))))fs.copyFileSync(file,path.join(migrationBackup,path.basename(file)));
}
syncCatalogFromLegacy();
if(!centralCatalog.items.some(c=>c.defaultWorkRate)){
  const serviceId='housetech-default-work-service',price=finSettings.hourlyRate==null||finSettings.hourlyRate===''?null:parseMoneySI(finSettings.hourlyRate);
  const c={id:'housetech-default-work-rate',serviceId,name:'Delo / ura',category:'DELO',kind:'DELO',uom:'h',activePrice:Number.isFinite(price)?price:null,vat:finSettings.defaultVat??22,priceHistory:[],defaultWorkRate:true};centralCatalog.items.push(c);
  if(!finServices.some(s=>s.id===serviceId))finServices.push({id:serviceId,name:c.name,category:c.category,uom:c.uom,price:c.activePrice,vat:c.vat});saveCatalog();saveFinServices();
}
finSettings.hourlyRate=centralCatalog.items.find(c=>c.defaultWorkRate).activePrice;
const progressJobs=new Map();
function setProgress(req,message,extra={}){const id=req.headers['x-import-job'];if(!id)return;progressJobs.set(String(id),{owner:req.user.email,message,updatedAt:Date.now(),...extra});}
app.get('/finance/import-progress/:id',authRequired,financeAccess,(req,res)=>{const p=progressJobs.get(req.params.id);if(!p||p.owner!==req.user.email)return res.status(404).json({error:'JOB_NOT_FOUND'});const {owner,...data}=p;res.json(data);});
const progressCleanup=setInterval(()=>{for(const [id,p]of progressJobs)if(Date.now()-p.updatedAt>3600000)progressJobs.delete(id);},600000);progressCleanup.unref();
function cleanupImports(files){for(const f of files||[])if(f.path&&path.resolve(f.path).startsWith(path.resolve(finImportDir)+path.sep)){try{fs.unlinkSync(f.path);}catch{}}const dirs=new Set((files||[]).map(f=>path.dirname(f.path)));for(const d of dirs)if(d!==finImportDir){try{fs.rmdirSync(d);}catch{}}}
const bankFileReview=require('./bank-file-review');
const bankFileUpload=require('multer')({dest:finImportDir,limits:{fileSize:12*1024*1024,files:1,fields:4,fieldSize:1000,parts:5}}).single('statement');
let bankReviewBusy=false;
const bankMatch=require('./bank-match');
function bankMatchOptions(t){
 return {money:parseMoneySI,typeOf:d=>normalizeFinDocType(d.type),paid:d=>{
   const legacy=t.type==='in'?legacyPayments.filter(p=>p.docId===d.id):[];
   return [...legacy,...(d.bankPayments||[])].reduce((sum,p)=>sum+Math.round(parseMoneySI(p.amount)*100),0)/100;
 }};
}
function bankMatchPool(t){return t.type==='in'?finDocs:finReceived;}
function matchEvidence(t,doc){const opts=bankMatchOptions(t);return bankMatch.evidence(t,doc,{money:opts.money,paid:opts.paid(doc)});}
function matchTransaction(t){return bankMatch.match(t,t?bankMatchPool(t):[],t?bankMatchOptions(t):{});}
app.get('/finance/transactions/:id/candidates',authRequired,financeAccess,(req,res)=>{
 const t=finTransactions.find(x=>x.id===req.params.id);if(!t||t.linkedDocId||t.linkedReceivedId)return res.status(404).json({error:'Odprta transakcija ne obstaja.'});
 res.set('Cache-Control','no-store').json({direction:t.type,amount:t.amount,currency:t.currency||'EUR',candidates:bankMatch.ranked(t,bankMatchPool(t),bankMatchOptions(t))});
});
function transactionSeen(){return require('./bank-duplicates').index(finTransactions);}
const aiUnavailable=(req,res)=>res.status(501).json({error:'AI_UNAVAILABLE',message:'Funkcija ni na voljo brez zunanje AI.'});
app.get('/finance/integrations/status',authRequired,financeAccess,aiUnavailable);
app.post(['/finance/integrations/ai/test','/finance/integrations/openai/test'],authRequired,financeAccess,aiUnavailable);
const bankPreviews=require('./bank-preview').create();
const intelligenceReview=require('./intelligence-core');
app.post('/finance/bank/import',authRequired,financeAccess,bankFileUpload,async(req,res)=>{
  let files=[],ownsBusy=false;try{
    if(!req.file)throw new Error('Izberite datoteko.');if(bankReviewBusy)throw new Error('Drug bančni pregled še poteka.');bankReviewBusy=true;ownsBusy=true;files=await bankFileReview.files(req.file,finImportDir);const rows=[],accounts=[],errors=[],fallback=finAccounts.find(a=>a.id===req.body?.accountId);
    for(let i=0;i<files.length;i++){setProgress(req,`Analiziram dokument ${i+1}/${files.length}...`);try{const result=await bankFileReview.analyze(files[i],fallback);if(!result.transactions.length&&!result.accounts.length)throw new Error('Ni najdenih transakcij ali stanja.');if(rows.length+result.transactions.length>5000)throw new Error('Največ 5000 transakcij na paket. Razdeli izpiske.');rows.push(...result.transactions);accounts.push(...result.accounts);}catch(e){errors.push({file:files[i].originalname,error:e.message});}}
    const seen=transactionSeen();let duplicates=0,autoMatched=0,review=0;
    for(const t of rows){const duplicate=seen.check(t);seen.add(t);
      if(duplicate){t.duplicate=true;t.duplicateKind=duplicate;duplicates++;continue;}const m=matchTransaction(t);Object.assign(t,{matchStatus:m.status,match:m.match,matchCandidates:m.candidates});if(m.status==='auto')autoMatched++;if(m.status==='review')review++;}
    const byDoc=new Map();for(const t of rows.filter(t=>!t.duplicate&&t.matchStatus==='auto')){const k=t.type+'|'+t.match.id;if(byDoc.has(k)){const other=byDoc.get(k);if(other.matchStatus==='auto'){other.matchStatus='review';autoMatched--;review++;}t.matchStatus='review';autoMatched--;review++;}else byDoc.set(k,t);}
    bankPreviews.remember(req.user.email,rows,accounts);
    setProgress(req,'Predogled uvoza je pripravljen.',{done:true});res.json({analysis:intelligenceReview.bankReview(rows,errors),transactions:rows,accounts,balancePreview:bankAccounts.summary(bankAccounts.merge(finAccounts,accounts),[...finTransactions,...rows.filter(t=>!t.duplicate)],{}),summary:{filesAnalyzed:files.length,transactionsFound:rows.length,totalParsed:rows.length,newTransactions:rows.length-duplicates,imported:rows.length-duplicates,duplicates,duplicatesSkipped:duplicates,autoMatched,review},errors,preview:true});
  }catch(e){setProgress(req,e.message,{done:true,error:true});res.status(400).json({...intelligenceReview.failure(e),error:'BANK_IMPORT_FAILED'});}finally{cleanupImports([...files,...(req.file?[req.file]:[])]);if(ownsBusy)bankReviewBusy=false;}
});
function commitBank({accounts=finAccounts,transactions,docs,received}){
 importTx.commit(DATA_DIR,new Map([[FIN.accounts,accounts],[FIN.transactions,transactions],
   [FIN.docs,docs],[FIN.received,received]]),durable.recordGroup);
 finAccounts=accounts;finTransactions=transactions;finDocs=docs;finReceived=received;refreshFinanceSearch();
}
app.post('/finance/bank/commit',authRequired,financeAccess,companyScope.scopeRequest,(req,res,next)=>withFinanceWrite(()=>{
  try{
    if(req.body?.confirmed!==true||!Array.isArray(req.body.transactions)||req.body.transactions.length>5000)throw new Error('Potrdi predogled največ 5000 transakcij.');
    const candidates=bankPreviews.verify(req.user.email,req.body.transactions,req.body.accounts||[]);
    const nextAccounts=bankAccounts.merge(finAccounts,req.body.accounts||[]);
    const distinct=new Set(Array.isArray(req.body.distinct)?req.body.distinct:[]);
    const allowed=new Set(req.body.transactions.filter(x=>x.duplicateKind==='possible').map(x=>x.id));
    if([...distinct].some(id=>!allowed.has(id)))throw new Error('Preveri izbiro ločenih plačil.');
    const incoming=req.body.transactions.filter(x=>!x.duplicate||distinct.has(x.id)).map(x=>{const t=imports.normalizeTx(x);require('./review-core').assertReview('bank',t,validDate);return {...t,...(distinct.has(x.id)?{distinctConfirmedBy:req.user.email}:{}),sourceFile:String(x.sourceFile||'')};}),seen=transactionSeen();let added=0,autoMatched=0,review=0;
    for(const t of incoming)if(t.accountId&&!nextAccounts.some(a=>a.id===t.accountId&&a.currency===t.currency))throw new Error('Preveri račun in valuto transakcije.');
    // Recompute matches on the backend, never trust a browser-provided document ID.
    const updates={accounts:nextAccounts,transactions:[...finTransactions],docs:structuredClone(finDocs),received:structuredClone(finReceived)};
    const counts=new Map();for(const t of incoming){const m=matchTransaction(t);if(m.match){const key=t.type+'|'+m.match.id;counts.set(key,(counts.get(key)||0)+1);}}
    for(const t of incoming){const duplicate=seen.check(t);
      if(duplicate==='exact'||(duplicate&&!t.distinctConfirmedBy))continue;
      let m=matchTransaction(t);if(m.match&&(counts.get(t.type+'|'+m.match.id)>1||candidates.get(t.importFingerprint)!==m.match.id))m={...m,status:'review'};
      Object.assign(t,{matchStatus:m.status,matchCandidates:m.candidates});
      if(m.status==='auto'&&m.evidence){
        const d=(t.type==='in'?updates.docs:updates.received).find(d=>d.id===m.match.id);
        if(!d)throw new Error('Povezava nima dokumenta.');
        bankMatch.settle(t,d,m.match,req.user.email,true);autoMatched++;
      }
      if(m.status==='review')review++;
      updates.transactions.push(t);seen.add(t);added++;
    }
    commitBank(updates);logFinance('bank_import',{by:req.user.email,added,autoMatched,review});res.json({success:true,added,imported:added,duplicatesSkipped:incoming.length-added,totalParsed:incoming.length,autoMatched,review});
  }catch(e){res.status(400).json({...intelligenceReview.failure(e),error:'BANK_COMMIT_FAILED'});}
}).catch(next));
app.post('/finance/transactions/:id/link',authRequired,financeAccess,(req,res,next)=>withFinanceWrite(()=>{
  const t=finTransactions.find(x=>x.id===req.params.id);
  const documentId=String(req.body?.documentId||'');
  if(!t||!documentId)return res.status(400).json({error:'Neveljavna transakcija ali račun.'});
  if(!(Number(t.amount)>0))return res.status(400).json({error:'Neveljaven znesek transakcije.'});
  const issued=finDocs.find(x=>x.id===documentId);
  const received=finReceived.find(x=>x.id===documentId);
  if(t.type==='out'&&issued&&['invoice','advance'].includes(normalizeFinDocType(issued.type)))return res.status(400).json({error:'Smer plačila ne ustreza dokumentu.'});
  if(t.type==='in'&&received)return res.status(400).json({error:'Smer plačila ne ustreza dokumentu.'});
  const d=t.type==='in'?issued:received;
  if(!d)return res.status(400).json({error:'Neveljavna transakcija ali račun.'});
  if(t.type==='in'&&!['invoice','advance'].includes(normalizeFinDocType(d.type)))return res.status(400).json({error:'Smer plačila ne ustreza dokumentu.'});
  if(t.linkedDocId===d.id||t.linkedReceivedId===d.id||d.bankTransactionId===t.id)return res.status(400).json({error:'Transakcija je že povezana s tem dokumentom.'});
  if(t.linkedDocId||t.linkedReceivedId||d.bankTransactionId||(['plačano','paid','poravnano'].includes(String(d.status||'').trim().toLowerCase())&&normalizeFinDocType(d.type)!=='advance'))return res.status(400).json({error:'Transakcija ali račun je že povezan.'});
  if(!bankMatch.eligible(d,t.type,x=>normalizeFinDocType(x.type)))return res.status(400).json({error:'Dokument ni odprt za povezavo.'});
  const evidence=matchEvidence(t,d);
  if(evidence.ibanConflict&&req.body?.confirmDifferentPartner!==true)return res.status(400).json({error:'IBAN partnerja se razlikuje. Preveri ročno in potrdi.'});
  let fxPayment;
  if(d.fx){
    try{fxPayment=require('./receipt-fx').payment(d,t,req.body,req.user.email);}
    catch(e){return res.status(400).json({error:e.message});}
  }
  if(!fxPayment&&!evidence.exactAmount&&!(evidence.partial&&req.body?.confirmPartial===true)){
    return res.status(400).json({error:evidence.partial?'Znesek je nižji od preostanka. Potrdi delno plačilo.':'Znesek transakcije se ne ujema z odprtim zneskom dokumenta.'});
  }
  if(fxPayment){
    const linkEvidence={signals:['potrditev',...evidence.signals],documentId:d.id,documentNo:evidence.label,amountCents:evidence.amountCents,reference:evidence.reference,fxPayment};
    const transactions=finTransactions.map(x=>x===t?{...t,linkedReceivedId:d.id,matchStatus:'confirmed',matchEvidence:linkEvidence}:x);
    const received=finReceived.map(x=>x===d?{...d,status:'Plačano',paidDate:t.date,paidAt:t.date,bankTransactionId:t.id,paymentMatch:linkEvidence,fxPayment}:x);
    importTx.commit(DATA_DIR,new Map([[FIN.transactions,transactions],[FIN.received,received]]),durable.recordGroup);
    finTransactions=transactions;finReceived=received;refreshFinanceSearch();
    return res.json({ok:true,evidence:linkEvidence});
  }
  const tx={...t},doc={...d};
  const linkEvidence=bankMatch.settle(tx,doc,evidence,req.user.email);
  const replace=x=>x===d?doc:x;
  commitBank({transactions:finTransactions.map(x=>x===t?tx:x),docs:finDocs.map(replace),received:finReceived.map(replace)});
  rememberRule({type:'invoice-link',from:t.payerPayee||t.description,to:d.no||d.id,supplier:t.payerPayee,documentId:d.id},req.user.email);
  res.json({ok:true,evidence:linkEvidence,remaining:doc.remaining});
}).catch(next));
function rememberRule(rule,email){
 if(finSettings.aiLearning==='off')return;
 corrections.record(aiRules,rule,email,companyScope.current?.companyId);
 saveAiRules();
}
const catalogClean=require('./finance-catalog-clean');
const cleanupFile=path.join(DATA_DIR,'finance_catalog_cleanup.json');
let catalogCleanup=readJSON(cleanupFile,catalogClean.emptyStore());
catalogCleanup.plans ||= [];catalogCleanup.backups ||= [];catalogCleanup.audit ||= [];
const saveCleanup=()=>writeJSON(cleanupFile,catalogCleanup);
function cleanupSnapshot(){
  const raw=(file,value)=>fs.existsSync(file)?fs.readFileSync(file,'utf8'):JSON.stringify(value);
  return {catalog:centralCatalog,materials,docs:finDocs,catalogText:raw(finCatalog,centralCatalog),materialsText:raw(P.materials,materials),docsText:raw(FIN.docs,finDocs)};
}
function commitCleanup(store,next,originals){
  const writes=new Map([[finCatalog,next.catalog],[P.materials,next.materials],[FIN.docs,next.docs],[cleanupFile,store]]);
  importTx.commit(DATA_DIR,writes,durable.recordGroup,fs.renameSync,originals);
  catalogCleanup=store;centralCatalog=next.catalog;materials=next.materials;finDocs=next.docs;refreshFinanceSearch();
}
app.get('/finance/catalog/cleanup/latest',authRequired,financeAccess,(req,res)=>{
  if(!catalogClean.isOwner(users,req.user.email))return res.sendStatus(403);
  const latest=catalogCleanup.backups.at(-1);
  res.set('Cache-Control','no-store').json({backupId:latest?.after&&!latest.restoredAt?latest.id:null});
});
app.post('/finance/catalog/cleanup/preview',authRequired,financeAccess,(req,res)=>{
  if(!catalogClean.isOwner(users,req.user.email))return res.status(403).json({error:'Samo Owner ali CEO lahko čisti katalog.'});
  const report=catalogClean.preview({catalog:centralCatalog,materials,docs:finDocs,users,mappings:req.body&&req.body.mappings});
  catalogCleanup.audit.push({at:new Date().toISOString(),actor:String(req.user.email).toLowerCase(),action:'preview',planId:'',backupId:'',counts:{mappings:report.mappings.length,deletes:0}});
  saveCleanup();
  const pending=catalogCleanup.plans.find(p=>p.hash===report.planHash&&p.status==='pending');
  report.approvals=(pending?.approvals||[]).filter(a=>catalogClean.isOwner(users,a.email)).length;
  res.json(report);
});
app.post('/finance/catalog/cleanup/approve',authRequired,financeAccess,(req,res)=>{
  if(!catalogClean.isOwner(users,req.user.email))return res.status(403).json({error:'Samo Owner ali CEO lahko čisti katalog.'});
  const result=catalogClean.approve(catalogCleanup,users,req.user.email,req.body&&req.body.mappings,String(req.body&&req.body.planHash||''),centralCatalog,{materials,docs:finDocs});
  if(!result.ok)return res.status(result.status).json({error:result.error});
  saveCleanup();
  res.status(result.status).json(result);
});
app.post('/finance/catalog/cleanup/apply',authRequired,financeAccess,(req,res)=>{
  if(!catalogClean.isOwner(users,req.user.email))return res.status(403).json({error:'Samo Owner ali CEO lahko čisti katalog.'});
  const store=structuredClone(catalogCleanup);
  const result=catalogClean.apply(store,cleanupSnapshot(),users,req.user.email,req.body&&req.body.mappings,String(req.body&&req.body.planHash||''));
  if(!result.ok)return res.status(result.status).json({error:result.error});
  const backupDir=path.join(DATA_DIR,'finance-catalog-backups');fs.mkdirSync(backupDir,{recursive:true});
  writeJSON(path.join(backupDir,result.backupId+'.json'),result.backup);
  commitCleanup(store,result);
  res.status(result.status).json({ok:true,backupId:result.backupId,planId:result.planId,deletes:0});
});
app.post('/finance/catalog/cleanup/rollback',authRequired,financeAccess,(req,res)=>{
  if(!catalogClean.isOwner(users,req.user.email))return res.status(403).json({error:'Samo Owner ali CEO lahko povrne katalog.'});
  const backupId=String(req.body&&req.body.backupId||'');
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(backupId))return res.status(400).json({error:'Neveljavna varnostna kopija.'});
  if(!(catalogCleanup.backups||[]).some(row=>row.id===backupId))return res.status(404).json({error:'Varnostna kopija ne obstaja.'});
  const backupDir=path.resolve(DATA_DIR,'finance-catalog-backups');
  const targetPath=path.resolve(backupDir,backupId+'.json');
  if(!targetPath.startsWith(backupDir+path.sep))return res.status(400).json({error:'Neveljavna varnostna kopija.'});
  if(!fs.existsSync(targetPath))return res.status(404).json({error:'Varnostna kopija ne obstaja.'});
  const backup=readJSON(targetPath,null);
  if(backup?.id!==backupId)return res.status(409).json({error:'Kopija se ne ujema z izbiro.'});
  const store=structuredClone(catalogCleanup);
  const result=catalogClean.rollback(store,users,req.user.email,backup,{catalog:centralCatalog,materials,docs:finDocs});
  if(!result.ok)return res.status(result.status).json({error:result.error});
  commitCleanup(store,{catalog:JSON.parse(result.catalog),materials:JSON.parse(result.materials),docs:JSON.parse(result.docs)},
    new Map([[finCatalog,result.catalog],[P.materials,result.materials],[FIN.docs,result.docs]]));
  res.status(result.status).json({ok:true,backupId});
});
app.get('/catalog',authRequired,(req,res)=>res.json(centralCatalog));
app.get('/finance/payments',authRequired,financeAccess,(req,res)=>res.json(legacyPayments));
app.get('/finance/catalog',authRequired,financeAccess,(req,res)=>res.json(centralCatalog));
app.get('/finance/ai/rules',authRequired,financeAccess,(req,res)=>res.set('Cache-Control','private, no-store').json(aiRules));
app.post('/finance/ai/rules',authRequired,financeAccess,(req,res)=>{
 try{
  require('./knowledge-context').assertOwner(req.body);
  if(finSettings.aiLearning==='off')throw Error('Učenje je izklopljeno.');
  rememberRule(corrections.correction(req.body),req.user.email);
  res.json({ok:true});
 }catch(e){res.status(400).json(intelligenceReview.failure(e));}
});
app.delete('/finance/ai/rules/:id',authRequired,financeAccess,(req,res)=>{
 try{
  const revoked=corrections.revoke(aiRules,req.params.id,req.user.email);
  const next=aiRules.map(x=>x.id===revoked.id?revoked:x);
  writeJSON(finRules,next);aiRules=next;res.json({ok:true});
 }catch(e){res.status(400).json(intelligenceReview.failure(e));}
});
function uniqueCatalogHistory(rows){
  const seen=new Set();return rows.filter(h=>{if(!h.documentNo&&!h.sourceFile)return true;const key=JSON.stringify([h.documentNo||'',h.sourceFile||'',h.date||'',h.name||'',h.price,h.discount,h.qty]);if(seen.has(key))return false;seen.add(key);return true;});
}
function normalizeCatalogItems(raw){
  const groups=new Map();
  for(const item of raw){if(!item.name.trim()||!Number.isFinite(item.price)||item.price<0||item.discount<0||item.discount>100||item.vat<0||item.vat>100)throw new Error('AI postavka ima neveljaven naziv/ceno/popust/DDV.');
    const rule=activeCorrections().find(r=>['catalog-confirmation','correction'].includes(r.type)&&catalogKey({name:r.from})===catalogKey(item));
    const x={...item,originalName:item.name,name:rule?.to||item.name,category:rule?.category||item.category,uom:item.uom.toLowerCase()};const k=catalogKey(x)+'|'+x.uom+'|'+x.kind;if(!groups.has(k))groups.set(k,[]);groups.get(k).push(x);
  }
  return [...groups.values()].map(g=>{
    let history=g.map(x=>({date:imports.date(x.documentDate),price:x.price,discount:x.discount,discountedPrice:x.discountedPrice,vat:x.vat,qty:x.qty,documentNo:x.documentNo,sourceFile:x.sourceFile,name:x.originalName}));
    const candidates=centralCatalog.items.filter(y=>catalogKey(y)===catalogKey(g[0])&&y.uom.toLowerCase()===g[0].uom&&y.kind===g[0].kind);
    const existing=candidates.length===1?candidates[0]:null;const variants=[...new Set(g.map(x=>x.originalName))];
    history=uniqueCatalogHistory([...(existing?.priceHistory||[]).filter(h=>(h.documentNo||h.sourceFile)&&Number.isFinite(h.price)),...history]).sort((a,b)=>String(a.date||'').localeCompare(String(b.date||'')));
    const prices=history.map(x=>x.price),last=history.at(-1);
    const needsReview=history.some(h=>!h.date)||!g[0].uom;const merge=variants.length>1||candidates.length>1;
    return {...g[0],id:crypto.randomUUID(),variants,history,lastPrice:last.price,proposedPrice:last.price,avgPrice:prices.reduce((a,b)=>a+b,0)/prices.length,minPrice:Math.min(...prices),maxPrice:Math.max(...prices),documentCount:new Set(history.map(x=>x.sourceFile+'|'+x.documentNo)).size,status:needsReview?'ZA PREGLED':merge?'MOŽEN DUPLIKAT':existing?(existing.activePrice!==last.price?'SPREMEMBA CENE':'OBSTAJA'):'NOVO',existingId:existing?.id||null,selected:!needsReview&&!merge,mergeConfirmed:false};
  });
}
app.post('/finance/ai/catalog-from-samples',authRequired,financeAccess,finImportUpload.array('samples',50),(req,res)=>{
  cleanupImports(req.files||[]);
  res.status(501).json({error:'AI_UNAVAILABLE',message:'Funkcija ni na voljo brez zunanje AI.'});
});
app.post('/finance/ai/catalog-publish',authRequired,financeAccess,(req,res)=>{
  try{
    if(req.body?.confirmed!==true)throw new Error('Pred objavo je potrebna izrecna potrditev.');
    const items=(req.body.items||[]).filter(x=>x.selected===true);if(!items.length)throw new Error('Označite vsaj eno postavko.');
    for(const x of items){if(!x.name?.trim()||!x.uom?.trim()||!imports.kinds.includes(x.kind)||!Number.isFinite(imports.money(x.proposedPrice))||imports.money(x.proposedPrice)<0)throw new Error('Neveljavna postavka: '+(x.name||''));if(x.status==='MOŽEN DUPLIKAT'&&!x.mergeConfirmed)throw new Error('Potrdite predlagano združitev: '+x.name);if(x.existingId&&!centralCatalog.items.some(c=>c.id===x.existingId))throw new Error('Cenik se je spremenil; ponovite pregled.');}
    for(const x of items){let c=centralCatalog.items.find(c=>c.id===x.existingId);const price=imports.money(x.proposedPrice),vat=Number.isFinite(x.vat)?x.vat:22;
      if(!c){c={id:crypto.randomUUID(),priceHistory:[],createdAt:Date.now()};centralCatalog.items.push(c);}
      const previous=c.activePrice;Object.assign(c,{name:x.name.trim(),description:String(x.description||''),category:String(x.category||x.kind),uom:x.uom.trim(),kind:x.kind,activePrice:price,vat});
      c.priceHistory=uniqueCatalogHistory([...(c.priceHistory||[]),...(Array.isArray(x.history)?x.history:[]),{at:Date.now(),price,previous,source:'confirmed-publish',by:req.user.email}]);
      if(c.kind==='MATERIAL'){let m=materials.find(m=>m.id===c.materialId);if(!m){m={id:crypto.randomUUID(),name:c.name,uom:c.uom,category:c.category,qty:0};materials.push(m);c.materialId=m.id;}Object.assign(m,{name:c.name,uom:c.uom,category:c.category,price});finMaterialPrices.byId[m.id]=price;}
      else {let s=finServices.find(s=>s.id===c.serviceId);if(!s){s={id:crypto.randomUUID()};finServices.push(s);c.serviceId=s.id;}Object.assign(s,{name:c.name,uom:c.uom,category:c.category,price,vat});}
      if(c.defaultWorkRate){finSettings.hourlyRate=price;saveFinSettings();}
      for(const from of x.variants||[x.originalName||x.name])rememberRule({type:'catalog-confirmation',from,to:c.name,category:c.category,price,uom:c.uom},req.user.email);
    }
    saveCatalog();saveFinServices();saveFinMaterialPrices();saveMaterials();logFinance('catalog_publish',{by:req.user.email,count:items.length});res.json({published:items.length});
  }catch(e){res.status(400).json({error:'CATALOG_PUBLISH_FAILED',message:e.message});}
});

// Seed only new, unambiguous items from explicit reference catalog sheets; never overwrite an active manual price.
const v5SeedPath=path.join(__dirname,'seeds','catalog-v5.json');
if(!companyScope.current&&process.env.V5_IMPORT_REFERENCE_CATALOG==='true'&&fs.existsSync(v5SeedPath)&&centralCatalog.v5ReferenceSeed!==5){
  const seed=JSON.parse(fs.readFileSync(v5SeedPath,'utf8'));const key=x=>require('./v5-core').norm(x.name)+'|'+require('./v5-core').unit(x.uom)+'|'+x.kind;
  const backupDir=path.join(DATA_DIR,'backups','before-v5-catalog');fs.mkdirSync(backupDir,{recursive:true});
  for(const file of [finCatalog,P.materials,FIN.services,FIN.materialPrices])if(fs.existsSync(file)&&!fs.existsSync(path.join(backupDir,path.basename(file))))fs.copyFileSync(file,path.join(backupDir,path.basename(file)));
  let added=0;for(const row of seed.items){const existing=centralCatalog.items.find(c=>key(c)===key(row));
    if(existing){existing.referencePrice=row.activePrice;existing.referenceSource={digest:row.sourceDigest,sheet:row.sourceSheet,row:row.sourceRow};continue;}
    const item={...row,id:crypto.randomUUID(),vat:22,createdAt:Date.now(),priceHistory:[{price:row.activePrice,source:'v5-explicit-reference-catalog',sourceDigest:row.sourceDigest,sourceSheet:row.sourceSheet,sourceRow:row.sourceRow}],requiresTaxClassification:true};
    if(item.kind==='MATERIAL'){const m={id:crypto.randomUUID(),name:item.name,uom:item.uom,price:item.activePrice,category:item.category||'MATERIAL',qty:0};materials.push(m);item.materialId=m.id;finMaterialPrices.byId[m.id]=m.price;}
    else{const service={id:crypto.randomUUID(),name:item.name,uom:item.uom,price:item.activePrice,vat:22,category:item.category||'STORITVE'};finServices.push(service);item.serviceId=service.id;}
    centralCatalog.items.push(item);added++;
  }centralCatalog.v5ReferenceSeed=5;saveCatalog();saveMaterials();saveFinServices();saveFinMaterialPrices();console.log('V5 referenčni cenik: dodanih postavk',added);
}

function plannedTaskIds(){return fs.existsSync(P.workplans)?fs.readdirSync(P.workplans).filter(f=>/^plan-\d{4}-\d{2}\.json$/.test(f)).flatMap(f=>Object.values(readJSON(path.join(P.workplans,f),{days:{}}).days||{}).flat().filter(a=>a.status!=='Opravljeno').flatMap(a=>[a.taskId,...(a.todoIds||[])].filter(Boolean))):[];}
const v5Knowledge=require('./v5-routes')(app,{
  dataDir:DATA_DIR,readJSON,writeJSON,auth:authRequired,finance:financeAccess,upload,storage:durable,drive:driveArchive,
  catalog:()=>centralCatalog,projects:()=>projects,users:()=>users,settings:()=>finSettings,rules:activeCorrections,
  holidays:()=>holidays,
  plannedTasks:plannedTaskIds,
  jobs:()=>jobs,todos:()=>todos,customers:()=>finCustomers,docs:()=>finDocs,settlements:()=>workSettlements,
  prepareInvoice:(req,res)=>prepareInvoice(req,res,'work'),
  received:()=>finReceived,
  addCustomers:rows=>{finCustomers.push(...rows);saveFinCustomers();},
  addReceived:rows=>{finReceived.push(...rows);saveFinReceived();},
  analyzeIncoming:file=>require('./invoice-analysis').analyze(file,extractInvoiceText),
  materials:()=>materials,materialPrices:()=>finMaterialPrices.byId,transactions:()=>materialTx,
  publishMaterialReview:({rows,restoreId,email,space,file})=>{
    const publication=require('./material-publication');
    const before={materials,catalog:centralCatalog,prices:finMaterialPrices,pending:materialNfcPending,movements:materialTx,rules:aiRules};
    const history={jobs,docs:finDocs,workSettlements,settlementEditors};
    const backupFile=path.join(DATA_DIR,'material_review_undo.json');
    const change=restoreId
      ?publication.restore(restoreId,readJSON(backupFile,null),before,space,history,email)
      :publication.prepare(rows,before,space,history,email,(rules,rule)=>{
        if(finSettings.aiLearning!=='off')corrections.record(rules,rule,email,companyScope.current?.companyId);
      });
    const {data,next,backup}=change;
    const writes=new Map();
    if(backup)writes.set(backupFile,backup);
    if(change.docs)writes.set(FIN.docs,change.docs);
    for(const [target,value] of [[P.materials,data.materials],[finCatalog,data.catalog],[FIN.materialPrices,data.prices],
      [P.materialNfcPending,data.pending],[P.materialTx,data.movements],[finRules,data.rules],[file,next]])writes.set(target,value);
    importTx.commit(DATA_DIR,writes,durable.recordGroup);
    if(change.docs)finDocs=change.docs;
    materials=data.materials;centralCatalog=data.catalog;finMaterialPrices=data.prices;
    materialNfcPending=data.pending;materialTx=data.movements;aiRules=data.rules;
    Object.assign(space,next);refreshFinanceSearch();
    return {undoId:next.materialUndo?.id||null};
  },
  commitImport:(purpose,fn)=>withFinanceWrite(()=>{
    const before={finCustomers,finDocs,finReceived,centralCatalog,materials,finMaterialPrices,finServices,aiRules};
    // No await inside this critical section. Keep old references until the
    // complete batch, archive and finance changes are ready to publish.
    inboundWrites=new Map();
    try{
      if(purpose==='customers')finCustomers=finCustomers.slice();
      else if(purpose==='issued-documents')finDocs=finDocs.slice();
      else if(purpose==='received')finReceived=finReceived.slice();
      else{
        centralCatalog=structuredClone(centralCatalog);materials=structuredClone(materials);
        finMaterialPrices=structuredClone(finMaterialPrices);finServices=structuredClone(finServices);aiRules=aiRules.slice();
      }
      const result=fn();
      if(result?.then)throw new Error('Uvoz mora biti sinhron.');
      importTx.commit(DATA_DIR,inboundWrites,durable.recordGroup);
      result.publish?.();
      return result;
    }catch(e){
      ({finCustomers,finDocs,finReceived,centralCatalog,materials,finMaterialPrices,finServices,aiRules}=before);
      refreshFinanceSearch();throw e;
    }finally{inboundWrites=null;}
  }),
  addHistoricalDocument:doc=>{
    const key=require('./issued-document-import').key;
    if(finDocs.some(x=>x.importHash===doc.importHash||key(x)===key(doc)))
      throw new Error('Dokument se je med pregledom že uvozil. Ponovno preveri podvojitve.');
    saveFinDocs([...finDocs,doc]);
  },
  withFinanceWrite,
  addDoc:async doc=>{await archiveFinancePdf('document',doc);saveFinDocs([...finDocs,doc]);},
  addTasks:(rows,projectId,meetingId,email)=>{let n=0;for(const row of rows){if(todos.some(t=>t.meetingId===meetingId&&t.text===row.text))continue;todos.push({id:crypto.randomUUID(),projectId,text:row.text,due:row.due,done:false,by:email,ts:Date.now(),meetingId,priority:'Srednja'});n++;}saveTodos();return n;},
  applyCatalog:(rows,email)=>{for(const row of rows){
    let item=centralCatalog.items.find(c=>c.id===row.existingId)||centralCatalog.items.find(c=>require('./v5-core').norm(c.name)===require('./v5-core').norm(row.name)&&c.uom===row.uom&&c.kind===row.kind);
    if(!item){item={id:crypto.randomUUID(),priceHistory:[],createdAt:Date.now()};centralCatalog.items.push(item);}
    item.priceHistory||=[];item.priceHistory.push({at:Date.now(),previous:item.activePrice,price:Number(row.proposedPrice),source:'v5-confirmed-reference',by:email,sourceFile:row.sourceFile,sourceSheet:row.sourceSheet,sourceRow:row.sourceRow});
    Object.assign(item,{name:row.name.trim(),description:row.description||'',kind:row.kind,uom:row.uom,category:row.category||row.kind,activePrice:Number(row.proposedPrice),vat:item.vat??22});
    Object.assign(item,require('./item-identity').properties(row));
    rememberRule({type:'catalog-confirmation',from:row.originalName||row.name,to:row.name,price:Number(row.proposedPrice),uom:row.uom,category:row.category||row.kind},email);
    if(item.kind==='MATERIAL'){let m=materials.find(m=>m.id===item.materialId);if(!m){m={id:crypto.randomUUID(),qty:0};materials.push(m);item.materialId=m.id;}Object.assign(m,require('./item-identity').properties(item),{name:item.name,uom:item.uom,price:item.activePrice,category:item.category});finMaterialPrices.byId[m.id]=item.activePrice;}
    else{let service=finServices.find(x=>x.id===item.serviceId);if(!service){service={id:crypto.randomUUID()};finServices.push(service);item.serviceId=service.id;}Object.assign(service,{name:item.name,uom:item.uom,price:item.activePrice,vat:item.vat,category:item.category});}
  }saveCatalog();saveMaterials();saveFinMaterialPrices();saveFinServices();return {published:rows.length};},
  leaves:()=>leaves,
  availability:days=>{const result={};for(const day of days)for(const leave of leaves.filter(l=>l.status==='approved'&&day>=l.from&&day<=(l.to||l.from)))(result[leave.email]||=[]).push(day);return result;},
  bookings:(days,locations)=>days.flatMap(date=>{const plan=readJSON(path.join(P.workplans,'plan-'+date.slice(0,7)+'.json'),{days:{}});return (plan.days?.[date]||[]).flatMap(item=>(item.people||[]).map(email=>({email,date,...require('./team-planner').interval(item),location:require('./planning-tools').locationFor(item,locations,projects)})));}),
  savePlan:(assignments,resources={},maxDistanceKm=40)=>{
    const scheduled=new Set(plannedTaskIds());if(assignments.some(a=>scheduled.has(a.taskId)))throw new Error('Naloga je že vključena v drug plan. Ponovi predlog.');
    for(const a of assignments){if(!Number.isFinite(Number(a.hours))||Number(a.hours)<=0||Number(a.hours)>8)throw new Error('Preveri trajanje plana.');if(!projects.some(p=>p.id===a.projectId&&(!a.objectId||(p.objects||[]).some(o=>o.id===a.objectId))))throw new Error('Projekt ali objekt ne obstaja več.');if(a.taskId&&!todos.some(t=>t.id===a.taskId&&!t.done))throw new Error('Naloga je že opravljena ali izbrisana.');if(a.people.some(email=>!users[email]||!require('./team-planner').eligible(users[email])||leaves.some(l=>l.email===email&&l.status==='approved'&&a.date>=l.from&&a.date<=(l.to||l.from))))throw new Error('Sodelavec ni več na voljo. Ponovi predlog plana.');}
    const currentBatchIds=new Set(assignments.map(a=>a.id));
    const grouped=new Map();for(const a of assignments){const month=a.date.slice(0,7);if(!grouped.has(month))grouped.set(month,readJSON(path.join(P.workplans,'plan-'+month+'.json'),{days:{}}));}
    for(const a of assignments){const plan=grouped.get(a.date.slice(0,7));const existing=plan.days[a.date]||[];
      const range=require('./team-planner').interval(a);if(range.unknownTime)throw new Error('Predlog nima pravilnega časovnega razpona. Ponovi predlog.');
      for(const email of a.people){const shifts=existing.filter(e=>(e.people||[]).includes(email));if(shifts.some(e=>{const r=require('./team-planner').interval(e);return range.start<r.end&&range.end>r.start;}))throw new Error('Ekipa že ima termin na '+a.date+'. Ponovi predlog.');for(const shift of shifts){const r=require('./team-planner').interval(shift),loc=require('./planning-tools').locationFor(shift,resources.locations||{},projects),km=require('./v5-core').distance(loc,a.location),travel=km==null?15:Math.ceil(km/50*60/15)*15;if(km!=null&&km>maxDistanceKm||(range.end<=r.start?r.start-range.end:range.start-r.end)<travel)throw new Error('Obstoječi plan ne dopušča poti med objektoma. Ponovi predlog.');}if(shifts.reduce((sum,e)=>{const r=require('./team-planner').interval(e);return sum+(r.end-r.start)/60;},0)+a.hours>Math.min(8,Number(resources.workers?.[email]?.dayHours)||8))throw new Error('Presežen dnevni obseg dela. Ponovi predlog.');}
      if(!a.people.some(email=>!(users[email]?.roles||[]).some(r=>['student','študent'].includes(r))))throw new Error('Študent ne sme sam na objekt.');
      (plan.days[a.date]||=[]).push({id:a.id,projectId:a.projectId,objectId:a.objectId||'',people:a.people,note:a.text,todoIds:[a.taskId],time:a.timeFrom+'–'+a.timeTo,timeFrom:a.timeFrom,timeTo:a.timeTo,category:'V5 predlog',status:'V teku',hours:a.hours,taskId:a.taskId,v5PlanBatch:true});
    }for(const [month,plan]of grouped)writeJSON(path.join(P.workplans,'plan-'+month+'.json'),plan);
  }
});

app.use((err,req,res,next)=>{if(!err)return next();res.status(err.code==='LIMIT_FILE_SIZE'?413:400).json({error:err.code||'REQUEST_FAILED',message:err.message||'Napaka zahteve.'});});
// ---- statika ----
app.get("/nfc/material/:materialId", (req, res) => res.redirect(302,'/index.html?nfcMaterial='+encodeURIComponent(req.params.materialId)));
app.use("/", express.static(WEB_DIR, { index: "index.html", setHeaders(res,filePath){ if(String(filePath).toLowerCase().endsWith('.html')) res.setHeader('Cache-Control','no-store'); } }));
app.get("/", (req, res) => { res.set('Cache-Control','no-store'); res.sendFile(path.join(WEB_DIR, "index.html")); });

const remindersModule=require('./journal-reminders');
journalReminders=remindersModule.create({
  getUsers:()=>users,getProjects:()=>projects,getJobs:()=>jobs,getLeaves:()=>leaves,
  readPlan:date=>readJSON(path.join(P.workplans,'plan-'+date.slice(0,7)+'.json'),{days:{}}),
  readState:()=>readJSON(path.join(DATA_DIR,'journal-reminders.json'),null),
  saveState:state=>writeJSON(path.join(DATA_DIR,'journal-reminders.json'),state)
});
const reminderScheduler=remindersModule.scheduler({run:now=>journalReminders.runDue(now),exclusive:durable.exclusive,onError:error=>console.error('Preverjanje neoddanih dnevnikov ni uspelo:',error.message)});
durable.finishStartup().then(async()=>{
  await reminderScheduler.start();
  const httpServer=app.listen(PORT,()=>{
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Serving WEB from: ${WEB_DIR}`);
    console.log(`DATA dir: ${DATA_DIR}`);
  });
  let shuttingDown=false;
  const shutdown=signal=>{
    if(shuttingDown)return;
    shuttingDown=true;
    console.error('Zaustavitev ('+signal+'): čakam, da se odprti zapisi potrdijo.');
    const force=setTimeout(()=>process.exit(0),20000);
    const done=()=>{clearTimeout(force);process.exit(0);};
    try{if(httpServer&&typeof httpServer.close==='function')httpServer.close(()=>{});if(httpServer&&typeof httpServer.closeIdleConnections==='function')httpServer.closeIdleConnections();}catch(e){}
    try{if(reminderScheduler&&typeof reminderScheduler.stop==='function')reminderScheduler.stop();}catch(e){}
    durable.close().then(done,done);
  };
  process.on('SIGTERM',()=>shutdown('SIGTERM'));
  process.on('SIGINT',()=>shutdown('SIGINT'));
}).catch(async e=>{console.error('Zagon baze ni uspel:',e.message);await durable.close().catch(()=>{});process.exitCode=1;});
