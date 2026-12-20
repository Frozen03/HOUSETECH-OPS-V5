'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const QRCode = require('qrcode');
const {PDFParse} = require('pdf-parse');
const {buildUpnQr, qrSegments, QR_OPTIONS, si00Reference, encodeIso88592, qrMatrix} = require('../server/upn-qr');
const {documentPdf, downloadName, contentDisposition} = require('../server/finance-pdf');
const legalUi = require('../web/finance-legal-ui');

const IBAN = 'SI59191000000000000';
const root = path.resolve(__dirname, '..');

function settings(extra){
  return Object.assign({companyName:'Hiša', address:'Ulica 1', post:'1000 Kraj', companyVat:'SI31875327', iban:IBAN, purposeCode:'OTHR'}, extra||{});
}
function customer(extra){
  return Object.assign({name:'Novak', address:'Cesta 2', post:'2000 Maribor'}, extra||{});
}
async function textOf(doc){
  const parser = new PDFParse({data:Buffer.from(doc.output('arraybuffer'))});
  const result = await parser.getText();
  if(parser.destroy) await parser.destroy();
  return result.text || '';
}
function pdfBytes(doc){return Buffer.from(doc.output('arraybuffer'));}
function pngModules(dataUrl){
  const buf = Buffer.from(String(dataUrl).split(',')[1], 'base64');
  let p = 8, idats = [], width = 0;
  while(p < buf.length){
    const len = buf.readUInt32BE(p);
    const type = buf.slice(p + 4, p + 8).toString();
    const data = buf.subarray(p + 8, p + 8 + len);
    if(type === 'IHDR') width = data.readUInt32BE(0);
    if(type === 'IDAT') idats.push(data);
    if(type === 'IEND') break;
    p += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const colors = 4, stride = 1 + width * colors;
  const rgb = Buffer.alloc(width * width * colors);
  let prev = Buffer.alloc(width * colors);
  for(let y = 0; y < width; y++){
    const row = raw.subarray(y * stride, (y + 1) * stride);
    const filter = row[0];
    const cur = Buffer.alloc(width * colors);
    for(let i = 0; i < width * colors; i++){
      const left = i >= colors ? cur[i - colors] : 0;
      const up = prev[i];
      const ul = i >= colors ? prev[i - colors] : 0;
      const value = row[i + 1];
      let predictor = 0;
      if(filter === 1) predictor = left;
      else if(filter === 2) predictor = up;
      else if(filter === 3) predictor = Math.floor((left + up) / 2);
      else if(filter === 4){
        const score = left + up - ul;
        const pa = Math.abs(score - left), pb = Math.abs(score - up), pc = Math.abs(score - ul);
        predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : ul;
      }
      cur[i] = (value + predictor) & 255;
    }
    cur.copy(rgb, y * width * colors);
    prev = cur;
  }
  return {width, rgb, colors};
}
function imageMatchesPayload(dataUrl, payload){
  const image = pngModules(dataUrl);
  const matrix = qrMatrix(payload);
  const scale = 4, margin = 4;
  for(let row = 0; row < matrix.length; row++){
    for(let col = 0; col < matrix.length; col++){
      const x = (margin + col) * scale + 2;
      const y = (margin + row) * scale + 2;
      const dark = image.rgb[(y * image.width + x) * image.colors] < 128;
      if(dark !== matrix[row][col]) return false;
    }
  }
  return true;
}
function assertUpn(payload, amountCents, referenceCompact){
  const lines = payload.split('\n');
  assert.equal(lines.length, 21);
  assert.equal(lines[0], 'UPNQR');
  assert.equal(lines[8], amountCents);
  assert.equal(lines[8].length, 11);
  assert.equal(lines[14], IBAN);
  assert.equal(lines[15], referenceCompact);
  const counted = lines.slice(0, 19).join('\n') + '\n';
  assert.equal(lines[19], String(encodeIso88592(counted).length).padStart(3, '0'));
  assert.equal(lines[20], '');
}

test('FIN-F1 invoice and advance PDFs embed a decodable UPN QR with TRR and SI00', async () => {
  const invoice = await documentPdf({
    type:'invoice', status:'Izdano', no:'001/2026', date:'2026-05-09', dueDate:'2026-06-09',
    customer:customer(), totals:{net:100, vat:22, gross:122, vatBreakdown:[{rate:22, net:100, vat:22}]},
    settingsSnapshot:settings(), items:[{name:'Kabel', qty:1, price:100, discount:0, vat:22, uom:'kos'}]
  });
  const expected = await buildUpnQr({
    amount:122, payerName:'Novak', payerAddress:'Cesta 2', payerCity:'2000 Maribor',
    payeeIban:IBAN, payeeName:'Hiša', payeeAddress:'Ulica 1', payeeCity:'1000 Kraj',
    reference:'SI00 1-2026', purposeCode:'OTHR', purpose:'Plačilo računa 001/2026', dueDate:'2026-06-09'
  });
  assertUpn(expected.payload, '00000012200', 'SI001-2026');
  assert.equal(imageMatchesPayload(expected.pngDataUrl, expected.payload), true);
  assert.equal(pdfBytes(invoice).includes(Buffer.from('/Width 340')), true);
  const text = await textOf(invoice);
  assert.match(text, /Nakazilo na TRR: SI59191000000000000/);
  assert.match(text, /Sklic: SI00 1-2026/);
  assert.equal(si00Reference({type:'invoice', status:'Izdano', no:'001/2026'}), 'SI00 1-2026');

  const advance = await documentPdf({
    type:'advance', status:'Izdano', no:'A001/2026', date:'2026-05-09', dueDate:'2026-06-09',
    customer:customer(), totals:{net:50, vat:11, gross:61, vatBreakdown:[{rate:22, net:50, vat:11}]},
    settingsSnapshot:settings(), items:[{name:'Avans', qty:1, price:50, discount:0, vat:22, uom:'kos'}]
  });
  const advancePayload = await buildUpnQr({
    amount:61, payerName:'Novak', payerAddress:'Cesta 2', payerCity:'2000 Maribor',
    payeeIban:IBAN, payeeName:'Hiša', payeeAddress:'Ulica 1', payeeCity:'1000 Kraj',
    reference:'SI00 1-2026-2', purposeCode:'OTHR', purpose:'Plačilo avansa A001/2026', dueDate:'2026-06-09'
  });
  assertUpn(advancePayload.payload, '00000006100', 'SI001-2026-2');
  assert.equal(imageMatchesPayload(advancePayload.pngDataUrl, advancePayload.payload), true);
  assert.equal(pdfBytes(advance).includes(Buffer.from('/Width 340')), true);
  assert.match(await textOf(advance), /Sklic: SI00 1-2026-2/);
});

test('FIN-F1 offer alternatives stay unclipped, use thin grey lines, and omit the base heading', async () => {
  const items = [];
  for(let i = 0; i < 28; i++){
    items.push({
      name:'Postavka '+i+' dolg opis montaže vtičnic in kablov KONEC'+i,
      description:'Opis '.repeat(18)+'KONEC'+i,
      qty:i+1, price:12.5, discount:0, vat:22, uom:'kos',
      alternatives:i%4===0?[{name:'Alternativa '+i, description:'zamenjava', price:15, qty:1}]:undefined
    });
  }
  const doc = await documentPdf({
    type:'offer', status:'Izdano', no:'O001/2026', date:'2026-05-09', dueDate:'2026-06-09',
    customer:customer({name:'Novak'}),
    totals:{net:100, vat:22, gross:122, vatBreakdown:[{rate:22, net:100, vat:22}]},
    settingsSnapshot:settings(), items
  });
  assert.ok(doc.getNumberOfPages() > 1);
  const text = await textOf(doc);
  assert.equal(text.includes('1. Osnovna konfiguracija'), false);
  assert.match(text, /2\. Možnosti zamenjave opreme/);
  assert.match(text, /Kol\./);
  assert.match(text, /Cena\/enoto neto/);
  assert.match(text, /Doplačilo neto/);
  assert.match(text, /3\. Končni zneski glede na izbiro/);
  assert.match(text, /Alternativa 0/);
  assert.match(text, /KONEC0/);
  assert.equal(pdfBytes(doc).includes(Buffer.from('/Width 340')), false);
  const pdf = fs.readFileSync(path.join(root, 'server/finance-pdf.js'), 'utf8');
  assert.match(pdf, /setLineWidth\(0\.10\)/);
  assert.match(pdf, /\[217,217,217\]/);
  assert.match(pdf, /tableWidth:179\.9/);
});

test('FIN-F1 rejects a broken QR and sanitizes a hostile download name', async () => {
  const base = {
    type:'invoice', status:'Izdano', no:'001/2026', date:'2026-05-09', dueDate:'2026-06-09',
    customer:customer(), settingsSnapshot:settings(), items:[{name:'Kabel', qty:1, price:100, discount:0, vat:22, uom:'kos'}]
  };
  const badIban = await documentPdf({...base, totals:{net:100, vat:22, gross:122}, settingsSnapshot:settings({iban:'SI56000000000000000'})});
  assert.equal(pdfBytes(badIban).includes(Buffer.from('/Width 340')), false);
  const badRef = await documentPdf({...base, paymentReference:'SI00 ABC', totals:{net:100, vat:22, gross:122}});
  assert.equal(pdfBytes(badRef).includes(Buffer.from('/Width 340')), false);
  assert.equal((await textOf(badRef)).includes('SI00 ABC'), false);
  const credit = await documentPdf({...base, type:'credit', no:'D001/2026', totals:{net:10, vat:2.2, gross:12.2}});
  assert.equal(pdfBytes(credit).includes(Buffer.from('/Width 340')), false);
  const zero = await documentPdf({...base, totals:{net:0, vat:0, gross:0, vatBreakdown:[{rate:22, net:0, vat:0}]}});
  assert.equal(pdfBytes(zero).includes(Buffer.from('/Width 340')), false);
  const negative = await documentPdf({...base, totals:{net:-5, vat:-1.1, gross:-6.1}});
  assert.equal(pdfBytes(negative).includes(Buffer.from('/Width 340')), false);

  const hostile = '..\\r\nX-Injected: 1/"..\\quote';
  const name = downloadName({no:'001/2026', customer:{name:'..\r\nX-Injected: 1'}});
  assert.equal(name.includes('\r'), false);
  assert.equal(name.includes('\n'), false);
  assert.equal(name.includes('..'), false);
  assert.equal(name.includes('/'), false);
  assert.match(name, /^001-2026-.+\.pdf$/);
  const header = contentDisposition(downloadName({no:'O001/2026', customer:{name:hostile}}));
  assert.equal(header.includes('\r'), false);
  assert.equal(header.includes('\n'), false);
  assert.equal(header.includes('"X-Injected'), false);
  assert.equal(header.includes('..'), false);
  assert.match(header, /^inline; filename="[^"\r\n]+"; filename\*=UTF-8''[^"\r\n]+$/);
  assert.equal(legalUi.displayReference({type:'invoice', status:'Izdano', no:'001/2026'}), 'SI00 1-2026');
  assert.equal(legalUi.displayReference({type:'invoice', status:'Izdano', no:'001/2026', paymentReference:'SI00 ABC'}), '');
});

