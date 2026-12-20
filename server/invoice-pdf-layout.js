'use strict';
const {rows,cell,cents,iso}=require('./pdf-layout');
const months=['januar','februar','marec','april','maj','junij','julij','avgust','september','oktober','november','december'];
function date(s){const d=iso(s);if(d)return d;const m=String(s).match(/\b(\d{1,2})\.\s*([a-zčšž]+)\s+(\d{4})/i);if(!m)return '';const month=months.indexOf(m[2].toLowerCase())+1;const v=m[3]+'-'+String(month).padStart(2,'0')+'-'+m[1].padStart(2,'0');return month&&require('./journal-date').validDate(v)?v:'';}
function parse(pages){
 if(!pages.length)return null;
 const first=rows(pages[0],595),all=pages.flatMap(p=>rows(p,595));
 const title=first.find(r=>/^RAČUN$/i.test(cell(r,330)));
 const invoiceNo=first.find(r=>/št\.\s*računa/i.test(cell(r,330,475)));
 const recipient=first.findIndex(r=>/prejemnik\s+računa/i.test(cell(r,0,320)));
 const dateRow=first.find(r=>/^datum\s*:/i.test(cell(r,330,475)));
 if(!title||!invoiceNo||recipient<0||!dateRow)return null;
 const no=cell(invoiceNo,475),customerName=cell(first[recipient+1],0,320);
 const netRow=all.find(r=>/popustom\s*\(brez\s+ddv\)/i.test(cell(r,320,500)));
 const vatRow=all.find(r=>/^ddv(?:\s|$)/i.test(cell(r,320,500))&&cents(cell(r,500))!==null);
 const totalRow=all.find(r=>/skupaj\s+za\s+plačilo/i.test(cell(r,320,500)));
 if(!netRow||!vatRow||!totalRow)return null;
 const net=cents(cell(netRow,500)),vat=cents(cell(vatRow,500)),gross=cents(cell(totalRow,500));
 if([net,vat,gross].some(v=>v===null))return null;
 const rateRow=all.find(r=>Math.abs(r.y-vatRow.y)<=8&&/\d+(?:,\d+)?%/.test(cell(r,320,500)));
 const rate=Number(cell(rateRow||vatRow,320,500).match(/(\d+(?:,\d+)?)%/)?.[1]?.replace(',','.'));
 const items=[];let total=0;
 for(const p of pages){
  const rr=rows(p,595),start=rr.findIndex(r=>/postavka/i.test(cell(r,0,150))&&/količina/i.test(cell(r,260,315)));if(start<0)continue;
  for(let i=start+1;i<rr.length;i++){
   const r=rr[i];if(/^(?:skupaj|popust|znesek)/i.test(cell(r,320,500))&&!cell(r,0,150))break;
   const qty=Number(cell(r,265,312).replace(',','.')),price=cents(cell(r,345,425)),line=cents(cell(r,475));
   if(!qty||price===null||line===null)continue;
   const name=cell(r,0,150)||cell(r,150,265),uom=cell(r,312,345),discount=Number(cell(r,425,475).replace('%','').replace(',','.')||0);
   if(!name||!uom||!Number.isFinite(discount)||Math.min(Math.abs(Math.round(qty*price*(100-discount)/100)-line),Math.abs(Math.round(qty*price)-line))>2)continue;
   items.push({desc:name,uom,qty,price:price/100,discount,vat:Number.isFinite(rate)?rate:''});total+=Math.round(qty*price*(100-discount)/100);
  }
 }
 const reverse=net===gross&&vat>0&&all.some(r=>/76\.?\s*a\s*člen|obrnjena davčna|obrnjeno davčno|reverse charge/i.test(r.text));
 const due=all.find(r=>/rok\s+plačila/i.test(r.text)&&iso(r.text));
 return {type:'invoice',no,customerName,date:date(cell(dateRow,475)),dueDate:due?date(due.text):'',net:net/100,vatAmount:reverse?0:vat/100,vatMode:reverse?'reverse':'standard',reverseChargeVat:reverse?vat/100:0,amount:gross/100,items:Math.abs(total-net)<=2&&Number.isFinite(rate)&&Math.abs(Math.round(net*rate/100)-vat)<=2?items:[]};
}
module.exports={parse,date};
