(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.HTTodoPolicy=factory();
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  const WEEK_MS=7*24*60*60*1000;
  const isStudent=user=>(user?.roles||[]).some(r=>r==='študent'||r==='student');
  const reopenDays=user=>isStudent(user)?2:7;
  const canEdit=user=>!isStudent(user);
  function completedAt(todo){
    const value=todo.doneAt;
    if(value===null||value===undefined||value==='')return NaN;
    return typeof value==='number'||/^\d+$/.test(value)?Number(value):Date.parse(value);
  }
  function canReopen(todo,now=Date.now(),user){
    if(!todo.done)return true;
    const at=completedAt(todo),age=now-at;
    return Number.isFinite(at)&&age>=0&&age<reopenDays(user)*86400000;
  }
  function lockedMessage(todo,user){
    return !Number.isFinite(completedAt(todo))
      ? 'Naloge ni mogoče ponovno odpreti, ker datum zaključka ni zabeležen.'
      : `Nalogo lahko ponovno odpreš samo prvih ${reopenDays(user)} dni po zaključku.`;
  }
  function transitionError(todo,done,now=Date.now(),user){
    return todo.done&&done===false&&!canReopen(todo,now,user)?lockedMessage(todo,user):null;
  }
  function setDone(todo,done,now=Date.now(),user){
    const error=transitionError(todo,done,now,user);
    if(error)throw new Error(error);
    // Retrying a completion must not extend the reopening period.
    if(Boolean(todo.done)===done)return;
    todo.done=done;
    todo.doneAt=done?now:null;
  }
  return {WEEK_MS,canReopen,lockedMessage,transitionError,setDone,isStudent,reopenDays,canEdit};
});
