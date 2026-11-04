// Applied explicitly to save buttons and save handlers; does not intercept HTTP requests.
(function(root){
  const pending=new Map();
  function run(key,task,control){
    if(pending.has(key))return pending.get(key);
    let resolve,reject;
    const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});
    pending.set(key,promise);
    const controls=(Array.isArray(control)?control:[control]).filter(Boolean);
    const states=controls.map(el=>({el,disabled:el.disabled,busy:el.getAttribute('aria-busy')}));
    let result;
    try{result=task();}catch(error){result=Promise.reject(error);}
    // Let existing handlers check their own disabled flag before showing the busy state.
    for(const {el}of states){el.disabled=true;el.setAttribute('aria-busy','true');el.classList.add('write-pending');}
    function release(){
      for(const {el,disabled,busy}of states){el.disabled=disabled;if(busy===null)el.removeAttribute('aria-busy');else el.setAttribute('aria-busy',busy);el.classList.remove('write-pending');}
      setTimeout(()=>{if(pending.get(key)===promise)pending.delete(key);},700);
    }
    Promise.resolve(result).then(value=>{release();resolve(value);},error=>{release();reject(error);});
    return promise;
  }
  function wrap(fn,key,controls){
    return function(...args){
      const control=typeof controls==='function'?controls():controls||args[0]?.currentTarget||root.document.activeElement?.closest('button');
      return run(key,()=>fn.apply(this,args),control);
    };
  }
  const key=()=>root.crypto.randomUUID?root.crypto.randomUUID():Array.from(root.crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(16).padStart(8,'0')).join('-');
  root.HTSaveGuard={run,wrap,key};
})(typeof window!=='undefined'?window:globalThis);
