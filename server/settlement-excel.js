const ExcelJS = require('exceljs');
const {figures, peopleRows} = require('./settlement-pdf');

function plain(value) {
  const text = String(value ?? '');
  return /^[=+\-@\t\r]/.test(text) ? "'" + text : text;
}
function workbook(record, company) {
  const wb = new ExcelJS.Workbook();
  const who = company && company.name ? company : (record.company || {});
  wb.creator = plain(who.name || 'HOUSETECH');
  const stats = figures(record);
  const money = '#,##0.00';
  function sheet(name, headers) {
    const ws = wb.addWorksheet(name, {pageSetup: {orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0}, views: [{state: 'frozen', ySplit: 3}]});
    ws.addRow([plain(who.name || 'HOUSETECH')]);
    ws.addRow([plain((record.number || '') + ' | ' + (record.periodFrom || '') + ' – ' + (record.periodTo || ''))]);
    const head = ws.addRow(headers.map(plain));
    head.eachCell(cell => { cell.font = {bold: true, color: {argb: 'FFFFFFFF'}}; cell.fill = {type: 'pattern', pattern: 'solid', fgColor: {argb: 'FF152B42'}}; });
    ws.pageSetup.printTitlesRow = '1:3';
    return ws;
  }
  function textRow(ws, values) {
    const row = ws.addRow(values.map((value, index) => typeof value === 'number' ? value : plain(value)));
    return row;
  }
  const summary = sheet('Povzetek', ['Postavka', 'Znesek']);
  for (const [label, value] of [['Ure', stats.hours], ['Nabavni znesek', stats.purchase], ['Prodajni znesek', stats.sale], ['Marža', stats.margin], ['Dodatki in odbitki', stats.additions], ['Fiksna plačila', stats.fixed], ['Skupaj', stats.grand]]) {
    const row = textRow(summary, [label, value]);
    row.getCell(2).numFmt = money;
  }
  textRow(summary, ['Opombe', record.notes || '']);
  const people = peopleRows(record);
  const byPerson = sheet('Po osebah', ['Oseba', 'Ure', 'Prodajna postavka', 'Prodaja dela', 'Skupaj']);
  people.forEach(row => {
    const added = textRow(byPerson, [row.name, row.hours, row.rate, row.sale, row.total]);
    for (let column = 2; column <= 5; column += 1) added.getCell(column).numFmt = money;
  });
  const personTotal = textRow(byPerson, ['Skupaj', round(people.reduce((sum, row) => sum + row.hours, 0)), '', round(people.reduce((sum, row) => sum + row.sale, 0)), round(people.reduce((sum, row) => sum + row.total, 0))]);
  [2, 4, 5].forEach(column => personTotal.getCell(column).numFmt = money);
  const work = sheet('Popis dela', ['Datum', 'Oseba', 'Projekt / objekt', 'Opis dela', 'Ure', 'Nabavna cena', 'Nabava', 'Prodajna cena', 'Prodaja']);
  (record.hours || []).forEach(row => {
    const added = textRow(work, [row.date, row.person, [row.project, row.site].filter(Boolean).join(' / '), row.description, row.hours, row.purchaseUnit, row.purchaseTotal, row.saleUnit, row.saleTotal]);
    const line = added.number;
    added.getCell(7).value = {formula: 'E' + line + '*F' + line, result: row.purchaseTotal};
    added.getCell(9).value = {formula: 'E' + line + '*H' + line, result: row.saleTotal};
    [5, 6, 7, 8, 9].forEach(column => added.getCell(column).numFmt = money);
  });
  const materials = sheet('Material', ['Material', 'Količina', 'Enota', 'Nabavna cena', 'Nabava', 'Prodajna cena', 'Prodaja']);
  (record.materials || []).forEach(row => {
    const added = textRow(materials, [row.description, row.qty, row.uom, row.purchaseUnit, row.purchaseTotal, row.saleUnit, row.saleTotal]);
    const line = added.number;
    added.getCell(5).value = {formula: 'B' + line + '*D' + line, result: row.purchaseTotal};
    added.getCell(7).value = {formula: 'B' + line + '*F' + line, result: row.saleTotal};
    [2, 4, 5, 6, 7].forEach(column => added.getCell(column).numFmt = money);
  });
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
  return wb;
}
function round(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}
module.exports = {workbook, plain};
