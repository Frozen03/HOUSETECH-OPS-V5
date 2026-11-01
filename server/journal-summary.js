const {journalDay}=require('./journal-date');
function hours(rows){const result=Object.create(null);for(const j of rows)result[j.projectId||'']=(result[j.projectId||'']||0)+(Number(j.hours)||0);return result;}
function materials(rows,mode){const result=Object.create(null);for(const j of rows){const project=j.projectId||'',day=journalDay(j),bucket=mode==='day'?day:mode==='month'?day.slice(0,7):'Skupno';result[project]||=Object.create(null);result[project][bucket]||=Object.create(null);for(const m of j.materials||[]){if(!m.name)continue;const entry=result[project][bucket][m.name]||{qty:0,uom:m.uom||'kos'};entry.qty+=Number(m.qty)||0;result[project][bucket][m.name]=entry;}}return result;}
module.exports={hours,materials};
