'use strict';
// Run separately, render a single bounded page at a time and send no documents off-site.
const {execFileSync}=require('node:child_process');
async function scan(){
 const data=new Uint8Array(require('node:fs').readFileSync(process.argv[2]));
 if(data.length>8*1024*1024)throw Error();
 const pdf=await import('pdfjs-dist/legacy/build/pdf.mjs');
 const task=pdf.getDocument({data,isEvalSupported:false,disableFontFace:true,verbosity:0,maxImageSize:16000000});
 try{
  const doc=await task.promise,out=[];
  if(doc.numPages>3)throw Error();
  for(let n=1;n<=doc.numPages;n++){
   const page=await doc.getPage(n),base=page.getViewport({scale:1});
   const viewport=page.getViewport({scale:Math.min(3,2000/Math.max(base.width,base.height))});
   const target=doc.canvasFactory.create(Math.ceil(viewport.width),Math.ceil(viewport.height));
   try{
    await page.render({canvasContext:target.context,viewport}).promise;
    out.push(execFileSync('tesseract',['stdin','stdout','-l','slv+eng','--psm','6'],{
     input:target.canvas.toBuffer('image/png'),timeout:12000,killSignal:'SIGKILL',maxBuffer:100000,encoding:'utf8',stdio:['pipe','pipe','pipe']
    }));
   }finally{doc.canvasFactory.destroy(target);page.cleanup();}
  }
  process.stdout.write(out.join('\n'));
 }finally{await task.destroy();}
}
scan().catch(()=>{process.exitCode=1;});
