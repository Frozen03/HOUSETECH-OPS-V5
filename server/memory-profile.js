'use strict';
// Opt-in process measurements for Render logs. No request data or heap dumps.
function snapshot(){
  const {rss,heapUsed,heapTotal,external,arrayBuffers}=process.memoryUsage();
  return {rss,heapUsed,heapTotal,external,arrayBuffers,peakRss:process.resourceUsage().maxRSS*1024};
}
function start(log=console.log){
  let peakHeap=0;
  function sample(){
    const current=snapshot();
    peakHeap=Math.max(peakHeap,current.heapUsed);
    return current;
  }
  function report(){
    const current=sample();
    log(JSON.stringify({event:'ops_memory',unit:'bytes',...current,peakHeap}));
    peakHeap=current.heapUsed;
  }
  report();
  const sampler=setInterval(sample,1000).unref();
  const reporter=setInterval(report,30000).unref();
  return ()=>{clearInterval(sampler);clearInterval(reporter);report();};
}
module.exports={snapshot,start};
