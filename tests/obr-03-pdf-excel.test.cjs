const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),vm=require('vm'),os=require('os'),net=require('net'),{spawn}=require('child_process'),jwt=require('jsonwebtoken');
const {compile}=require('../server/settlement-editor');
const pdf=require('../server/settlement-pdf');
const excel=require('../server/settlement-excel');
const ExcelJS=require('exceljs');
const {PDFParse}=require('pdf-parse');
const {PDFDocument}=require('pdf-lib');
const root=path.resolve(__dirname,'..');
const company={name:'Testno podjetje d.o.o.',address:'Testna 1',post:'1000 Ljubljana',vat:'SI12345678',email:'finance@example.invalid'};

function round(value){return Math.round((Number(value)+Number.EPSILON)*100)/100;}
function money(value){return new Intl.NumberFormat('sl-SI',{minimumFractionDigits:2,maximumFractionDigits:2}).format(round(value))+' EUR';}
function manyHours(){
  return Array.from({length:42},(_,index)=>({person:index%2?'Delavec B':'Delavec A',hours:2,purchaseUnit:10,saleUnit:25,description:'Montaža test '+index+' na objektu',date:'2026-05-04',project:'Projekt Test 1',site:'Objekt Test 1'}));
}
function record(){
  const doc=compile({mode:'people',periodFrom:'2026-05-01',periodTo:'2026-05-31',title:'Obračun ljudi',people:[{name:'Delavec A'},{name:'Delavec B'}],projects:[{name:'Projekt Test 1'}],sites:[{name:'Objekt Test 1'}],hours:manyHours(),materials:[{description:'Kabel test',qty:3,uom:'m',purchaseUnit:2,saleUnit:6}],additions:[{kind:'dodatek',person:'Delavec A',description:'Malica',amount:5},{kind:'odbitek',person:'Delavec B',description:'Avans',amount:1}],fixedPayments:[{person:'Delavec A',description:'Fiksno mesečno plačilo',amount:100}],notes:'OPOMBA-OBR-03 Ostane pri tabeli.'});
  return {...doc,number:'OBR-2026-9901',company};
}

test('OBR-03 PDF repeats the work header, matches the editor and keeps the note with content',async()=>{
  const doc=record();
  const stats=pdf.figures(doc);
  const people=pdf.peopleRows(doc);
  assert.equal(round(people.reduce((sum,row)=>sum+row.total,0)),stats.grand);
  assert.equal(round(people.reduce((sum,row)=>sum+row.hours,0)),stats.hours);
  assert.equal(stats.purchase,846);
  assert.equal(stats.sale,2118);
  assert.equal(stats.margin,1272);
  assert.equal(stats.grand,2222);
  const out=pdf.create(doc,company);
  const bytes=Buffer.from(out.output('arraybuffer'));
  assert.equal(bytes.subarray(0,4).toString(),'%PDF');
  const loaded=await PDFDocument.load(bytes);
  const size=loaded.getPage(0).getSize();
  assert.ok(size.width>size.height);
  assert.ok(Math.abs(size.width-841.89)<1);
  assert.ok(Math.abs(size.height-595.28)<1);
  const parser=new PDFParse({data:bytes});
  try{
    const text=await parser.getText();
    assert.ok(text.total>=3);
    assert.ok(text.pages.filter(page=>page.text.includes('Opis dela')).length>=2);
    for(const page of text.pages){
      assert.match(page.text,/Stran \d+ \/ \d+/);
      assert.match(page.text,/Testno podjetje d\.o\.o\./);
      assert.match(page.text,/OBR-2026-9901/);
    }
    assert.match(text.text,/Ure/);
    assert.match(text.text,/Nabavni znesek/);
    assert.match(text.text,/Prodajni znesek/);
    assert.match(text.text,/Skupaj/);
    assert.match(text.text,/Povzetek po osebah/);
    assert.match(text.text,/Popis opravljenega dela/);
    assert.match(text.text,/Material/);
    assert.match(text.text,/Fiksna plačila, dodatki in odbitki/);
    assert.match(text.text,/Delavec A/);
    assert.match(text.text,/Delavec B/);
    assert.ok(text.text.includes(money(stats.purchase)));
    assert.ok(text.text.includes(money(stats.sale)));
    assert.ok(text.text.includes(money(stats.margin)));
    assert.ok(text.text.includes(money(stats.grand)));
    const notePages=text.pages.filter(page=>page.text.includes('OPOMBA-OBR-03'));
    assert.ok(notePages.length>=1);
    for(const page of notePages) assert.match(page.text,/Opis dela|Material|Fiksna plačila|Nabavni znesek|Povzetek po osebah/);
    assert.equal(pdf.filename('OBR-2026-9901";\r\nX','pdf'),'OBR-2026-9901X.pdf');
    const header=pdf.contentDisposition('inline',pdf.filename('evil\r\nname','pdf'));
    assert.equal(header.includes('\r')||header.includes('\n'),false);
    assert.equal(header,'inline; filename="evilname.pdf"');
  }finally{await parser.destroy();}
});

