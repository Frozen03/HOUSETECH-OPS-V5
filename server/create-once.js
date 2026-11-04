// Opt-in retry protection for project and project To-Do creation only.
// Authentication/role middleware always runs before this guard.
const crypto=require('crypto');
function create(){
  const receipts=new Map();
  return function createOnce(req,res,next){
    const key=req.get('Idempotency-Key');
    if(!key)return next();
    if(!/^[a-zA-Z0-9-]{16,100}$/.test(key))return res.status(400).json({error:'Neveljaven ključ dodajanja.'});
    for(const [id,r]of receipts)if(Date.now()-r.at>15*60000)receipts.delete(id);
    const id=JSON.stringify([req.user.email,req.originalUrl,key]);
    const fingerprint=crypto.createHash('sha256').update(JSON.stringify(req.body)).digest('hex');
    const old=receipts.get(id);
    if(old){
      if(old.fingerprint!==fingerprint)return res.status(409).json({error:'Ključ dodajanja je že uporabljen za drugačne podatke.'});
      if(old.done)return res.status(old.status).json(old.body);
      return res.status(409).json({error:'Dodajanje že poteka. Počakaj na zaključek.'});
    }
    if(receipts.size>=2000)return res.status(503).json({error:'Dodajanje je trenutno zasedeno. Poskusi pozneje.'});
    const entry={at:Date.now(),done:false,fingerprint};receipts.set(id,entry);
    let response;const json=res.json.bind(res);
    res.json=function(body){response=JSON.parse(JSON.stringify(body));return json(body);};
    res.once('finish',()=>{
      if(res.statusCode>=200&&res.statusCode<300){entry.done=true;entry.status=res.statusCode;entry.body=response;}
      else receipts.delete(id);
    });
    next();
  };
}
module.exports={create};
