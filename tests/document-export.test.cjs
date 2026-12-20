const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {selectDocuments,exportRows}=require('../server/document-export'),web=require('../web/document-export'),{unpack}=require('../server/bounded-zip');
test('export filters exact dates, types and issued status, preserves unknown amounts',()=>{
 const d={no:'R001',date:'2026-01-03',type:'invoice',status:'Izdano',totals:{net:0,vat:0,gross:0}};
 const docs=[d,{...d,status:'Osnutek'},{...d,date:'2026-02-01'},{...d,type:'offer'}];
 const selected=selectDocuments(docs,{from:'2026-01-01',to:'2026-01-31',type:'invoice'});assert.deepEqual(selected,[d]);assert.equal(exportRows(selected)[0].Osnova,0);assert.equal(exportRows([{...d,totals:{}}])[0].Osnova,null);
 assert.throws(()=>selectDocuments(docs,{from:'2026-02-30',to:'2026-03-01'}),/obdobje/);
});
test('client ZIP keeps UTF-8 filenames and validates CRC in server importer',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ht-export-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const blob=web.zip([{name:'R001-Čebelar.pdf',bytes:new TextEncoder().encode('%PDF-1.7')}]);const file=path.join(dir,'docs.zip');fs.writeFileSync(file,Buffer.from(await blob.arrayBuffer()));
 assert.equal((await unpack({path:file},dir,['.pdf']))[0].originalname,'R001-Čebelar.pdf');
 assert.throws(()=>web.zip([{name:'../a.pdf',bytes:new Uint8Array(1)}]),/Neveljavno/);
});
