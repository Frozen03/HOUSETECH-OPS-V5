(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();else root.HTSettlementPDF=factory();
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  function create(report,{jsPDF,autoTable,fontBase64}){
    const {layout,objectLabel,pdfOptions}=typeof module==='object'&&module.exports?require('./settlement-layout'):globalThis.HTSettlementLayout,view=layout(report),parts=pdfOptions(report.pdfOptions);
    const doc=new jsPDF({orientation:'landscape',unit:'mm',format:'a4',compress:true});
    doc.addFileToVFS('DejaVuSans.ttf',fontBase64);doc.addFont('DejaVuSans.ttf','Report','normal');doc.addFont('DejaVuSans.ttf','Report','bold');doc.setFont('Report');
    doc.setProperties({title:report.title+' '+report.number,author:report.company.name,subject:report.from+' - '+report.to});
    const navy=[21,43,66],teal=[13,120,110],muted=[93,111,128],width=297,height=210;
    const money=n=>new Intl.NumberFormat('sl-SI',{minimumFractionDigits:2,maximumFractionDigits:2}).format(n||0)+' EUR';
    const unitMoney=n=>new Intl.NumberFormat('sl-SI',{minimumFractionDigits:2,maximumFractionDigits:4}).format(n||0)+' EUR';
    const qty=n=>new Intl.NumberFormat('sl-SI',{maximumFractionDigits:2}).format(n||0);
    function header(){doc.setFillColor(...navy);doc.rect(0,0,width,3,'F');doc.setTextColor(...navy);doc.setFontSize(10);doc.text(report.company.name,14,13);doc.setFontSize(8);doc.setTextColor(...muted);doc.text(report.number||'Predogled',283,13,{align:'right'});}
    header();
    doc.setTextColor(...teal);doc.setFontSize(22);doc.text(report.title,14,29);
    doc.setTextColor(...muted);doc.setFontSize(9);doc.text(`${report.from} - ${report.to}${report.kind==='projects'?' | '+view.scopeLabel:''}`,14,37);
    const address=[report.company.address,report.company.post,report.company.vat,report.company.email].filter(Boolean).join(' | ');
    doc.text(doc.splitTextToSize(address,269),14,44);
    const cards=[['Delo',report.totals.labour],['Lastni material',report.totals.ownMaterial],[report.kind==='people'?'Dodatki / odbitki':'Material HOUSETECH',report.kind==='people'?report.totals.adjustments:report.totals.companyMaterial],['SKUPAJ',report.totals.total]];
    if(parts.summary)cards.forEach(([label,value],i)=>{const x=14+i*68;doc.setFillColor(...(i===3?navy:[239,246,245]));doc.roundedRect(x,53,64,25,2,2,'F');doc.setTextColor(...(i===3?[255,255,255]:muted));doc.setFontSize(8);doc.text(label,x+4,61);doc.setFontSize(13);doc.setTextColor(...(i===3?[255,255,255]:navy));doc.text(money(value),x+4,72);});
    doc.setFontSize(8);
    const notes=doc.splitTextToSize(report.notes||'',269);
    const reserve=Math.min(54,notes.length*4+7);
    let y=parts.summary?84:57;
    function table(title,head,body,columnStyles){
      if(y>height-45-reserve){doc.addPage();header();y=26;}
      doc.setFontSize(12);doc.setTextColor(...teal);doc.text(title,14,y);y+=4;
      autoTable(doc,{startY:y,margin:{top:24,bottom:18+reserve,left:14,right:14},head:[head],body:body.length?body:[['Ni postavk.']],rowPageBreak:'avoid',
        styles:{font:'Report',fontStyle:'normal',fontSize:7.8,cellPadding:2,overflow:'linebreak',valign:'top',textColor:navy,lineColor:[224,231,237],lineWidth:0.1},
        headStyles:{fillColor:navy,textColor:[255,255,255],fontStyle:'normal',fontSize:8},alternateRowStyles:{fillColor:[246,248,250]},columnStyles,
        didDrawPage:()=>header()});
      y=doc.lastAutoTable.finalY+8;
    }
    if(parts.people&&report.byPerson.length)table('Povzetek po osebah',['Oseba','Ure','Delo','Lastni material','Dodatki / odbitki','Za izplačilo'],report.byPerson.map(p=>[p.name,qty(p.hours),money(p.labour),money(p.ownMaterial),money(p.adjustments),money(p.total)]),{1:{halign:'right'},2:{halign:'right'},3:{halign:'right'},4:{halign:'right'},5:{halign:'right'}});
    if(parts.work)table('Popis opravljenega dela',['Datum',...(view.showObject?[view.showPeople?'Projekt / objekt':'Objekt']:[]),...(view.showPeople?['Oseba']:[]),'Opis dela','Količina','Cena/enoto','Vrednost'],report.work.map(w=>[w.date,...(view.showObject?[view.showPeople?w.project+'\n'+w.object:objectLabel(report,w)]:[]),...(view.showPeople?[w.person]:[]),w.description,(w.qty==null?'—':qty(w.qty))+' '+w.uom,w.monthly?'Fiksno':w.price==null?'—':unitMoney(w.price),w.qty==null||w.price==null&&!w.monthly?'—':money(w.value)]),{0:{cellWidth:24}});
    const exportMaterial=report.kind==='people'?report.material.filter(m=>m.ownership==='own'):report.material;
    if(parts.material&&exportMaterial.length)table(report.kind==='people'?'Lastni material sodelavca':'Porabljen material',['Datum',...(view.showObject?[view.showPeople?'Projekt / objekt':'Objekt']:[]),'Material',...(view.showPeople?['Lastnik']:[]),'Količina','Cena/enoto','Vrednost'],exportMaterial.map(m=>[m.date,...(view.showObject?[view.showPeople?m.project+'\n'+m.object:objectLabel(report,m)]:[]),m.description,...(view.showPeople?[m.ownership==='own'?'Lastni: '+m.ownerName:'HOUSETECH']:[]),qty(m.qty)+' '+m.uom,m.price==null?'—':unitMoney(m.price),m.price==null?'—':money(m.value)]),{0:{cellWidth:24}});
    if(parts.adjustments&&report.adjustments.length)table('Fiksna plačila, dodatki in odbitki',['Oseba','Postavka','Znesek'],report.adjustments.map(a=>[a.person,a.description,money(a.value)]),{2:{halign:'right'}});
    for(let i=0;i<notes.length;){
      if(y>189){
        doc.addPage();header();doc.setFontSize(10);doc.setTextColor(...teal);
        doc.text(report.title+' · '+report.from+' – '+report.to,14,24);
        if(parts.summary)doc.text('Skupaj '+money(report.totals.total),14,30);
        y=38;
      }
      const chunk=notes.slice(i,i+Math.max(1,Math.floor((193-y)/4)));
      doc.setTextColor(...muted);doc.setFontSize(8);doc.text(chunk,14,y);
      i+=chunk.length;y+=chunk.length*4;
    }
    const pages=doc.getNumberOfPages();for(let p=1;p<=pages;p++){doc.setPage(p);doc.setDrawColor(213,224,231);doc.line(14,197,283,197);doc.setFontSize(8);doc.setTextColor(...muted);doc.text('HOUSETECH | '+(report.number||''),14,203);doc.text(`Stran ${p} / ${pages}`,283,203,{align:'right'});}
    return doc;
  }
  return {create};
});