test('LEG-06 preview, issued totals and PDF agree on half cents, credit sign and reverse tax', async()=>{
  const calc=require('../web/finance-calc');
  const base={type:'invoice',status:'Izdano',no:'001/2026',date:'2026-11-01',customer:customer(),settingsSnapshot:settings()};
  const items=[{desc:'Delo',qty:1,price:1.005,vat:22}];
  const totals=calc.issuedDocumentTotals(items);
  assert.deepEqual(calc.documentTotals(items),totals);
  assert.equal(totals.gross,1.23);
  const invoice=await textOf(await documentPdf({...base,items,totals}));
  assert.match(invoice,/1,23 €\s+SKUPAJ ZA PLAČILO/);
  const credit=await textOf(await documentPdf({...base,type:'credit',no:'D001/2026',originalDocNumber:'001/2026',items,totals}));
  assert.match(credit,/-1,23 €\s+SKUPAJ ZA PLAČILO/);
  assert.match(credit,/Izvirni račun\s+001\/2026/);
  assert.doesNotMatch(credit,/Nakazilo na TRR/);
  const reversed=[{desc:'Montaža',qty:1,price:100,vat:0,tax:{mode:'reverse',underlyingRate:22}}];
  const reverse=await textOf(await documentPdf({...base,items:reversed,totals:calc.issuedDocumentTotals(reversed)}));
  assert.match(reverse,/22,00 €\s+Informativni DDV\s+22/);
  assert.match(reverse,/100,00 €\s+SKUPAJ ZA PLAČILO/);
});

