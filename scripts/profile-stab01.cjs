'use strict';
// Synthetic workload only. Use node --expose-gc scripts/profile-stab01.cjs.
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const Zip=require('adm-zip');
const {snapshot}=require('../server/memory-profile');
const {create}=require('../server/customer-register');
const {unpack}=require('../server/bounded-zip');

async function measure(label,run){
  global.gc?.();
  const start=snapshot();
  let rss=start.rss,heap=start.heapUsed;
  const sample=()=>{
    const now=snapshot();
    rss=Math.max(rss,now.rss);
    heap=Math.max(heap,now.heapUsed);
  };
  const timer=setInterval(sample,10);
  try{await run();sample();}finally{clearInterval(timer);}
  const mib=n=>+(n/1048576).toFixed(1);
  console.log(JSON.stringify({label,unit:'MiB',rssStart:mib(start.rss),rssSampleMax:mib(rss),
    heapStart:mib(start.heapUsed),heapSampleMax:mib(heap)}));
}

function fixtures(){
  const registry=new Zip(),batch=new Zip();
  const line=('  * '+'10000001'.padEnd(38)+'Synthetic company').padEnd(257)+'\n';
  registry.addFile('sample.txt',Buffer.from(line.repeat(99999)+line.replace('10000001','10000002')));
  for(let i=0;i<4;i++)batch.addFile(i+'.csv',randomBytes(2*1024*1024));
  return [registry.toBuffer(),batch.toBuffer()];
}
async function run(){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ht-stab-profile-'));
  try{
    const [registry,batch]=fixtures();
    const file=path.join(dir,'sample.zip');
    await fs.writeFile(file,batch);
    const register=create(dir,{fetch:async url=>{
      assert.match(url,/_PO\.zip$/);
      return {ok:true,body:(async function*(){
        for(let i=0;i<registry.length;i+=65536)yield registry.subarray(i,i+65536);
      })()};
    }});
    await measure('FURS 100000',async()=>{
      const result=await register.lookup('10000002');
      assert.deepEqual(result.candidates.map(item=>item.taxId),['10000002']);
      assert.deepEqual(await fs.readdir(dir),['sample.zip']);
    });
    await measure('ZIP 4 x 2 MiB',async()=>{
      const files=await unpack({path:file},dir);
      assert.equal(files.length,4);
      for(const entry of files)assert.equal((await fs.stat(entry.path)).size,2*1024*1024);
    });
  }finally{await fs.rm(dir,{recursive:true,force:true});}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