test('OBR-03 Excel matches the PDF totals and neutralizes formula text',async()=>{
  const doc={...compile({mode:'custom',periodFrom:'2026-05-01',periodTo:'2026-05-31',hours:[{person:'Delavec A',hours:4,purchaseUnit:10,saleUnit:25,description:'=CMD()',date:'2026-05-04'}],materials:[{description:'+Kabel',qty:3,uom:'m',purchaseUnit:2,saleUnit:6}],additions:[{kind:'odbitek',person:'Delavec A',description:'@avans',amount:1}],fixedPayments:[{person:'Delavec A',description:'Fiksno',amount:100}],notes:'\tOPOMBA-OBR-03'}),number:'OBR-2026-9901'};
  const stats=pdf.figures(doc);
  const wb=excel.workbook(doc,company);
  const read=new ExcelJS.Workbook();
  await read.xlsx.load(await wb.xlsx.writeBuffer());
  const summary=read.getWorksheet('Povzetek');
  const values=new Map();
  summary.eachRow(row=>{if(typeof row.getCell(2).value==='number') values.set(row.getCell(1).value,row.getCell(2).value);});
  assert.equal(values.get('Ure'),stats.hours);
  assert.equal(values.get('Nabavni znesek'),stats.purchase);
  assert.equal(values.get('Prodajni znesek'),stats.sale);
  assert.equal(values.get('Marža'),stats.margin);
  assert.equal(values.get('Skupaj'),stats.grand);
  assert.equal(read.getWorksheet('Popis dela').getRow(4).getCell(4).value,"'=CMD()");
  assert.equal(read.getWorksheet('Popis dela').getRow(4).getCell(9).value.result,100);
  assert.equal(read.getWorksheet('Material').getRow(4).getCell(1).value,"'+Kabel");
  assert.equal(read.getWorksheet('Material').getRow(4).getCell(7).value.result,18);
  assert.equal(read.getWorksheet('Fiksna').getRow(4).getCell(3).value,"'@avans");
  const people=read.getWorksheet('Po osebah');
  let last=0; people.eachRow(row=>{if(row.getCell(1).value==='Skupaj') last=row.getCell(5).value;});
  assert.equal(last,stats.grand);
  assert.equal(String(summary.getRow(11).getCell(2).value).startsWith("'"),true);
});

