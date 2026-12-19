'use strict';
// Informative arithmetic only. Official issuance remains gated by legal/payroll-review.
const {validDate}=require('./journal-date');
const round=n=>Math.round((n+Number.EPSILON)*100)/100;
function amount(value,label,{required=true,max=1e7}={}){
 if(value==null||value===''){if(!required)return 0;throw Error('Manjka: '+label);}
 if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>max)throw Error('Neveljavno: '+label);
 return value;
}
function calculate(input,member){
 if(!['full_time','part_time'].includes(member?.contract?.employmentType)||member.active===false)throw Error('Plačilna lista je namenjena zaposlenim s pogodbo o zaposlitvi.');
 const period=String(input.month||'');if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)||!validDate(period+'-01'))throw Error('Izberi mesec.');
 const regular=amount(input.regular,'bruto redno delo in nadomestila'),hours=amount(input.overtimeHours,'nadure',{max:744}),holiday=amount(input.holidayHours,'ure dela na praznik',{max:744});
 const rate=hours||holiday?amount(input.hourlyBasis,'osnovna bruto urna postavka'):0;
 if((hours||holiday)&&rate<=0)throw Error('Potrebna je pozitivna osnovna urna postavka.');
 if(hours>230)throw Error('Preveri zakonske omejitve nadur.');
 const mode=input.overtimeMode||member.overtimeMode||'paid';
 if(!['paid','time_off'].includes(mode))throw Error('Neveljaven način nadur.');
 if(hours&&mode==='time_off'&&input.timeOffConfirmed!==true)throw Error('Potrdi preverjen dogovor o poravnavi s plačanimi prostimi urami.');
 const premium=hours?amount(input.overtimePremiumPct,'odstotek dodatka za nadurno delo',{max:1000}):0;
 const holidayPct=holiday?amount(input.holidayPremiumPct,'odstotek dodatka za praznik',{max:1000}):0;
 if((hours&&premium<=0)||(holiday&&holidayPct<=0))throw Error('Vnesi preverjeno pozitivno stopnjo dodatka po veljavni kolektivni pogodbi.');
 const overtimeBase=round(hours*rate*(mode==='paid'?1:0)),overtimePremium=round(hours*rate*premium/100),holidayPremium=round(holiday*rate*holidayPct/100);
 const additions=amount(input.additions,'mesečni bruto dodatki',{required:false}),deduction=amount(input.deductions,'odbitki po obračunu',{required:false});
 if(deduction&&input.deductionConfirmed!==true)throw Error('Za odbitek potrdi zakonito podlago.');
 const meal=amount(input.meal,'malica',{required:false}),transport=amount(input.transport,'prevoz',{required:false});
 const gross=round(regular+overtimeBase+overtimePremium+holidayPremium+additions);
 const contribution=amount(input.contributions,'prispevki delavca',{required:false}),incomeTax=amount(input.incomeTax,'akontacija dohodnine',{required:false});
 const complete=input.contributions!=null&&input.incomeTax!=null&&input.contributions!==''&&input.incomeTax!=='';
 const net=complete?round(gross-contribution-incomeTax):null;
 if(net!==null&&(net<0||net+meal+transport<deduction))throw Error('Preveri prispevke, davke in odbitke.');
 return {official:false,period,regular,hours,holiday,rate,mode,premium,holidayPct,overtimeBase,overtimePremium,holidayPremium,freeHours:mode==='time_off'?hours:0,additions,deduction,meal,transport,gross,contribution:complete?contribution:null,incomeTax:complete?incomeTax:null,net,payout:net===null?null:round(net+meal+transport-deduction),warnings:[...(hours>20?['Nadure presegajo običajno mesečno omejitev 20 ur; preveri referenčno obdobje, tedenske in letne omejitve.']:[]),'Preveri veljavno kolektivno pogodbo, minimalno plačo, odsotnosti, davke in prispevke. Proste ure so le predlog za uskladitev evidence, ne sprememba letnega dopusta.']};
}
function pdf(record,{person,companyName}){
 const {jsPDF}=require('jspdf'),fs=require('node:fs'),path=require('node:path');
 const doc=new jsPDF();doc.addFileToVFS('DejaVuSans.ttf',fs.readFileSync(path.join(__dirname,'../web/vendor/fonts/DejaVuSans.ttf')).toString('base64'));doc.addFont('DejaVuSans.ttf','Payroll','normal');doc.setFont('Payroll');
 doc.setFontSize(15);doc.text('OSNUTEK OBRAČUNA PLAČE',15,18);doc.setFontSize(10);doc.text('INFORMATIVNO – NI URADNA PLAČILNA LISTA',15,26);
 let y=36;const line=(label,value)=>{const text=doc.splitTextToSize(label+(value==null?'':': '+value),180);if(y+5*text.length>280){doc.addPage();y=15;}doc.text(text,15,y);y+=5*text.length+2;};
 const money=n=>n==null?'ni potrjeno':n.toFixed(2)+' EUR';
 line('Delodajalec',companyName||'');line('Oseba',person);line('Obdobje',record.period);line('Redno bruto delo in nadomestila',money(record.regular));line('Nadure',record.hours+' h');line('Osnovno plačilo nadur',money(record.overtimeBase));line('Dodatek nadur',money(record.overtimePremium));line('Predlagane plačane proste ure',record.freeHours+' h');line('Dodatek praznik',money(record.holidayPremium));line('Drugi dodatki',money(record.additions));line('Bruto informativno',money(record.gross));line('Prispevki delavca (ročni vnos)',money(record.contribution));line('Dohodnina (ročni vnos)',money(record.incomeTax));line('Neto informativno',money(record.net));line('Malica',money(record.meal));line('Prevoz',money(record.transport));line('Odbitki',money(record.deduction));line('Predlagano izplačilo',money(record.payout));record.warnings.forEach(w=>line(w,null));
 return Buffer.from(doc.output('arraybuffer'));
}
module.exports={calculate,pdf};
