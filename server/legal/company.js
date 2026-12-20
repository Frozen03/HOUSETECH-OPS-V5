'use strict';
// One deployment owns one data store. No HTTP value can switch the deployment.
const fs=require('node:fs'),path=require('node:path');
const MARKER='ht-company.json';
const ID=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
function configuration(env){
  const companyId=env.HT_COMPANY_ID, taxJurisdiction=env.HT_TAX_JURISDICTION;
  if([companyId,taxJurisdiction,env.HT_DEFAULT_CURRENCY,env.HT_DEFAULT_LANGUAGE].every(v=>v===undefined))return null;
  if(!companyId||!ID.test(companyId)||['constructor','prototype'].includes(companyId)||!taxJurisdiction||!/^[A-Z]{2}$/.test(taxJurisdiction))
    throw new Error('Določi HT_COMPANY_ID in HT_TAX_JURISDICTION.');
  const currency=env.HT_DEFAULT_CURRENCY??'EUR',language=env.HT_DEFAULT_LANGUAGE??'sl';
  if(!/^[A-Z]{3}$/.test(currency)||!/^[a-z]{2}$/.test(language))throw new Error('Neveljavna valuta ali jezik podjetja.');
  return Object.freeze({companyId,taxJurisdiction,currency,language});
}
const current=configuration(process.env);
const identity=c=>({companyId:c.companyId,taxJurisdiction:c.taxJurisdiction});
function checkIdentity(marker,c){
  if(!marker||!c||marker.companyId!==c.companyId||marker.taxJurisdiction!==c.taxJurisdiction)
    throw new Error('Napačna shramba podjetja ali davčna pristojnost.');
}
function checkDirectory(dir,c=current,initialize=true){
  const file=path.join(dir,MARKER);
  if(fs.existsSync(file)){
    if(!fs.lstatSync(file).isFile())throw new Error('Neveljavna oznaka podjetja.');
    checkIdentity(JSON.parse(fs.readFileSync(file,'utf8')),c);
  }else if(c){
    if(!initialize)throw new Error('Manjka oznaka podjetja.');
    fs.mkdirSync(dir,{recursive:true});
    if(fs.readdirSync(dir).length)throw new Error('Obstoječa shramba nima preverjene oznake podjetja.');
    fs.writeFileSync(file,JSON.stringify(identity(c)),{flag:'wx',mode:0o600});
  }
}
async function checkDatabase(client,c=current,initial=false){
  const relation=await client.query("SELECT to_regclass('ht_collections') AS table_name");
  if(!relation.rows[0]?.table_name){
    if(c&&!initial)throw new Error('Manjka shramba podjetja v PostgreSQL.');
    return;
  }
  const state=(await client.query('SELECT name FROM ht_collections ORDER BY name=$1 DESC LIMIT 1',[MARKER])).rows[0];
  if(!state&&initial)return;
  if(state?.name!==MARKER){
    if(c)throw new Error('Baza nima preverjene oznake podjetja.');
    return;
  }
  const rows=(await client.query('SELECT id,payload FROM ht_records WHERE collection=$1',[MARKER])).rows;
  checkIdentity(Object.fromEntries(rows.map(r=>[r.id,r.payload])),c);
}
function applyScope(body,c=current){
  if(!body||typeof body!=='object'||Array.isArray(body))throw new Error('INVALID_SCOPE');
  if(Object.hasOwn(body,'companyProfiles')||Object.hasOwn(body,'companyId')&&body.companyId!==c?.companyId)
    throw new Error('COMPANY_SCOPE_MISMATCH');
  if(!c)return body;
  for(const key of ['taxJurisdiction','jurisdiction']){
    if(Object.hasOwn(body,key)&&body[key]!==c.taxJurisdiction)throw new Error('TAX_SCOPE_MISMATCH');
  }
  if(Object.hasOwn(body,'language')&&!/^[a-z]{2}$/.test(body.language))throw new Error('INVALID_LANGUAGE');
  if(Object.hasOwn(body,'currency')&&(!/^[A-Z]{3}$/.test(body.currency)||c.currency!=='EUR'&&body.currency!==c.currency))
    throw new Error('INVALID_CURRENCY');
  return {...c,...body,companyId:c.companyId,taxJurisdiction:c.taxJurisdiction,jurisdiction:c.taxJurisdiction};
}
function scopeRequest(req,res,next){
  if(req.method!=='POST')return next();
  try{req.body=applyScope(req.body||{});}
  catch(error){return res.status(403).json({error:error.message});}
  return next();
}
module.exports={configuration,current,MARKER,checkDirectory,checkDatabase,applyScope,scopeRequest};
