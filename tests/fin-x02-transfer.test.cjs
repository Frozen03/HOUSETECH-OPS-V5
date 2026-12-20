const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {workbook}=require('../server/transfer-workbook'),original=require('../server/import-original');
const c={customers:()=>[{name:'Žična oprema',address:'Ulica',phone:'00386'}],materials:()=>[{name:'Montažni nosilec',uom:'kos',price:12.45,sku:'00123',qty:33}],catalog:()=>({items:[{name:'Pot na teren',kind:'PREVOZ',uom:'km',activePrice:0.65},{name:'Skrito',active:false}]})};
test('FIN-X02 workbooks keep identifiers, type and price, exclude inactive items and inventory edits',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'fin-x02-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 assert.throws(()=>workbook('unknown',c));
 for(const kind of ['materials','customers','catalog']){
  const file={path:path.join(dir,kind+'.xlsx'),originalname:kind+'.xlsx'};
  fs.writeFileSync(file.path,workbook(kind,c));
  if(kind==='customers'){
    const {rows}=await require('../server/customer-import').extract(file);
    assert.equal(rows[0].phone,'00386');assert.equal(rows[0].name,'Žična oprema');
  }else{
    const rows=await require('../server/v5-documents').extract(file);
    assert.equal(rows.length,1);const row=rows[0];assert.equal(row.qty,null);
    if(kind==='materials'){assert.equal(row.sku,'00123');assert.equal(row.price,12.45);assert.equal(row.kind,'MATERIAL');}
    else{assert.equal(row.kind,'PREVOZ');assert.equal(row.price,0.65);}
  }
 }
});
test('FIN-X02 a staged spreadsheet survives storage restore and replacement is detected',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'fin-x02-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 fs.mkdirSync(path.join(dir,'inbound-originals'));
 for(const ext of ['csv','xls','xlsx']){
  const file=path.join(dir,'inbound-originals',require('node:crypto').randomUUID()+'.'+ext),bytes=Buffer.from('Naziv;Enota');
  fs.writeFileSync(file,bytes);
  const stored=new original.Pending(dir,file,require('node:crypto').createHash('sha256').update(bytes).digest('hex')),payload=stored.payload();
  fs.unlinkSync(file);assert.ok(original.restore(dir,stored.name,payload));assert.deepEqual(fs.readFileSync(file),bytes);
  fs.writeFileSync(file,'changed');assert.throws(()=>original.restore(dir,stored.name,payload));
 }
});
