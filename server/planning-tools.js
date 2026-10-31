const {validDate}=require('./journal-date');
function candidateDays(input,now=Date.now(),holidays=[]){
 if(input!=null&&!Array.isArray(input))throw new Error('Neveljavni dnevi plana.');
 if(input?.length){if(!Array.isArray(input)||input.length>31||input.some(d=>!validDate(d)))throw new Error('Neveljavni dnevi plana.');return [...new Set(input)].sort();}
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Ljubljana',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(now));
 const cursor=new Date(today+'T12:00:00Z'),blocked=new Set(holidays.map(h=>typeof h==='string'?h:h.date)),days=[];
 for(let i=0;i<60&&days.length<10;i++){cursor.setUTCDate(cursor.getUTCDate()+1);const day=cursor.toISOString().slice(0,10);if(![0,6].includes(cursor.getUTCDay())&&!blocked.has(day))days.push(day);}
 return days;
}
function dueDate(value){if(validDate(value))return value;if(value==null||value==='')return null;const time=typeof value==='number'||/^\d+$/.test(String(value))?Number(value):Date.parse(value);return Number.isFinite(time)?new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Ljubljana',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(time)):null;}
function objectScope(todo,{projectId,objectId,planId}){
 if(projectId&&todo.projectId!==projectId)return false;
 if(objectId&&todo.objectId&&todo.objectId!==objectId)return false;
 return todo.planId?todo.planId===planId:!!projectId;
}
function locationFor(item,locations,projects=[]){
 const valid=l=>l&&Number.isFinite(l.lat)&&Number.isFinite(l.lng),project=projects.find(p=>p.id===item.projectId),object=project?.objects?.find(o=>o.id===item.objectId),own=locations[item.objectId],base=locations[item.projectId];
 if(valid(own))return own;
 const address=String(own?.address||object?.address||'').trim().toLowerCase(),parent=String(base?.address||project?.address||'').trim().toLowerCase();
 if(address&&(!parent||address!==parent))return own;
 return valid(base)?base:own||base;
}
module.exports={candidateDays,objectScope,dueDate,locationFor};
