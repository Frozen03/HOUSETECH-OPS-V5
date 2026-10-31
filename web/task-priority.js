(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.HTPriority=factory();})(typeof globalThis!=='undefined'?globalThis:this,function(){
 const labels=['Visoka','Srednja','Nizka'];const normalize=p=>labels.find(x=>x.toLowerCase()===String(p||'').toLowerCase())||'Srednja';
 const rank=p=>labels.indexOf(normalize(p));
 function effective(todo,now=Date.now()){if(todo.done)return '';const age=todo.ts?(now-Number(todo.ts))/86400000:0;return labels[Math.max(0,rank(todo.priority)-(age>=28?2:age>=14?1:0))];}
 return {effective,rank,normalize};
});
