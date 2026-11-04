(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.HTTodoPolicy=factory();
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  const WEEK_MS=7*24*60*60*1000;
  function completedAt(todo){
    const value=todo.doneAt;
    if(value===null||value===undefined||value==='')return NaN;
    return typeof value==='number'||/^\d+$/.test(value)?Number(value):Date.parse(value);
  }
  function canReopen(todo,now=Date.now()){
    if(!todo.done)return true;
    const at=completedAt(todo),age=now-at;
    return Number.isFinite(at)&&age>=0&&age<WEEK_MS;
  }
  function lockedMessage(todo){
    return !Number.isFinite(completedAt(todo))
      ? 'Naloge ni mogoče ponovno odpreti, ker datum zaključka ni zabeležen.'
      : 'Nalogo lahko ponovno odpreš samo prvih 7 dni po zaključku.';
  }
  function transitionError(todo,done,now=Date.now()){
    return todo.done&&done===false&&!canReopen(todo,now)?lockedMessage(todo):null;
  }
  function setDone(todo,done,now=Date.now()){
    const error=transitionError(todo,done,now);
    if(error)throw new Error(error);
    // Retrying a completion must not extend the reopening period.
    if(Boolean(todo.done)===done)return;
    todo.done=done;
    todo.doneAt=done?now:null;
  }
  return {WEEK_MS,canReopen,lockedMessage,transitionError,setDone};
});
