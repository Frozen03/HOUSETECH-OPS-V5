'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const files=require('../server/import-files');
async function fixture(t){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ht-test-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 return async(name,data)=>{
  const file={originalname:name,path:path.join(dir,name)};
  await fs.writeFile(file.path,data);return file;
 };
}
const xml='<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"><ID>AB-1</ID></Invoice>';
test('F6-02 validates XML kind, PDF completeness and internal workbook contents',async t=>{
 const make=await fixture(t),X=require('@e965/xlsx'),book=X.utils.book_new();
 X.utils.book_append_sheet(book,X.utils.aoa_to_sheet([['Naziv','Enota','Cena'],['Test','kos',0]]),'Cenik');
 const sheet=await make('sheet.xlsx',X.write(book,{type:'buffer',bookType:'xlsx'}));
 assert.ok(await files.inspect(sheet,'catalog'));
 assert.equal((await require('../server/v5-documents').extract(sheet))[0].price,0);
 assert.ok(await files.inspect(await make('test.xml',xml),'received'));
 for(const text of ['<other/>','<!DOCTYPE x>'+xml,'<Invoice/>'])await assert.rejects(files.inspect(await make('other.xml',text),'received'));
 await assert.rejects(files.inspect(sheet,'received'));
 await assert.rejects(files.inspect(await make('incomplete.pdf','%PDF-1.6'),'received'));
 assert.throws(()=>files.checkRange({'!ref':'A1:XFD1048576'}));
 const zip=new (require('adm-zip'))();zip.addFile('xl/workbook.xml',Buffer.alloc(500000));
 await assert.rejects(files.inspect(await make('large.xlsx',zip.toBuffer()),'customers'),/velikost/);
});