test('FIN-F1 P series separates the full total and deposit on long PDFs, preserves a custom reference',async()=>{
 const pdf=require('../server/finance-pdf');
 const d={type:'proforma',no:'P002/2026',date:'2026-03-01',status:'Izdano',dueDate:'2026-03-15',settingsSnapshot:settings(),customer:customer(),advancePercent:'30',
   items:Array.from({length:50},(_,i)=>({name:'Meritev '+i,description:'Napeljava '.repeat(5)+'Konec'+i+'X',qty:1,uom:'kos',price:2,vat:22,discount:0}))};
 d.totals=require('../web/finance-calc').issuedDocumentTotals(d.items);
 pdf.prepareProforma(d);
 assert.equal(pdf.paymentReference(d),'SI00 2-2026-1');
 assert.deepEqual(d.proformaPayment,{amount:36.6,percent:30});
 const doc=await pdf.documentPdf(d),text=await textOf(doc);
 for(let i=0;i<50;i++)assert.equal(text.split('Konec'+i+'X').length,2);
 assert.ok(doc.getNumberOfPages()>1);
 assert.match(text,/UPN QR/);assert.match(text,/36,60/);assert.match(text,/122,00/);
 assert.match(text,/SI00 2-2026-1/);
 assert.doesNotMatch(text,/100\s*%/);assert.match(text,/30\s*%/);
 assert.equal(pdf.downloadName(d),'P002-2026-Novak.pdf');
 d.advancePercent='';d.paymentReference='SI00 45-2026';pdf.prepareProforma(d);
 assert.equal(d.proformaPayment.amount,122);assert.equal(d.paymentReference,'SI00 45-2026');
 d.advancePercent=125;assert.throws(()=>pdf.prepareProforma(d));
});
