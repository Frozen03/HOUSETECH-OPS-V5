(function(){
  // A two-hour viewport moves across one continuous 24-hour sky panorama.
  // Card surfaces stay light; this is a separate mode, not a dark-mode switch.
  const stops=[[0,[25,31,58]],[6,[171,139,217]],[10,[83,185,249]],[15,[97,204,244]],[18,[197,91,166]],[21,[48,43,85]],[24,[25,31,58]]];
  let lastMinute=null;
  window.houseDayTheme=function(now=new Date()){
    const minute=now.getHours()*60+now.getMinutes();
    const hour=minute/60;
    // Animate only a normal clock tick. Initial paint, resume and midnight must jump.
    const delta=lastMinute===null?0:minute-lastMinute;
    if(minute!==lastMinute)document.body.classList.toggle('sky-tick',delta>0&&delta<=16&&!document.hidden);
    lastMinute=minute;
    const i=stops.findIndex((x,j)=>j>0&&hour<x[0]);const a=stops[i-1],b=stops[i],t=(hour-a[0])/(b[0]-a[0]);
    const color=a[1].map((v,j)=>Math.round(v+(b[1][j]-v)*t));
    document.body.style.setProperty('--sky-tint',`rgb(${color.join(',')})`);
    document.body.style.setProperty('--sky-position',`${(hour/24*100).toFixed(4)}%`);
    const period=hour<6?'night':hour<10?'morning':hour<17?'day':hour<21?'evening':'night';
    ['morning','day','evening','night'].forEach(p=>document.body.classList.toggle('auto-'+p,p===period));
    return period;
  };
  window.houseApplyTheme=function(){
    const mode=localStorage.getItem('theme')||'auto';
    document.body.classList.toggle('dark-mode',mode==='dark');
    document.body.classList.toggle('auto-theme',mode==='auto');
    if(mode==='auto')houseDayTheme();
    else{
      lastMinute=null;
      for(const name of ['sky-tick','auto-morning','auto-day','auto-evening','auto-night'])document.body.classList.toggle(name,false);
    }
    const button=document.getElementById('themeCycle');
    if(button){const label=mode==='auto'?'Samodejno':mode==='light'?'Svetla':'Temna';button.title=button.ariaLabel='Tema: '+label+' · klik za naslednji način';button.innerHTML='<i class="fa-solid '+(mode==='auto'?'fa-circle-half-stroke':mode==='light'?'fa-sun':'fa-moon')+'"></i>';}
  };
  // Run as soon as the parser creates the body, before the first painted frame.
  if(document.body)houseApplyTheme();
  else{
    const observer=new MutationObserver(()=>{
      if(!document.body)return;
      observer.disconnect();
      houseApplyTheme();
    });
    observer.observe(document.documentElement,{childList:true});
  }
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){lastMinute=null;document.body.classList.toggle('sky-tick',false);}
    else houseApplyTheme();
  });
  window.addEventListener('pageshow',e=>{if(e.persisted){lastMinute=null;houseApplyTheme();}});
  document.addEventListener('DOMContentLoaded',()=>{
    if(document.body.classList.contains?.('manager-pro'))setInterval(houseApplyTheme,15*60*1000);
    const root=document.getElementById('appRoot'),footer=document.getElementById('appFooter');
    if(root){document.querySelectorAll('body > [id^="tab-"]').forEach(section=>root.appendChild(section));if(footer)root.appendChild(footer);}
    document.getElementById('themeCycle')?.addEventListener('click',()=>{const mode=localStorage.getItem('theme')||'auto';localStorage.setItem('theme',mode==='auto'?'light':mode==='light'?'dark':'auto');houseApplyTheme();});
    houseApplyTheme();
  });
  window.addEventListener('storage',e=>{if(e.key==='theme')houseApplyTheme();});
})();
