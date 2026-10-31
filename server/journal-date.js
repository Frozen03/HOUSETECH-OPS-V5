// The selected work date, not submission/update time, determines the payroll month.
const formatter=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Ljubljana',year:'numeric',month:'2-digit',day:'2-digit'});
function validDate(s){if(!/^\d{4}-\d{2}-\d{2}$/.test(s||''))return false;const d=new Date(s+'T12:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s;}
function journalDay(job){
 if(validDate(job.dateISO))return job.dateISO;
 const raw=job.ts;if(raw==null||raw==='')return '';
 const d=new Date(typeof raw==='number'||/^\d+$/.test(String(raw))?Number(raw):raw);
 return Number.isFinite(d.getTime())?formatter.format(d):'';
}
function workTimestamp(dateISO){if(!validDate(dateISO))throw new Error('Neveljaven datum dnevnika.');return Date.parse(dateISO+'T12:00:00Z');}
module.exports={journalDay,validDate,workTimestamp};
