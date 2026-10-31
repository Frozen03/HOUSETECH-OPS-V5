function settlementWorkbook(report, ExcelJS) {
  const {layout,objectLabel}=require('../web/settlement-layout'),view=layout(report),people=view.showPeople,showObject=view.showObject;
  const wb=new ExcelJS.Workbook();wb.creator=report.company.name;wb.created=new Date(report.createdAt||Date.now());
  const navy='FF152B42', teal='FF0D786E', pale='FFEAF4F2', ink='FF182C40';
  const money='#,##0.00 "€";[Red]-#,##0.00 "€"';
  function sheet(name,columns,title){
    const ws=wb.addWorksheet(name,{pageSetup:{paperSize:9,orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0},views:[{state:'frozen',ySplit:6}]});
    ws.columns=columns.map(([header,width])=>({header,width}));
    ws.spliceRows(1,1,[],[],[],[],[],[]);
    ws.mergeCells(1,1,1,columns.length);ws.getCell('A1').value=report.company.name;ws.getCell('A1').font={name:'Aptos',size:19,bold:true,color:{argb:navy}};ws.getRow(1).height=34;
    ws.mergeCells(2,1,2,columns.length);ws.getCell('A2').value=title;ws.getCell('A2').font={name:'Aptos',size:15,bold:true,color:{argb:teal}};ws.getRow(2).height=29;
    ws.mergeCells(3,1,3,columns.length);ws.getCell('A3').value=`${report.number||'Predogled'}  |  ${report.from} - ${report.to}`;
    ws.mergeCells(4,1,4,columns.length);ws.getCell('A4').value=report.notes;ws.getCell('A4').alignment={wrapText:true};ws.getRow(4).height=32;
    ws.getRow(6).values=columns.map(c=>c[0]);ws.getRow(6).height=26;
    ws.getRow(6).eachCell(c=>{c.fill={type:'pattern',pattern:'solid',fgColor:{argb:navy}};c.font={name:'Aptos',bold:true,color:{argb:'FFFFFFFF'}};c.alignment={vertical:'middle',wrapText:true};});
    ws.pageSetup.printTitlesRow='1:6';
    ws.headerFooter.oddFooter='&L'+(report.number||'Predogled')+'&RStran &P / &N';
    return ws;
  }
  function row(ws,values){
    const r=ws.addRow(values);r.eachCell(c=>{c.font={name:'Aptos',size:10,color:{argb:ink}};c.alignment={vertical:'top',wrapText:true};if(r.number%2)c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFF3F6F8'}};});
    r.height=Math.min(409,Math.max(28,...values.map((v,i)=>String(v??'').split('\n').reduce((lines,line)=>lines+Math.max(1,Math.ceil(line.length/(ws.getColumn(i+1).width||20))),0)*14+8)));return r;
  }
  const summary=sheet('Povzetek',[['Postavka',44],['Znesek',24],['Pojasnilo',66]],report.title);
  const t=report.totals;
  for(const values of [
    ['Delo',t.labour,'Popis dela; fiksna plačila so navedena posebej.'],
    ['Material HOUSETECH',t.companyMaterial,report.kind==='people'?'Informativno; ni del izplačila.':'Vključen v končni znesek'],
    ['Lastni material sodelavcev',t.ownMaterial,'Količina × cena/enoto; vključen v končni znesek'],
    ['Dodatki in odbitki',t.adjustments,'Podrobnosti na listu Dodatki'],
    ['SKUPAJ',t.total,'Brez DDV'],
  ]){const r=row(summary,values);r.getCell(2).numFmt=money;if(values[0]==='SKUPAJ'){r.font={name:'Aptos',bold:true,size:14};r.fill={type:'pattern',pattern:'solid',fgColor:{argb:pale}};r.height=34;}}
  const workColumns=[['Datum',13],...(people?[['Projekt',26],['Objekt',25],['Oseba',22]]:showObject?[['Objekt',35]]:[]),['Opis dela',65],['Količina',12],['Enota',12],['Cena/enoto',16],['Vrednost',18]];
  const works=sheet('Delo',workColumns,'Popis opravljenega dela · '+view.scopeLabel);
  report.work.forEach(w=>{const r=row(works,[w.date,...(people?[w.project,w.object,w.person]:showObject?[objectLabel(report,w)]:[]),w.description,w.qty,w.uom,w.price,w.value]),price=workColumns.length-1,qty=workColumns.length-3;r.getCell(price).numFmt='#,##0.00## "€"';r.getCell(price+1).value={formula:`${works.getColumn(qty).letter}${r.number}*${works.getColumn(price).letter}${r.number}`,result:w.value};r.getCell(price+1).numFmt=money;});
  const matColumns=[['Datum',13],...(people?[['Projekt / objekt',40]]:showObject?[['Objekt',35]]:[]),['Material',55],...(people?[['Lastnik',25]]:[]),['Količina',14],['Enota',12],['Cena/enoto',17],['Vrednost',17],...(people?[['Oseba',22]]:[])];
  const mats=sheet('Material',matColumns,'Celoten popis materiala · '+view.scopeLabel);
  report.material.forEach(m=>{const r=row(mats,[m.date,...(people?[m.project+' / '+m.object]:showObject?[objectLabel(report,m)]:[]),m.description,...(people?[m.ownership==='own'?'Lastni: '+m.ownerName:'HOUSETECH']:[]),m.qty,m.uom,m.price,m.value,...(people?[m.person]:[])]),value=matColumns.findIndex(c=>c[0]==='Vrednost')+1,price=value-1,qty=value-3;r.getCell(price).numFmt='#,##0.00## "€"';r.getCell(value).value={formula:`${mats.getColumn(qty).letter}${r.number}*${mats.getColumn(price).letter}${r.number}`,result:m.value};r.getCell(value).numFmt=money;});
  if(report.byPerson.length){
    const people=sheet('Ljudje',[['Oseba',30],['Ure',14],['Delo',18],['Lastni material',20],['Dodatki / odbitki',22],['Za izplačilo',22]],'Obračun po osebah');
    report.byPerson.forEach(p=>{const r=row(people,[p.name,p.hours,p.labour,p.ownMaterial,p.adjustments,p.total]);for(let i=3;i<=6;i++)r.getCell(i).numFmt=money;r.getCell(6).value={formula:`SUM(C${r.number}:E${r.number})`,result:p.total};});
  }
  if(report.adjustments.length){
    const extras=sheet('Dodatki',[['Oseba',30],['Postavka',50],['Znesek',22]],'Fiksna plačila, dodatki in odbitki');
    report.adjustments.forEach(a=>{const r=row(extras,[a.person,a.description,a.value]);r.getCell(3).numFmt=money;});
  }
  return wb;
}
module.exports={settlementWorkbook};
