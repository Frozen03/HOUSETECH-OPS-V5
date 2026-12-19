'use strict';
// Monthly payroll inputs are managed separately from the Finance issuance screen.
// No statutory tax formula is invented: manually verified values are tied to the exact gross.
const draft=require('./payroll-draft');
function validMonth(month){return typeof month==='string'&&/^\d{4}-(0[1-9]|1[0-2])$/.test(month);}
function inputFromPreparation(row,extras={}){
 if(!row||!validMonth(row.month))throw Error('Najprej potrdi mesečno podlago v Manager PRO.');
 const input={...row.input,month:row.month,additions:extras.additions??0,deductions:extras.deductions??0,deductionConfirmed:extras.deductionConfirmed===true};
 const result=draft.calculate({...input,contributions:null,incomeTax:null},row.member);
 // An accountant's manually checked figures are reusable only for the exact gross and locked benefits.
 if(row.tax&&Math.round(result.gross*100)===Math.round(row.tax.gross*100)){
  input.contributions=row.tax.contributions;input.incomeTax=row.tax.incomeTax;
 }else{input.contributions=null;input.incomeTax=null;}
 return input;
}
function prepare({month,email,body,member,by,at=Date.now()}){
 if(!validMonth(month)||!email)throw Error('Izberi mesec in osebo.');
 if(body.confirmed!==true)throw Error('Potrdi mesečne podatke.');
 const input={month,regular:body.regular,overtimeHours:body.overtimeHours,holidayHours:body.holidayHours,hourlyBasis:body.hourlyBasis,overtimeMode:member.overtimeMode||'paid',overtimePremiumPct:member.overtimePremiumPct,holidayPremiumPct:member.holidayPremiumPct,timeOffConfirmed:body.timeOffConfirmed===true,meal:body.meal,transport:body.transport};
 const base=draft.calculate({...input,additions:0,deductions:0},member);
 const taxFields=[body.taxGross,body.contributions,body.incomeTax];let tax=null;
 if(taxFields.some(v=>v!=null&&v!=='')){
  if(taxFields.some(v=>typeof v!=='number'||!Number.isFinite(v)||v<0)||body.taxConfirmed!==true||body.taxGross<body.contributions+body.incomeTax)throw Error('Potrdi bruto osnovo, prispevke in dohodnino skupaj.');
  tax={gross:body.taxGross,contributions:body.contributions,incomeTax:body.incomeTax};
 }
 const snapshot={contract:{employmentType:member.contract.employmentType},active:true,overtimeMode:input.overtimeMode};
 return {month,email,input,member:snapshot,tax,baseGross:base.gross,updatedAt:at,updatedBy:by};
}
function preview(row,extras){const result=draft.calculate(inputFromPreparation(row,extras),row.member);if(result.net===null)result.warnings.push('Davki in prispevki za ta bruto še niso potrjeni v Manager PRO.');return result;}
module.exports={validMonth,prepare,inputFromPreparation,preview};
