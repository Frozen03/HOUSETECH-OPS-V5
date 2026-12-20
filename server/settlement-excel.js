const ExcelJS = require('exceljs');
const {figures, peopleRows} = require('./settlement-pdf');

function plain(value) {
  const text = String(value ?? '');
  return /^\s*[=+\-@\t\r]/.test(text) ? "'" + text : text;
}
function workbook(record, company) {
  const wb = new ExcelJS.Workbook();
  const who = company && company.name ? company : (record.company || {});
  wb.creator = plain(who.name || 'HOUSETECH');
  const stats = figures(record);
  const money = '#,##0.00';
  function sheet(name, headers) {
    const ws = wb.addWorksheet(name, {pageSetup: {orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0}, views: [{state: 'frozen', ySplit: 3}]});
    const sizes={'Datum':15,'Oseba':24,'Projekt / objekt':34,'Postavka':29,'Opis dela':56,'Opis':44,'Material':43,'Enota':12,'Znesek':27};
    ws.columns=headers.map(label=>({width:sizes[label]||19}));
    ws.headerFooter.oddFooter='&L'+String(record.number||'Obračun').replace(/&/g,'&&')+'&RStran &P / &N';
    ws.addRow([plain(who.name || 'HOUSETECH')]);
    ws.addRow([plain((record.number || '') + ' | ' + (record.periodFrom || '') + ' – ' + (record.periodTo || ''))]);
    for(const i of [1,2]){
      ws.mergeCells(i,1,i,headers.length);
      ws.getRow(i).height=i===1?28:22;
      ws.getCell('A'+i).font={name:'Aptos',size:i===1?15:11,bold:true,color:{argb:i===1?'FF152B42':'FF0D786E'}};
    }
    const head = ws.addRow(headers.map(plain));
    head.height=24;
    head.eachCell(cell => { cell.font = {bold: true, color: {argb: 'FFFFFFFF'}}; cell.fill = {type: 'pattern', pattern: 'solid', fgColor: {argb: 'FF152B42'}}; });
    ws.pageSetup.printTitlesRow = '1:3';
    return ws;
  }
  function textRow(ws, values) {
    const row = ws.addRow(values.map((value, index) => typeof value === 'number' ? value : plain(value)));
    row.eachCell(cell=>{
      cell.alignment={vertical:'top',wrapText:true};
      if(row.number%2===0)cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFF0F6F6'}};
    });
    row.height=Math.min(409,Math.max(20,...values.map((v,i)=>String(v??'').split('\n').reduce((n,str)=>n+Math.max(1,Math.ceil(str.length/(ws.getColumn(i+1).width-3))),0)*15+5)));
    return row;
  }
  const show = key => !record.visibility || record.visibility[key] !== false;
  const summary = sheet('Povzetek', ['Postavka', 'Znesek']);
  const lines = [['Ure', stats.hours]];
  if (show('cost')) lines.push(['Nabavni znesek', stats.purchase]);
  if (show('prices')) lines.push(['Prodajni znesek', stats.sale]);
  if (show('spread')) lines.push(['Marža', stats.margin]);
  if (show('additions')) lines.push(['Dodatki in odbitki', stats.additions]);
  if (show('fixed')) lines.push(['Fiksna plačila', stats.fixed]);
  lines.push(['Skupaj', stats.grand]);
  for (const [label, value] of lines) {
    const row = textRow(summary, [label, value]);
    row.getCell(2).numFmt = money;
  }
  if (show('notes')) textRow(summary, ['Opombe', record.notes || '']);
  const people = peopleRows(record);
  const byPerson = sheet('Po osebah', ['Oseba', 'Ure', 'Prodajna postavka', 'Prodaja dela', 'Skupaj']);
  people.forEach(row => {
    const added = textRow(byPerson, [row.name, row.hours, row.rate, row.sale, row.total]);
    for (let column = 2; column <= 5; column += 1) added.getCell(column).numFmt = money;
  });
  const personTotal = textRow(byPerson, ['Skupaj', round(people.reduce((sum, row) => sum + row.hours, 0)), '', round(people.reduce((sum, row) => sum + row.sale, 0)), round(people.reduce((sum, row) => sum + row.total, 0))]);
  [2, 4, 5].forEach(column => personTotal.getCell(column).numFmt = money);
  if (show('hours')) {
    const work = sheet('Popis dela', ['Datum', 'Oseba', 'Projekt / objekt', 'Opis dela', 'Količina', ...(show('cost') ? ['Nabavna cena', 'Nabava'] : []), ...(show('prices') ? ['Prodajna cena', 'Prodaja'] : [])]);
    (record.hours || []).forEach(row => {
      const values = [row.date, row.person, [row.project, row.site].filter(Boolean).join(' / '), row.description, row.hours];
      if (show('cost')) values.push(row.purchaseUnit, row.purchaseTotal);
      if (show('prices')) values.push(row.saleUnit, row.saleTotal);
      const added = textRow(work, values);
      const line = added.number;
      let column = 6;
      if (show('cost')) {
        added.getCell(column + 1).value = {formula: 'ROUND(' + 'E' + line + '*F' + line + ',2)', result: Number(row.purchaseTotal || 0)};
        column += 2;
      }
      if (show('prices')) {
        const priceColumn = show('cost') ? 'H' : 'F';
        added.getCell(column + 1).value = {formula: 'ROUND(' + 'E' + line + '*' + priceColumn + line + ',2)', result: Number(row.saleTotal || 0)};
      }
      for (let index = 6; index <= values.length; index += 1) added.getCell(index).numFmt = index%2?'#,##0.00':'#,##0.00##';
      added.getCell(5).numFmt='#,##0.00## "' + String(row.uom||'h').replace(/["\r\n]/g,'').slice(0,24) + '"';
    });
  }
  if (show('materials')) {
    const materials = sheet('Material', ['Material', 'Količina', 'Enota', ...(show('cost') ? ['Nabavna cena', 'Nabava'] : []), ...(show('prices') ? ['Prodajna cena', 'Prodaja'] : [])]);
    (record.materials || []).forEach(row => {
      const values = [row.description, row.qty, row.uom];
      if (show('cost')) values.push(row.purchaseUnit, row.purchaseTotal);
      if (show('prices')) values.push(row.saleUnit, row.saleTotal);
      const added = textRow(materials, values);
      const line = added.number;
      if (show('cost')) added.getCell(5).value = {formula: 'ROUND(' + 'B' + line + '*D' + line + ',2)', result: Number(row.purchaseTotal || 0)};
      if (show('prices')) {
        const qtyColumn = 'B';
        const priceColumn = show('cost') ? 'F' : 'D';
        const totalColumn = show('cost') ? 7 : 5;
        added.getCell(totalColumn).value = {formula: 'ROUND(' + qtyColumn + line + '*' + priceColumn + line + ',2)', result: Number(row.saleTotal || 0)};
      }
      for (let index = 2; index <= values.length; index += 1) if (index !== 3) added.getCell(index).numFmt = index%2?money:'#,##0.00##';
    });
  }
  const extras = sheet('Fiksna', ['Oseba', 'Vrsta', 'Opis', 'Znesek']);
  (record.additions || []).forEach(row => {
    const signed = row.kind === 'odbitek' ? -Number(row.amount) : Number(row.amount);
    const added = textRow(extras, [row.person, row.kind === 'odbitek' ? 'Odbitek' : 'Dodatek', row.description, signed]);
    added.getCell(4).numFmt = money;
  });
  (record.fixedPayments || []).forEach(row => {
    const added = textRow(extras, [row.person, 'Fiksno plačilo', row.description, row.amount]);
    added.getCell(4).numFmt = money;
  });
  if ((record.groups || []).length) {
    const grouped = sheet('Grupiranje', ['Skupina', 'Ure', 'Prodaja', 'Dodatki', 'Fiksno', 'Skupaj']);
    record.groups.forEach(row => {
      const added = textRow(grouped, [row.key, row.hours, row.sale, row.additions, row.fixed, row.total]);
      for (let column = 2; column <= 6; column += 1) added.getCell(column).numFmt = money;
    });
  }
  return wb;
}
function round(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}
module.exports = {workbook, plain};
