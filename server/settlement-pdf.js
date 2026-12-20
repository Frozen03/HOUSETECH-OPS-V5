const fs = require('fs');
const path = require('path');
const {jsPDF} = require('jspdf');
const autoTable = require('jspdf-autotable').autoTable;

const fontBase64 = fs.readFileSync(path.join(__dirname, '../web/vendor/fonts/DejaVuSans.ttf')).toString('base64');
const navy = [21, 43, 66];
const teal = [13, 120, 110];
const muted = [93, 111, 128];
const line = [186, 196, 204];
const width = 297;
const height = 210;
const footerY = 202;

function round(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}
function money(value) {
  return new Intl.NumberFormat('sl-SI', {minimumFractionDigits: 2, maximumFractionDigits: 2}).format(round(value)) + ' EUR';
}
function qty(value) {
  return new Intl.NumberFormat('sl-SI', {minimumFractionDigits: 2, maximumFractionDigits: 2}).format(round(value));
}
function visible(record, key) {
  return !record.visibility || record.visibility[key] !== false;
}
function closingSummary(record, stats) {
  if(!visible(record,'summary'))return '';
  const parts = [];
  if (visible(record, 'cost')) parts.push('Nabavni znesek ' + money(stats.purchase));
  if (visible(record, 'prices')) parts.push('Prodajni znesek ' + money(stats.sale));
  if(visible(record,'prices'))parts.push('Skupaj ' + money(stats.grand));
  if (visible(record, 'spread')) parts.push('Marža ' + money(stats.margin));
  return parts.join(' · ');
}
function workedHours(row) {
  return /^(h|ur|ura|ure)$/i.test(row.uom||'h')?Number(row.hours||0):0;
}
function unitMoney(value) {
  return new Intl.NumberFormat('sl-SI',{minimumFractionDigits:2,maximumFractionDigits:4}).format(value)+' EUR';
}
function figures(record) {
  const totals = record.totals || {};
  const hours = round((record.hours || []).reduce((sum, row) => sum + workedHours(row), 0));
  const purchase = round(totals.purchaseTotal || 0);
  const sale = round(totals.saleTotal || 0);
  const margin = round(totals.margin || 0);
  const additions = round(totals.additions || 0);
  const fixed = round(totals.fixedPayments || 0);
  return {hours, purchase, sale, margin, additions, fixed, grand: round(sale + additions + fixed)};
}
function peopleRows(record) {
  const names = [];
  const push = name => { const label = String(name || 'Brez osebe'); if (!names.includes(label)) names.push(label); };
  (record.hours || []).forEach(row => push(row.person));
  (record.additions || []).forEach(row => push(row.person));
  (record.fixedPayments || []).forEach(row => push(row.person));
  const rows = names.map(name => {
    const hours = (record.hours || []).filter(row => String(row.person || 'Brez osebe') === name);
    const worked = round(hours.reduce((sum, row) => sum + workedHours(row), 0));
    const sale = round(hours.reduce((sum, row) => sum + Number(row.saleTotal || 0), 0));
    const purchase = round(hours.reduce((sum, row) => sum + Number(row.purchaseTotal || 0), 0));
    const extras = round((record.additions || []).filter(row => String(row.person || 'Brez osebe') === name).reduce((sum, row) => sum + (row.kind === 'odbitek' ? -Number(row.amount) : Number(row.amount)), 0));
    const fixed = round((record.fixedPayments || []).filter(row => String(row.person || 'Brez osebe') === name).reduce((sum, row) => sum + Number(row.amount || 0), 0));
    return {name, hours: worked, rate: worked && hours.every(r=>workedHours(r)===Number(r.hours)) ? round(sale / worked) : null, purchase, sale, extras, fixed, total: round(sale + extras + fixed)};
  });
  if ((record.materials || []).length) {
    const sale = round(record.materials.reduce((sum, row) => sum + Number(row.saleTotal || 0), 0));
    const purchase = round(record.materials.reduce((sum, row) => sum + Number(row.purchaseTotal || 0), 0));
    rows.push({name: 'Material', hours: 0, rate: 0, purchase, sale, extras: 0, fixed: 0, total: sale});
  }
  return rows;
}
function filename(number, ext) {
  const stem = String(number || 'obracun').replace(/[^A-Za-z0-9._-]+/g, '').replace(/^\.+/, '').slice(0, 80) || 'obracun';
  return stem + '.' + String(ext || 'pdf').replace(/[^a-z0-9]+/g, '');
}
function contentDisposition(mode, name) {
  const kind = mode === 'inline' ? 'inline' : 'attachment';
  const safe = String(name || 'obracun.pdf').replace(/[^A-Za-z0-9._-]+/g, '') || 'obracun.pdf';
  return kind + '; filename="' + safe + '"';
}
function issuer(record, company) {
  const source = company && typeof company === 'object' ? company : (record.company || {});
  return {
    name: String(source.name || 'HOUSETECH'),
    address: String(source.address || ''),
    post: String(source.post || ''),
    vat: String(source.vat || ''),
    email: String(source.email || '')
  };
}
function draw(record, company, reserve) {
  const doc = new jsPDF({orientation: 'landscape', unit: 'mm', format: 'a4', compress: true});
  doc.addFileToVFS('DejaVuSans.ttf', fontBase64);
  doc.addFont('DejaVuSans.ttf', 'Report', 'normal');
  doc.setFont('Report', 'normal');
  const who = issuer(record, company);
  const stats = figures(record);
  const number = String(record.number || '');
  function header() {
    doc.setFillColor(...navy);
    doc.rect(0, 0, width, 3, 'F');
    doc.setFont('Report', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(...navy);
    doc.text(who.name, 12, 12);
    doc.setFontSize(8);
    doc.setTextColor(...muted);
    doc.text(number || 'Predogled', width - 12, 12, {align: 'right'});
  }
  header();
  doc.setTextColor(...teal);
  doc.setFontSize(18);
  doc.text(String(record.title || 'Obračun'), 12, 24);
  doc.setTextColor(...muted);
  doc.setFontSize(9);
  doc.text('Obdobje ' + String(record.periodFrom || '') + ' – ' + String(record.periodTo || ''), 12, 31);
  const address = [who.address, who.post, who.vat, who.email].filter(Boolean).join(' | ');
  if (address) doc.text(doc.splitTextToSize(address, 270), 12, 37);
  const cards = [['Ure', qty(stats.hours)]];
  if (visible(record, 'cost')) cards.push(['Nabavni znesek', money(stats.purchase)]);
  if (visible(record, 'prices')) cards.push(['Prodajni znesek', money(stats.sale)]);
  if(visible(record,'prices'))cards.push(['Skupaj', money(stats.grand)]);
  if(visible(record,'summary'))cards.forEach(([label, value], index) => {
    const cardWidth=(width-24-(cards.length-1)*4)/cards.length;
    const x = 12 + index * (cardWidth+4);
    const last = label === 'Skupaj';
    doc.setFillColor(...(last ? navy : [239, 246, 245]));
    doc.roundedRect(x, 46, cardWidth, 22, 1.5, 1.5, 'F');
    doc.setFontSize(8);
    doc.setTextColor(...(last ? [255, 255, 255] : muted));
    doc.text(label, x + 3, 54);
    doc.setFontSize(11);
    doc.setTextColor(...(last ? [255, 255, 255] : navy));
    doc.text(value, x + 3, 63);
  });
  doc.setFontSize(8);
  doc.setTextColor(...muted);
  if (visible(record,'summary')&&visible(record, 'spread')) doc.text('Marža ' + money(stats.margin), 12, 74);
  let y = visible(record,'summary')?82:49;
  const margin = {top: 18, bottom: 16 + reserve, left: 12, right: 12};
  function table(title, head, body, columnStyles) {
    if(y+25>height-margin.bottom){doc.addPage();header();y=24;}
    doc.setFont('Report', 'normal');
    doc.setFontSize(11);
    doc.setTextColor(...teal);
    doc.text(title, 12, y);
    autoTable(doc, {
      startY: y + 2,
      margin,
      head: [head],
      body: body.length ? body : [['Ni postavk.']],
      showHead: 'everyPage',
      rowPageBreak: 'avoid',
      styles: {font: 'Report', fontStyle: 'normal', fontSize: 7.4, cellPadding: 1.3, overflow: 'linebreak', valign: 'top', textColor: navy, lineColor: line, lineWidth: 0.1},
      headStyles: {fillColor: navy, textColor: [255, 255, 255], fontStyle: 'normal', fontSize: 7.4, lineColor: line, lineWidth: 0.1},
      alternateRowStyles: {fillColor: [246, 248, 250]},
      columnStyles,
      didDrawPage: () => header()
    });
    y = doc.lastAutoTable.finalY + 8;
  }
  const prices=visible(record,'prices'),names=visible(record,'peopleNames'),cost=visible(record,'cost');
  const people = peopleRows(record);
  const alignNumbers=(head,start)=>Object.fromEntries(head.slice(start).map((_,i)=>[i+start,{halign:'right'}]));
  if (visible(record,'people')&&names&&people.length) {
    const head=['Oseba','Ure',...(prices?['Prodajna postavka','Prodaja dela','Skupaj']:[])];
    const body=people.map(r=>[r.name,qty(r.hours),...(prices?[r.rate==null?'—':money(r.rate),money(r.sale),money(r.total)]:[])]);
    body.push(['Skupaj',qty(stats.hours),...(prices?['',money(stats.sale),money(stats.grand)]:[])]);
    table('Povzetek po osebah',head,body,alignNumbers(head,1));
  }
  if ((record.groups || []).length){
    const showExtras=visible(record,'additions')||visible(record,'fixed');
    const head=['Skupina','Ure',...(prices?['Prodaja',...(showExtras?['Dodatki','Fiksno']:[]),'Skupaj']:[])];
    table('Grupiranje',head,record.groups.map(r=>[r.key,qty(r.hours),...(prices?[money(r.sale),...(showExtras?[money(r.additions),money(r.fixed)]:[]),money(r.total)]:[])]),alignNumbers(head,1));
  }
  if (visible(record,'workTable')&&visible(record, 'hours')) {
    const head = ['Datum', ...(names?['Oseba']:[]), 'Projekt / objekt', 'Opis dela', 'Količina'];
    const n=head.length;
    if (cost) head.push('Nabavna cena', 'Nabava');
    if (prices) head.push('Prodajna cena', 'Prodaja');
    table('Popis opravljenega dela', head, (record.hours || []).map(row => {
      const cells = [row.date,...(names?[row.person]:[]),[row.project,row.site].filter(Boolean).join(' / '),row.description,qty(row.hours)+' '+(row.uom||'h')];
      if(cost)cells.push(unitMoney(row.purchaseUnit),money(row.purchaseTotal));
      if(prices)cells.push(unitMoney(row.saleUnit),money(row.saleTotal));
      return cells;
    }), {0:{cellWidth:23},...(names?{1:{cellWidth:26}}:{}),[n-3]:{cellWidth:39},[n-1]:{cellWidth:24,halign:'right'},...Object.fromEntries(head.slice(n).map((_,i)=>[i+n,{cellWidth:27,halign:'right'}]))});
  }
  if (visible(record,'materialTable')&&visible(record, 'materials') && (record.materials || []).length) {
    const head = ['Material', 'Količina', 'Enota'];
    const purchase = visible(record, 'cost');
    const prices = visible(record, 'prices');
    if (purchase) head.push('Nabavna cena', 'Nabava');
    if (prices) head.push('Prodajna cena', 'Prodaja');
    table('Material', head, record.materials.map(row => {
      const cells = [row.description, qty(row.qty), row.uom];
      if (purchase) cells.push(unitMoney(row.purchaseUnit), money(row.purchaseTotal));
      if (prices) cells.push(unitMoney(row.saleUnit), money(row.saleTotal));
      return cells;
    }), {1:{cellWidth:25,halign:'right'},2:{cellWidth:18},...Object.fromEntries(head.slice(3).map((_,i)=>[i+3,{cellWidth:31,halign:'right'}]))});
  }
  const adjustments = [
    ...(record.additions || []).map(row => [row.person, row.kind === 'odbitek' ? 'Odbitek' : 'Dodatek', row.description, money(row.kind === 'odbitek' ? -row.amount : row.amount)]),
    ...(record.fixedPayments || []).map(row => [row.person, 'Fiksno plačilo', row.description, money(row.amount)])
  ];
  if (visible(record,'adjustmentTable')&&adjustments.length) table('Fiksna plačila, dodatki in odbitki', ['Oseba', 'Vrsta', 'Opis', 'Znesek'], adjustments, {3: {halign: 'right'}});
  const summary = closingSummary(record, stats);
  doc.setFont('Report','normal');
  doc.setFontSize(8);
  const noteLines = visible(record, 'notes') && record.notes ? doc.splitTextToSize(String(record.notes), 270) : [];
  const block = [...(summary?[summary]:[]), ...(noteLines.length?['Opombe',...noteLines]:[])];
  const noteHeight = block.length * 4 + 2;
  const fits = y + noteHeight <= 193;
  if (fits) {
    doc.setFont('Report', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...muted);
    block.forEach(lineText => { doc.text(lineText, 12, y); y += 4; });
  }
  return {doc, fits, noteHeight, header, noteLines, y};
}
function paintFooters(doc, company, record) {
  const who = issuer(record, company);
  const number = String(record.number || '');
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) {
    doc.setPage(page);
    doc.setDrawColor(...line);
    doc.setLineWidth(0.1);
    doc.line(12, 196, width - 12, 196);
    doc.setFont('Report', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...muted);
    doc.text(who.name + ' | ' + number, 12, footerY);
    doc.text('Stran ' + page + ' / ' + pages, width - 12, footerY, {align: 'right'});
  }
}
function create(record, company) {
  const source = record && typeof record === 'object' ? record : {};
  const first = draw(source, company, 0);
  // Keep the last table row and short notes together. Multi-page notes repeat context.
  const chosen = first.fits||first.noteHeight>65 ? first : draw(source, company, first.noteHeight + 10);
  if (!chosen.fits) {
    const {doc,header,noteLines}=chosen;
    const summary=closingSummary(source,figures(source));
    let y=chosen.y;
    function nextPage(){
      doc.addPage();header();y=23;
      doc.setFontSize(11);doc.setTextColor(...teal);
      doc.text('Obračun · '+source.periodFrom+' – '+source.periodTo,12,y);y+=7;
      doc.setFontSize(8);doc.setTextColor(...muted);
      if(summary){doc.text(summary,12,y);y+=6;}
    }
    if(y>178)nextPage();
    else if(summary){doc.text(summary,12,y);y+=6;}
    if(noteLines.length){doc.text('Opombe',12,y);y+=4;}
    for(const text of noteLines){
      if(y>193)nextPage();
      doc.text(text,12,y);y+=4;
    }
  }
  paintFooters(chosen.doc, company, source);
  return chosen.doc;
}
module.exports = {create, figures, peopleRows, filename, contentDisposition};