test('OBR-03 export routes, auth and the lock check inside the finance write',async()=>{
  const source=fs.readFileSync(path.join(root,'server/server.js'),'utf8');
  const put=source.slice(source.indexOf("app.put('/finance/settlement-editor/:id'"), source.indexOf("app.post('/finance/settlement-editor/:id/issue'"));
  const issue=source.slice(source.indexOf("app.post('/finance/settlement-editor/:id/issue'"), source.indexOf('// Finance bridge: dnevniki'));
  assert.ok(put.indexOf('withFinanceWrite')!==-1 && put.indexOf('withFinanceWrite')<put.indexOf('isLocked'));
  assert.ok(put.indexOf('withFinanceWrite')<put.indexOf('settlementEditors.find'));
  assert.ok(issue.indexOf('withFinanceWrite')<issue.indexOf('isLocked'));
  assert.match(source,/app\.put\("\/finance\/docs"/);
  const html=fs.readFileSync(path.join(root,'web/Finance.html'),'utf8');
  const ui=fs.readFileSync(path.join(root,'web/obracun-editor.js'),'utf8');
  assert.match(html,/id="obracunEditorPreview"/);
  assert.match(html,/id="obracunEditorPdf"/);
  assert.match(html,/id="obracunEditorExcel"/);
  assert.match(html,/id="authGate"/);
  assert.match(html,/id="twofaGate"/);
  assert.equal(ui.includes('innerHTML'),false);
  assert.match(ui,/textContent/);
  const data=fs.mkdtempSync(path.join(os.tmpdir(),'obr03-'));
  const secret='synthetic-obr03-secret-1234567890';
  const port=await new Promise((resolve,reject)=>{const server=net.createServer();server.once('error',reject);server.listen(0,'127.0.0.1',()=>{const assigned=server.address().port;server.close(()=>resolve(assigned));});});
  fs.writeFileSync(path.join(data,'users.json'),JSON.stringify({'owner@example.invalid':{roles:['Owner']},'admin@example.invalid':{roles:['Admin']}}));
  fs.writeFileSync(path.join(data,'projects.json'),'[]');
  fs.writeFileSync(path.join(data,'jobs.json'),'[]');
  fs.writeFileSync(path.join(data,'finance_settings.json'),JSON.stringify({companyName:'Testno podjetje d.o.o.',address:'Testna 1',post:'1000 Ljubljana'}));
  const child=spawn(process.execPath,['server/start.cjs'],{cwd:root,env:{...process.env,PORT:String(port),DATA_DIR:data,DATA_BACKEND:'local-json',NODE_ENV:'test',RENDER:'false',JWT_SECRET:secret,FINANCE_REQUIRE_2FA:'false',HT_SANDBOX:'',V5_IMPORT_REFERENCE_CATALOG:'false',ONEDRIVE_CLIENT_ID:'',ONEDRIVE_CLIENT_SECRET:'',ONEDRIVE_REFRESH_TOKEN:'',ONEDRIVE_DRIVE_ID:'',DATABASE_URL:''},stdio:['ignore','pipe','pipe']});
  let logs='';
  child.stdout.on('data',chunk=>{logs+=chunk;});
  child.stderr.on('data',chunk=>{logs+=chunk;});
  try{
    await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Server startup timed out\n'+logs)),25000);child.stdout.on('data',chunk=>{if(String(chunk).includes('Server running')){clearTimeout(timer);resolve();}});child.once('exit',code=>{clearTimeout(timer);reject(new Error('Server exited '+code+'\n'+logs));});});
    const token=email=>jwt.sign({sub:email,scope:'access',ver:0},secret,{expiresIn:'5m',algorithm:'HS256'});
    async function call(email,url,body,method){
      const headers={};
      if(body!==undefined) headers['Content-Type']='application/json';
      if(email) headers.Authorization='Bearer '+token(email);
      const response=await fetch('http://127.0.0.1:'+port+url,{method:method||'GET',headers,body:body===undefined?undefined:JSON.stringify(body)});
      const buffer=Buffer.from(await response.arrayBuffer());
      let payload=buffer; try{payload=JSON.parse(buffer.toString());}catch{}
      return {status:response.status,data:payload,headers:response.headers,buffer};
    }
    const body={mode:'people',periodFrom:'2026-05-01',periodTo:'2026-05-31',hours:[{person:'Delavec A',hours:4,purchaseUnit:10,saleUnit:25,description:'Montaža test'}],materials:[{description:'Kabel test',qty:3,uom:'m',purchaseUnit:2,saleUnit:6}],additions:[{kind:'dodatek',person:'Delavec A',description:'Malica',amount:5}],fixedPayments:[{person:'Delavec A',description:'Fiksno',amount:100}],notes:'OPOMBA-OBR-03'};
    assert.equal((await call('','/finance/settlement-editor/missing/pdf')).status,401);
    assert.equal((await call('admin@example.invalid','/finance/settlement-editor/missing/excel')).status,403);
    const created=await call('owner@example.invalid','/finance/settlement-editor',body,'POST');
    assert.equal(created.status,201,JSON.stringify(created.data));
    assert.equal((await call('owner@example.invalid','/finance/settlement-editor/missing/pdf')).status,404);
    assert.equal((await call('owner@example.invalid','/finance/settlement-editor/missing/excel')).status,404);
    const preview=await call('owner@example.invalid','/finance/settlement-editor/'+created.data.id+'/preview');
    assert.equal(preview.status,200);
    assert.match(preview.headers.get('content-type'),/application\/pdf/);
    assert.match(preview.headers.get('content-disposition'),/^inline; filename="[A-Za-z0-9._-]+\.pdf"$/);
    assert.equal(preview.buffer.subarray(0,4).toString(),'%PDF');
    const sheet=await call('owner@example.invalid','/finance/settlement-editor/'+created.data.id+'/excel');
    assert.equal(sheet.status,200);
    assert.match(sheet.headers.get('content-disposition'),/^attachment; filename="[A-Za-z0-9._-]+\.xlsx"$/);
    assert.equal(sheet.headers.get('content-disposition').includes('\n'),false);
    const book=new ExcelJS.Workbook(); await book.xlsx.load(sheet.buffer);
    assert.equal([...book.getWorksheet('Povzetek').getColumn(2).values].includes(217)||[...book.getWorksheet('Povzetek').getColumn(2).values].includes(pdf.figures(created.data).grand),true);
    const [saved,issued]=await Promise.all([
      call('owner@example.invalid','/finance/settlement-editor/'+created.data.id,{...created.data,notes:'Hkratno shranjevanje'},'PUT'),
      call('owner@example.invalid','/finance/settlement-editor/'+created.data.id+'/issue',{},'POST')
    ]);
    assert.ok([saved.status,issued.status].includes(200));
    const final=await call('owner@example.invalid','/finance/settlement-editor/'+created.data.id);
    assert.equal(final.data.status,'Izdano');
    assert.equal(final.data.immutable,true);
  }finally{
    child.kill();
    await new Promise(resolve=>child.exitCode!==null?resolve():child.once('exit',resolve));
    fs.rmSync(data,{recursive:true,force:true});
  }
});

test('OBR-03 preview controls report through textContent',()=>{
  const elements=new Map();
  function make(id){
    if(id&&elements.has(id)) return elements.get(id);
    const el={id:id||'',textContent:'',hidden:false,src:'',dataset:{},children:[],addEventListener(type,fn){(el._l[type]||(el._l[type]=[])).push(fn);},click(){(el._l.click||[]).forEach(fn=>fn());}};
    el._l={};
    if(id) elements.set(id,el);
    return el;
  }
  const document={createElement:()=>make(''),getElementById:id=>make(id)};
  const context=vm.createContext({window:{},document,URL:{createObjectURL:()=>'blob:test',revokeObjectURL(){}},fetch:async()=>{throw new Error('ni klica');},console});
  context.window=context;
  vm.runInContext(fs.readFileSync(path.join(root,'web/obracun-editor.js'),'utf8'),context,{filename:'web/obracun-editor.js'});
  context.HTObracunEditor.bind({document:()=>({obracun:null}),headers:()=>({}),toast(){}});
  document.getElementById('obracunEditorPdf').click();
  assert.equal(document.getElementById('obracunEditorError').textContent,'Najprej shrani obračun.');
});
