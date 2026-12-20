const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm');
const PAYLOAD='<img src=x onerror=alert(1)>';
const ESCAPED='&lt;img src=x onerror=alert(1)&gt;';

function read(path){return fs.readFileSync(path,'utf8');}
function mediaBlocks(css,width){
  const blocks=[];
  const re=new RegExp('@media\\s*\\(\\s*max-width\\s*:\\s*'+width+'\\s*\\)\\s*\\{','g');
  let match;
  while((match=re.exec(css))){
    let index=match.index+match[0].length,depth=1;
    const start=index;
    while(index<css.length&&depth){
      if(css[index]==='{')depth++;
      else if(css[index]==='}')depth--;
      index++;
    }
    blocks.push(css.slice(start,index-1));
  }
  return blocks.join('\n');
}
function withoutMedia(css){return css.replace(/@media[^{]*\{(?:[^{}]|\{[^{}]*\})*\}/g,'');}
function sliceBetween(source,startMarker,endMarker){
  const start=source.indexOf(startMarker);
  const end=source.indexOf(endMarker,start+startMarker.length);
  assert.ok(start>=0,'missing '+startMarker);
  assert.ok(end>start,'missing '+endMarker);
  return source.slice(start,end);
}

test('Control.html keeps the Finance PRO admin workspace and puts Ekipe only under Admin',()=>{
  const html=read('web/Control.html');
  const css=read('web/control.css');
  const mobile=mediaBlocks(css,'680px');
  const desktop=withoutMedia(css);
  assert.match(html,/href="\.\/finance\.css"/);
  assert.match(html,/href="\.\/day-theme\.css"/);
  assert.match(html,/href="\.\/control\.css"/);
  assert.match(html,/<body class="finance-pro manager-pro">/);
  assert.match(html,/id="view-admin"/);
  assert.match(html,/id="tab-admin"/);
  assert.match(html,/id="admUserDialog"/);
  assert.match(html,/id="admUserForm"/);
  assert.match(html,/id="admUserEmail"/);
  assert.match(html,/id="admUserName"/);
  assert.match(html,/id="admEditorTitle"/);
  assert.match(html,/id="roleTvZaslon"/);
  assert.doesNotMatch(html,/id="roleTV"|Ponastavi 2FA|Dodeli TV/);
  assert.match(desktop,/body\.manager-pro #view-admin[\s\S]*width:100%/);
  assert.match(desktop,/max-width:none/);
  assert.match(desktop,/body\.manager-pro #tab-admin/);
  assert.match(desktop,/flex-direction:row/);
  assert.match(desktop,/repeat\(auto-fit,minmax\(min\(100%,300px\),1fr\)\)/);
  assert.match(desktop,/width:min\(720px,94vw\)/);
  assert.match(desktop,/\.team-edit-dialog\{width:min\(650px/);
  assert.match(desktop,/overflow-x:hidden/);
  assert.match(desktop,/overflow-wrap:anywhere/);
  assert.match(css,/@media\(max-width:680px\)/);
  assert.match(mobile,/admin-user-row[\s\S]*flex-direction:\s*column/);
  assert.match(mobile,/manager-user-toolbar[\s\S]*flex-direction:\s*column/);
  assert.match(mobile,/admin-team-list\{grid-template-columns:minmax\(0,1fr\)\}/);
  assert.match(mobile,/manager-user-dialog[\s\S]*team-edit-dialog\{width:calc\(100vw - 1\.25rem\)/);
  assert.match(mobile,/overflow-x:hidden/);
  assert.match(mobile,/max-width:100%/);
  const adminSub=sliceBetween(html,'id="adminSub"','</details>');
  assert.match(adminSub,/data-view="users"[^>]*>Uporabniki</);
  assert.match(adminSub,/data-view="teams"[^>]*>Ekipe</);
  const topNav=sliceBetween(html,'id="sideNav"','id="adminSub"');
  assert.doesNotMatch(topNav,/Ekipe|data-view="teams"/);
  const quick=sliceBetween(html,'class="quick-actions"','class="kpi-grid"');
  assert.doesNotMatch(quick,/Ekipe|data-go="teams"/);
  assert.equal((html.match(/data-view="teams"/g)||[]).length,1);
  assert.doesNotMatch(html,/onclick\s*=/);
  const users=read('web/manager-admin.js');
  const teams=read('web/team-admin.js');
  for(const source of [users,teams]){
    assert.match(source,/document\.createElement/);
    assert.match(source,/textContent/);
    assert.match(source,/addEventListener/);
  }
  assert.match(users,/function renderUsersAdmin\(/);
  assert.match(users,/roleTvZaslon/);
  assert.match(users,/const known=\[[^\]]*'TV'/);
  assert.doesNotMatch(users,/Ponastavi 2FA|admReset2fa|roleTV/);
  assert.match(teams,/window\.loadAdminTeams=/);
  assert.match(teams,/window\.openTeamEditor=/);
});

test('admin scripts do not assign innerHTML and Evidenca has no admin workspace',()=>{
  for(const file of ['web/manager-admin.js','web/team-admin.js']){
    const source=read(file);
    assert.doesNotMatch(source,/\.innerHTML\s*=/,file);
    assert.doesNotMatch(source,/insertAdjacentHTML/,file);
    assert.doesNotMatch(source,/onclick\s*=\s*["'`]/,file);
  }
  const index=read('web/index.html');
  assert.doesNotMatch(index,/#tab-admin|#adminTeamList/);
  assert.doesNotMatch(index,/id="tab-admin"|id="adminTeamList"/);
});

function createNode(tag){
  const classes=[];
  const node={
    tag,children:[],attrs:{},style:{},value:'',type:'',checked:false,disabled:false,hidden:false,readOnly:false,listeners:{},_text:'',
    setAttribute(name,value){this.attrs[name]=String(value);},
    getAttribute(name){return this.attrs[name];},
    removeAttribute(name){delete this.attrs[name];},
    appendChild(child){this.children.push(child);return child;},
    append(...children){children.forEach(child=>this.appendChild(child));},
    addEventListener(type,fn){(this.listeners[type]||=[]).push(fn);},
    focus(){this.focused=true;},
    showModal(){this.open=true;},
    close(){this.open=false;},
    click(){return Promise.all((this.listeners.click||[]).map(fn=>fn({target:this,preventDefault(){}})));},
    querySelectorAll(selector){
      const found=[];
      const visit=child=>{
        const input=child.tag==='input';
        const checked=selector.includes(':checked');
        const enabled=selector.includes(':not(:disabled)');
        if((!selector.includes('input')||input)&&(!checked||child.checked)&&(!enabled||!child.disabled)){
          if(input&&(checked||selector==='input'))found.push(child);
        }
        child.children.forEach(visit);
      };
      this.children.forEach(visit);
      return found;
    }
  };
  node.classList={
    add(...names){for(const name of names)if(name&&!classes.includes(name))classes.push(name);},
    remove(...names){for(let i=classes.length-1;i>=0;i-=1)if(names.includes(classes[i]))classes.splice(i,1);},
    toggle(name,force){const has=classes.includes(name);const on=force===undefined?!has:!!force;if(on)this.add(name);else this.remove(name);return on;},
    contains(name){return classes.includes(name);}
  };
  Object.defineProperty(node,'className',{
    get(){return classes.join(' ');},
    set(value){classes.splice(0,classes.length,...String(value||'').split(/\s+/).filter(Boolean));}
  });
  Object.defineProperty(node,'textContent',{
    get(){return node._text;},
    set(value){node._text=String(value??'');node.children.length=0;}
  });
  Object.defineProperty(node,'innerHTML',{
    get(){return serialize(node);},
    set(){throw new Error('innerHTML assignment is forbidden');}
  });
  return node;
}
function escapeText(value){return String(value).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));}
function serialize(node){
  const attrs=Object.entries(node.attrs).map(([name,value])=>' '+name+'="'+escapeText(value)+'"').join('');
  const cls=node.className?' class="'+escapeText(node.className)+'"':'';
  return '<'+node.tag+cls+attrs+'>'+node.children.map(serialize).join('')+escapeText(node._text||'')+'</'+node.tag+'>';
}
function walk(node,fn){fn(node);for(const child of node.children||[])walk(child,fn);}
function byClass(node,className){
  const found=[];
  walk(node,item=>{if(String(item.className||'').split(/\s+/).includes(className))found.push(item);});
  return found;
}
function texts(node){const out=[];walk(node,item=>{if(item._text)out.push(item._text);});return out;}
function byText(node,tag,text){
  const found=[];
  walk(node,item=>{if(item.tag===tag&&texts(item).some(value=>value.includes(text)))found.push(item);});
  return found;
}

function boot(){
  const elements={};
  const documentListeners={};
  const document={
    getElementById(id){return elements[id]||(elements[id]=createNode(id));},
    createElement(tag){return createNode(tag);},
    addEventListener(type,fn){(documentListeners[type]||=[]).push(fn);}
  };
  const sandbox={
    document,console,alert(){},
    localStorage:{getItem(){return null;}},
    __teams:[],__calls:[],__confirm:true,__confirms:[],
    confirm(message){sandbox.__confirms.push(message);return sandbox.__confirm;}
  };
  sandbox.__fetch=async(url,options={})=>{
    const call={url,method:options.method||'GET',body:options.body};
    sandbox.__calls.push(call);
    if(call.method==='GET'&&url==='/teams')return sandbox.__teams.map(team=>({...team,members:[...team.members],projectIds:[...team.projectIds]}));
    if(call.method==='PUT'||call.method==='POST'||call.method==='DELETE')return {};
    throw new Error('unexpected '+url);
  };
  sandbox.HTSaveGuard={wrap(fn){return fn;}};
  sandbox.window=sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read('web/manager-admin.js')+'\n'+read('web/team-admin.js'),sandbox);
  vm.runInContext(`fetchJSON=async(url,options)=>globalThis.__fetch(url,options||{});managerUser={roles:['CEO'],email:'ceo@example.test'};usersDir=globalThis.__users;projects=globalThis.__projects;`,sandbox);
  for(const fn of documentListeners.DOMContentLoaded||[])fn();
  return {sandbox,elements};
}

test('users and teams render hostile names as text and keep add, edit and delete',async()=>{
  const {sandbox,elements}=boot();
  sandbox.__users={
    'lead@example.test':{name:PAYLOAD,roles:['vodja','TV','TV zaslon']},
    'ana@example.test':{name:'Ana',roles:['zaposlen']},
    'busy@example.test':{name:'Boris',roles:['zaposlen']},
    'vera@example.test':{name:'Vera',roles:['vodja']},
    'fina@example.test':{name:'Fina',roles:['racunovodja'],finance2faResetRequestedAt:'2026-01-01'},
    'olga@example.test':{name:'Olga',roles:['Owner'],disabled:true}
  };
  sandbox.__projects=[{id:'p1',name:PAYLOAD},{id:'p2',name:'Sklad'}];
  sandbox.__teams=[
    {id:'t1',name:PAYLOAD,leaderEmail:'lead@example.test',members:['lead@example.test','ana@example.test'],projectIds:['p1']},
    {id:PAYLOAD,name:'Kartica',leaderEmail:'vera@example.test',members:['vera@example.test','busy@example.test'],projectIds:[]}
  ];
  vm.runInContext('usersDir=globalThis.__users;projects=globalThis.__projects;',sandbox);
  vm.runInContext('renderUsersAdmin()',sandbox);
  const list=elements.admUserList;
  assert.ok(texts(list).includes(PAYLOAD));
  assert.match(list.innerHTML,new RegExp(ESCAPED.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
  assert.doesNotMatch(list.innerHTML,/<img src=x onerror=alert\(1\)>/);
  walk(list,node=>{
    assert.notEqual(node.tag,'img');
    assert.notEqual(node.tag,'script');
    assert.equal(node.attrs.onclick,undefined);
    assert.equal(node.attrs.onerror,undefined);
  });
  const names=texts(list);
  assert.ok(names.indexOf('Ana')<names.indexOf('Boris'));
  assert.equal(texts(list).some(value=>value.includes('Ponastavi 2FA')),false);
  assert.ok(texts(list).includes('Onemogočen račun'));
  const plain=byText(list,'li','Ana')[0];
  const fina=byText(list,'li','Fina')[0];
  assert.equal(byText(fina,'button','Ponastavi 2FA').length,0);
  sandbox.__confirm=false;
  await byText(plain,'button','Izbriši')[0].click();
  assert.match(sandbox.__confirms.at(-1),/ana@example\.test/);
  assert.equal(sandbox.__calls.some(call=>call.method==='DELETE'),false);
  const veraRow=byText(list,'li','Vera')[0];
  byText(veraRow,'button','Uredi')[0].click();
  assert.equal(elements.admEditorTitle.textContent,'Uredi uporabnika');
  assert.equal(elements.admUserEmail.value,'vera@example.test');
  assert.equal(elements.roleTvZaslon.checked,false);
  assert.equal(elements.admUserDialog.open,true);
  byText(byText(list,'li',PAYLOAD)[0],'button','Uredi')[0].click();
  assert.equal(elements.admUserEmail.value,'lead@example.test');
  assert.equal(elements.roleTvZaslon.checked,true);
  assert.equal(elements.admUserName.value,PAYLOAD);
  elements.admNewUser.onclick();
  assert.equal(elements.admEditorTitle.textContent,'Dodaj uporabnika');
  assert.equal(elements.admUserEmail.readOnly,false);
  assert.equal(elements.roleTvZaslon.checked,false);
  elements.admUserSearch.value='onerror';
  elements.admUserSearch.listeners.input.forEach(fn=>fn());
  assert.ok(texts(elements.admUserList).includes(PAYLOAD));
  assert.equal(texts(elements.admUserList).includes('Ana'),false);
  elements.admUserSearch.value='ni-zadetka';
  vm.runInContext('renderUsersAdmin()',sandbox);
  assert.ok(texts(elements.admUserList).includes('Ni uporabnikov.'));

  sandbox.__confirm=false;
  sandbox.__confirms.length=0;
  await vm.runInContext('loadAdminTeams()',sandbox);
  const teams=elements.adminTeamList;
  assert.ok(texts(teams).includes(PAYLOAD));
  assert.match(teams.innerHTML,new RegExp(ESCAPED.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
  assert.doesNotMatch(teams.innerHTML,/<img src=x onerror=alert\(1\)>/);
  walk(teams,node=>{
    assert.notEqual(node.tag,'img');
    assert.notEqual(node.tag,'script');
    assert.equal(node.attrs.onclick,undefined);
  });
  assert.ok(texts(teams).some(value=>value.includes('2 člana')));
  assert.ok(texts(teams).some(value=>value.includes('Brez dodeljenih projektov')));
  const hostile=byText(teams,'article','Kartica')[0];
  sandbox.__confirm=true;
  await byText(hostile,'button','Izbriši')[0].click();
  assert.equal(sandbox.__calls.find(call=>call.method==='DELETE').url,'/teams/'+encodeURIComponent(PAYLOAD));
  sandbox.__confirm=false;
  byText(byText(teams,'article',PAYLOAD)[0],'button','Uredi')[0].click();
  assert.equal(elements.teamEditDialog.open,true);
  assert.equal(elements.teamEditTitle.textContent,'Uredi ekipo');
  assert.equal(elements.teamEditName.value,PAYLOAD);
  assert.equal(elements.teamEditName.focused,true);
  const leaderTexts=texts(elements.teamEditLeader);
  assert.ok(leaderTexts.includes(PAYLOAD));
  assert.equal(elements.teamEditLeader.value,'lead@example.test');
  assert.equal(leaderTexts.includes('Vera'),false);
  const memberInputs=elements.teamEditMembers.querySelectorAll('input:checked:not(:disabled)');
  assert.deepEqual(memberInputs.map(input=>input.value).sort(),['ana@example.test','lead@example.test']);
  const busy=elements.teamEditMembers.querySelectorAll('input');
  const busyInput=busy.find(input=>input.value==='busy@example.test');
  assert.equal(busyInput.disabled,true);
  assert.equal(busyInput.checked,false);
  const projectInputs=elements.teamEditProjects.querySelectorAll('input');
  assert.equal(projectInputs.find(input=>input.value==='p1').checked,true);
  assert.equal(texts(elements.teamEditProjects).includes(PAYLOAD),true);
  assert.equal(projectInputs.find(input=>input.value==='p2').checked,false);
  await elements.teamEditForm.listeners.submit[0]({preventDefault(){}});
  const saved=sandbox.__calls.find(call=>call.method==='PUT');
  assert.equal(saved.url,'/teams/t1');
  assert.equal(saved.body.name,PAYLOAD);
  assert.equal(saved.body.leaderEmail,'lead@example.test');
  assert.deepEqual(Array.from(saved.body.members,String).sort(),['ana@example.test','lead@example.test']);
  assert.deepEqual(Array.from(saved.body.projectIds,String),['p1']);
  assert.equal(elements.teamEditDialog.open,false);
  assert.equal(elements.teamEditSave.textContent,'Shrani ekipo');
  elements.adminAddTeam.click();
  assert.equal(elements.teamEditTitle.textContent,'Dodaj ekipo');
  assert.equal(elements.teamEditName.value,'');
  sandbox.__teams=[];
  await vm.runInContext('loadAdminTeams()',sandbox);
  assert.ok(texts(elements.adminTeamList).includes('Ni ekip. Dodaj prvo ekipo in ji dodeli projekte.'));
  sandbox.__fetch=async()=>{throw new Error(PAYLOAD);};
  vm.runInContext('fetchJSON=async()=>globalThis.__fetch()',sandbox);
  await assert.rejects(vm.runInContext('loadAdminTeams()',sandbox),error=>error.message===PAYLOAD);
  assert.equal(elements.adminTeamList.textContent,'Ekip ni mogoče naložiti: '+PAYLOAD);
  assert.equal(elements.adminTeamList.children.length,0);
});

test('user names stay visible and admin icons keep spacing without innerHTML',()=>{
  const users=read('web/manager-admin.js');
  const css=read('web/control.css');
  const day=read('web/day-theme.css');
  const render=sliceBetween(users,'function renderUsersAdmin(){','function admEditUser');
  assert.doesNotMatch(users,/\.innerHTML\s*=/);
  assert.doesNotMatch(users,/insertAdjacentHTML/);
  assert.match(render,/node\('strong','admin-user-title',u\.name\|\|email\)/);
  assert.match(render,/node\('span','admin-user-email',email\)/);
  assert.doesNotMatch(render,/•|node\('span',null,u\.name/);
  assert.match(day,/#tab-admin \.admin-user-name>span:first-of-type\{display:none\}/);
  assert.match(css,/body\.manager-pro #tab-admin \.admin-user-name\{[^}]*display:\s*block/);
  assert.match(css,/body\.manager-pro #tab-admin \.admin-user-title\{[^}]*display:\s*inline[^}]*font-weight:\s*600[^}]*color:\s*var\(--text\)/);
  assert.match(css,/body\.manager-pro #tab-admin \.admin-user-email\{[^}]*display:\s*block[^}]*font-size:\s*\.8rem[^}]*color:\s*var\(--muted\)[^}]*margin-top:\s*\.2rem/);
  assert.match(css,/body\.manager-pro #tab-admin \.admin-user-name>span:first-of-type\{[^}]*display:\s*block/);
  assert.match(css,/body\.manager-pro #tab-admin \.admin-user-name>span:last-of-type\{[^}]*display:\s*block/);
  assert.match(css,/\.manager-admin h2>i,\s*\.manager-admin \.admin-user-name>i\{[^}]*margin-right:\s*\.5rem[^}]*color:\s*var\(--primary\)/);

  const {sandbox,elements}=boot();
  sandbox.__users={
    'ana@example.test':{name:'Ana Novak',roles:['zaposlen']},
    'blank@example.test':{name:'',roles:['vodja']}
  };
  vm.runInContext('usersDir=globalThis.__users;',sandbox);
  vm.runInContext('renderUsersAdmin()',sandbox);
  const ana=byClass(byText(elements.admUserList,'li','Ana Novak')[0],'admin-user-name')[0];
  const title=ana.children.find(child=>child.tag==='strong');
  const spans=ana.children.filter(child=>child.tag==='span');
  assert.equal(title.className,'admin-user-title');
  assert.equal(title.textContent,'Ana Novak');
  assert.notEqual(title.tag,'span');
  assert.equal(spans.length,1);
  assert.equal(spans[0].className,'admin-user-email');
  assert.equal(spans[0].textContent,'ana@example.test');
  assert.equal(ana.children[0].tag,'i');
  assert.match(ana.children[0].className,/fa-user/);
  assert.equal(texts(ana).includes('•'),false);
  assert.ok(texts(ana).indexOf('Ana Novak')<texts(ana).indexOf('ana@example.test'));
  const blank=byClass(byText(elements.admUserList,'li','blank@example.test')[0],'admin-user-title')[0];
  assert.equal(blank.tag,'strong');
  assert.equal(blank.textContent,'blank@example.test');
  const blankEmail=byClass(byText(elements.admUserList,'li','blank@example.test')[0],'admin-user-email')[0];
  assert.equal(blankEmail.tag,'span');
  assert.equal(blankEmail.textContent,'blank@example.test');
});
