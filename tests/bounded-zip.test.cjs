const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),zlib=require('node:zlib');
const {unpack}=require('../server/bounded-zip');
function zip(entries){
 let offset=0;const local=[],central=[];
 for(const [name,value] of entries){
  const n=Buffer.from(name),d=Buffer.from(value),crc=zlib.crc32(d),l=Buffer.alloc(30),c=Buffer.alloc(46);
  l.writeUInt32LE(0x04034b50);l.writeUInt16LE(20,4);l.writeUInt32LE(crc,14);l.writeUInt32LE(d.length,18);l.writeUInt32LE(d.length,22);l.writeUInt16LE(n.length,26);
  c.writeUInt32LE(0x02014b50);c.writeUInt16LE(20,6);c.writeUInt32LE(crc,16);c.writeUInt32LE(d.length,20);c.writeUInt32LE(d.length,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(offset,42);
  local.push(l,n,d);central.push(c,n);offset+=l.length+n.length+d.length;
 }
 const cd=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(cd.length,12);end.writeUInt32LE(offset,16);return Buffer.concat([...local,cd,end]);
}
test('bounded ZIP validates multiple PDFs, names, types and checksums',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ht-zip-test-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,'archive.zip');const run=entries=>{fs.writeFileSync(file,zip(entries));return unpack({path:file},dir,['.pdf']);};
 assert.equal((await run([['a.pdf','%PDF-1.7'],['folder/b.pdf','%PDF-1.7']])).length,2);
 for(const name of ['../a.pdf','C:/a.pdf','/a.pdf','a.exe'])await assert.rejects(()=>run([[name,'%PDF-1.7']]),/ZIP:/);
 await assert.rejects(()=>run([['a.pdf','%PDF-1.7'],['A.pdf','%PDF-1.7']]),/podvojeno/);
 await assert.rejects(()=>run([['a.pdf','not PDF']]),/ni PDF/);
 const corrupted=zip([['a.pdf','%PDF-1.7']]);corrupted[37]^=1;fs.writeFileSync(file,corrupted);await assert.rejects(()=>unpack({path:file},dir,['.pdf']),/poškodovana vsebina/);
});
