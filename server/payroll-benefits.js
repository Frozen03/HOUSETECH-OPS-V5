const {journalDay}=require('./journal-date');
const BENEFIT_FIELDS=Object.freeze(['hourlyRate','monthlySalary','meal','transport','bonus','deductions','mealPerDay','mealMinHours','commuteKm','kmRate']);
function benefits(member,jobs,{leaves=[],email=''}={}){
 const days=new Map();for(const j of jobs){const day=journalDay(j);if(!day||!Number.isFinite(Number(j.hours))||Number(j.hours)<=0||leaves.some(l=>l.email===(email||j.email)&&l.status==='approved'&&day>=l.from&&day<=(l.to||l.from)))continue;days.set(day,(days.get(day)||0)+Number(j.hours));}
 return require('../web/payroll-core').calculate(member,[...days].map(([date,hours])=>({date,hours})));
}
function inspectBenefits(member,jobs,options){
 try{
  return {ok:true,calculated:benefits(member&&typeof member==='object'?member:{},Array.isArray(jobs)?jobs:[],options||{})};
 }catch(error){
  return {ok:false,calculated:null,message:error&&error.message?String(error.message):'Neveljavna vrednost plač.'};
 }
}
module.exports={benefits,inspectBenefits,BENEFIT_FIELDS};
