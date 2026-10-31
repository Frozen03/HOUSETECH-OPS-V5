const {journalDay}=require('./journal-date');
function benefits(member,jobs,{leaves=[],email=''}={}){
 const days=new Map();for(const j of jobs){const day=journalDay(j);if(!day||!Number.isFinite(Number(j.hours))||Number(j.hours)<=0||leaves.some(l=>l.email===(email||j.email)&&l.status==='approved'&&day>=l.from&&day<=(l.to||l.from)))continue;days.set(day,(days.get(day)||0)+Number(j.hours));}
 return require('../web/payroll-core').calculate(member,[...days].map(([date,hours])=>({date,hours})));
}
module.exports={benefits};
