(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.HTPayroll=factory();})(typeof globalThis!=='undefined'?globalThis:this,function(){
 const round=n=>Math.round((n+Number.EPSILON)*100)/100;
 function calculate(member,days){const n=key=>{const value=Number(String(member[key]??0).replace(',','.'));if(!Number.isFinite(value)||value<0)throw new Error('Neveljavna vrednost plač: '+key);return value;};
  const workDays=days.length,mealDays=days.filter(d=>d.hours>=n('mealMinHours')).length,mealRate=n('mealPerDay'),distanceKm=n('commuteKm'),kmRate=n('kmRate'),totalKm=round(workDays*distanceKm*2);
  return {days,workDays,mealDays,mealRate,meal:round(mealDays*mealRate),distanceKm,kmRate,totalKm,transport:round(totalKm*kmRate),total:round(round(mealDays*mealRate)+round(totalKm*kmRate))};
 }return {calculate};
});
