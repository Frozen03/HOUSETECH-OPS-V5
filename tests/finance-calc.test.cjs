'use strict';
const issueFields=require('./legal-issue-fixture.cjs');
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawn} = require('child_process');
const jwt = require('jsonwebtoken');

const root = path.resolve(__dirname, '..');
const modulePath = path.join(root, 'web/finance-calc.js');

function extractFunction(src, signature) {
  const start = src.indexOf(signature);
  if (start < 0) throw new Error('Missing ' + signature);
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error('Unclosed ' + signature);
}

function lineWith(src, needle) {
  const line = src.split('\n').find(entry => entry.includes(needle));
  if (!line) throw new Error('Missing source line ' + needle);
  return line.trim();
}

// Runs the formulas still written in the original files. Used only until web/finance-calc.js exists.
function loadFromSource() {
  const finance = fs.readFileSync(path.join(root, 'web/finance.js'), 'utf8');
  const preview = fs.readFileSync(path.join(root, 'web/docflow/document-preview.js'), 'utf8');
  const server = fs.readFileSync(path.join(root, 'server/server.js'), 'utf8');
  const routes = fs.readFileSync(path.join(root, 'server/v5-routes.js'), 'utf8');
  const browser = new Function(`${extractFunction(finance, 'const toNum = (v) =>')}
${extractFunction(finance, 'function recalcItem(row)')}
${extractFunction(finance, 'function calcTotals(items=state.items)')}
return {browserLine:recalcItem, browserTotals:calcTotals};`)();
  const previewLine = new Function(`${extractFunction(preview, 'const toNum = (v) =>')}
${extractFunction(preview, 'function calc(row)')}
return calc;`)();
  const issuedDocumentTotals = new Function('items', `const d={items};
${lineWith(server, 'const sums=d.items.reduce')}
${lineWith(server, 'd.totals=Object.fromEntries')}
return d.totals;`);
  const createDocumentTotals = new Function('rows', `${lineWith(routes, 'const totals=rows.reduce')}
return totals;`);
  return {browserLine:browser.browserLine, browserTotals:browser.browserTotals, previewLine, issuedDocumentTotals, createDocumentTotals, createDocumentLineDiscount:() => 0};
}

function loadCalc() {
  if (fs.existsSync(modulePath)) return require(modulePath);
  return loadFromSource();
}

const calc = loadCalc();
const money = value => new Intl.NumberFormat('sl-SI', {style:'currency', currency:'EUR'}).format(value);
const eur = value => new Intl.NumberFormat('sl-SI', {minimumFractionDigits:2, maximumFractionDigits:2}).format(value);
const line = (qty, price, vat, discount = 0, extra = {}) => ({qty, price, vat, discount, ...extra});
function payable(totals){return {net:totals.net, vat:totals.vat, gross:totals.gross};}

test('browser and preview: normal line, decimals, discount, mixed rates, zeros', () => {
  assert.deepEqual(calc.browserLine(line(2, 50, 22)), {net:100, vat:22, gross:122});
  assert.equal(calc.previewLine(line(2, 50, 22)).base, 100);
  assert.deepEqual(
    (({net, vat, gross}) => ({net, vat, gross}))(calc.previewLine(line(2, 50, 22))),
    {net:100, vat:22, gross:122}
  );

  assert.deepEqual(calc.browserLine(line(2.5, 12.4, 9.5)), {net:31, vat:2.945, gross:33.945});
  assert.equal(calc.previewLine(line(2.5, 12.4, 9.5)).base, 31);

  assert.deepEqual(calc.browserLine(line(4, 25, 22, 10)), {net:90, vat:19.8, gross:109.8});
  assert.deepEqual(calc.browserLine(line(3, 10, 22, 33.33)), {
    net:20.000999999999998,
    vat:4.400219999999999,
    gross:24.401219999999995
  });

  const mixed = [
    line(1, 100, 22),
    line(2, 40, 9.5),
    line(1, 10, 0)
  ];
  assert.deepEqual(calc.browserTotals(mixed), {net:190, vat:29.6, gross:219.6});
  assert.deepEqual(calc.browserLine(line(0, 10, 22)), {net:0, vat:0, gross:0});
  assert.deepEqual(calc.browserLine(line(5, 0, 22)), {net:0, vat:0, gross:0});
  assert.deepEqual(calc.browserLine(line(1, 20, 0)), {net:20, vat:0, gross:20});
  assert.deepEqual(calc.browserLine(line(1, 15, 22, 100)), {net:0, vat:0, gross:0});
  assert.deepEqual(calc.browserTotals([]), {net:0, vat:0, gross:0});
  assert.deepEqual(payable(calc.issuedDocumentTotals([])), {net:0, vat:0, gross:0});
  assert.deepEqual(payable(calc.createDocumentTotals([])), {net:0, vat:0, gross:0});
});

test('advanceDeduction keeps a negative net; other browser lines floor at zero', () => {
  assert.deepEqual(calc.browserLine(line(1, -40, 22, 0, {advanceDeduction:true})), {net:-40, vat:-8.8, gross:-48.8});
  assert.deepEqual(calc.previewLine(line(1, -40, 22, 0, {advanceDeduction:true})), {base:-40, net:-40, vat:-8.8, gross:-48.8});
  assert.deepEqual(calc.browserLine(line(1, -40, 22)), {net:0, vat:0, gross:0});
  assert.deepEqual(calc.browserLine(line(1, 20, 22, 150, {advanceDeduction:true})), {net:-10, vat:-2.2, gross:-12.2});
  assert.deepEqual(calc.browserLine(line(1, 20, 22, 150)), {net:0, vat:0, gross:0});
  assert.deepEqual(calc.browserLine(line(1, -0.105, 22, 0, {advanceDeduction:true})), {net:-0.105, vat:-0.0231, gross:-0.1281});
  assert.deepEqual(payable(calc.issuedDocumentTotals([line(1, -0.105, 22, 0, {advanceDeduction:true})])), {net:-0.11, vat:-0.02, gross:-0.13});
  assert.throws(() => calc.issuedDocumentTotals([line(1, -40, 22)]), /Neveljavna postavka dokumenta\./);
});

test('0.105 EUR at 22% differs by path, and 1.005 rounds to 1.01 in issued totals', () => {
  const three = [line(1, 0.105, 22), line(1, 0.105, 22), line(1, 0.105, 22)];
  const raw = calc.browserTotals(three);
  assert.deepEqual(raw, {net:0.315, vat:0.0693, gross:0.3843});
  assert.deepEqual(calc.browserTotals([line(3, 0.105, 22)]), {net:0.315, vat:0.0693, gross:0.3843});
  assert.equal(money(0.315), '0,32\u00a0€');
  assert.equal(money(0.0693), '0,07\u00a0€');
  assert.equal(money(0.3843), '0,38\u00a0€');
  assert.equal(money(raw.gross), '0,38\u00a0€');
  assert.equal(eur(0.3843), '0,38');
  assert.deepEqual(payable(calc.issuedDocumentTotals(three)), {net:0.33, vat:0.07, gross:0.40});
  assert.deepEqual(payable(calc.createDocumentTotals(three)), {net:0.33, vat:0.07, gross:0.40});
  assert.deepEqual(payable(calc.issuedDocumentTotals([line(3, 0.105, 22)])), {net:0.32, vat:0.07, gross:0.39});
  assert.deepEqual(payable(calc.createDocumentTotals([line(3, 0.105, 22)])), {net:0.32, vat:0.07, gross:0.39});

  assert.equal(Math.round(1.005 * 100) / 100, 1);
  assert.equal(1.005 * 100, 100.49999999999999);
  assert.deepEqual(calc.browserLine(line(1, 1.005, 22)), {net:1.005, vat:0.2211, gross:1.2261});
  assert.deepEqual(payable(calc.issuedDocumentTotals([line(1, 1.005, 22)])), {net:1.01, vat:0.22, gross:1.23});
  assert.deepEqual(payable(calc.createDocumentTotals([line(1, 1.005, 22)])), {net:1.01, vat:0.22, gross:1.23});
  assert.deepEqual(payable(calc.issuedDocumentTotals([line(1, 0.005, 0)])), {net:0.01, vat:0, gross:0.01});
  assert.equal(10.005 * 100, 1000.5000000000001);
  assert.deepEqual(calc.browserLine(line(1, 10.005, 22)), {net:10.005, vat:2.2011000000000003, gross:12.206100000000001});
  assert.deepEqual(payable(calc.issuedDocumentTotals([line(1, 10.005, 22)])), {net:10.01, vat:2.2, gross:12.21});
  assert.deepEqual(calc.browserLine(line(0.5, 0.1, 22)), {net:0.05, vat:0.011000000000000001, gross:0.061000000000000006});
  assert.deepEqual(payable(calc.issuedDocumentTotals([line(0.5, 0.1, 22)])), {net:0.05, vat:0.01, gross:0.06});
});

test('issued PUT rounds each discounted line; createDocument ignores discount and forces 0', () => {
  assert.deepEqual(payable(calc.issuedDocumentTotals([line(3, 10, 22, 33.33)])), {net:20, vat:4.4, gross:24.4});
  assert.deepEqual(payable(calc.createDocumentTotals([line(3, 10, 22, 33.33)])), {net:30, vat:6.6, gross:36.6});
  assert.equal(calc.createDocumentLineDiscount(), 0);
  const row = line(3, 10, 22, 33.33);
  calc.createDocumentTotals([row]);
  assert.equal(row.discount, 33.33);
  assert.throws(() => calc.issuedDocumentTotals([line(0, 10, 22)]), /Neveljavna postavka dokumenta\./);
  assert.throws(() => calc.issuedDocumentTotals([line(1, 10, 22, 101)]), /Neveljavna postavka dokumenta\./);
  assert.throws(() => calc.issuedDocumentTotals([line(1, 10, 22, -1)]), /Neveljavna postavka dokumenta\./);
  assert.deepEqual(payable(calc.issuedDocumentTotals([line(1, -5, 22, 0, {advanceDeduction:true})])), {net:-5, vat:-1.1, gross:-6.1});
});

test('browser and preview parse different numeric strings; server VAT rate is not parsed as sl-SI', () => {
  assert.deepEqual(calc.browserLine(line(1, '1.234,5', 0)), {net:1234.5, vat:0, gross:1234.5});
  assert.deepEqual(calc.previewLine(line(1, '1.234,5', 0)), {base:0, net:0, vat:0, gross:0});
  assert.deepEqual(calc.browserLine(line(1, '1 234,5', 0)), {net:1234.5, vat:0, gross:1234.5});
  assert.deepEqual(calc.previewLine(line(1, '1 234,5', 0)), {base:0, net:0, vat:0, gross:0});
  assert.deepEqual(calc.browserLine(line('2', '10,5', '22')), {net:21, vat:4.62, gross:25.62});
  assert.deepEqual(calc.previewLine(line('2', '10,5', '22')), {base:21, net:21, vat:4.62, gross:25.62});
  assert.equal(calc.browserLine(line(1, 10, '22,5')).vat, 2.25);
  assert.equal(Number.isNaN(calc.issuedDocumentTotals([line(1, 10, '22,5')]).vat), true);
});

test('classic browser script receives HTFinanceCalc without a module loader', () => {
  if (!fs.existsSync(modulePath)) return;
  const vm = require('node:vm');
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(modulePath, 'utf8'), sandbox);
  assert.equal(sandbox.HTFinanceCalc.browserLine({qty:2, price:50, discount:0, vat:22}).gross, 122);
  const issued = sandbox.HTFinanceCalc.issuedDocumentTotals([{qty:3, price:0.105, discount:0, vat:22}]);
  assert.equal(issued.net, 0.32);
  assert.equal(issued.vat, 0.07);
  assert.equal(issued.gross, 0.39);
});

test('PDF line math stays in finance-pdf.js; advance footer totals use finance-calc', () => {
  const pdf = fs.readFileSync(path.join(root, 'server/finance-pdf.js'), 'utf8');
  assert.match(pdf, /function pdfLineNet/);
  assert.match(pdf, /Number\(i\.qty\)\*Number\(i\.price\)\*\(1-Number\(i\.discount\|\|0\)\/100\)/);
  assert.match(pdf, /require\('\.\.\/web\/finance-calc'\)/);
  assert.match(pdf, /calc\.documentTotals\(lines\)/);
  assert.equal(pdf.includes('browserLine'), false);
  assert.equal(pdf.includes('issuedDocumentTotals'), false);
});

test('call sites keep the path that was there before the move', () => {
  const finance = fs.readFileSync(path.join(root, 'web/finance.js'), 'utf8');
  const preview = fs.readFileSync(path.join(root, 'web/docflow/document-preview.js'), 'utf8');
  const server = fs.readFileSync(path.join(root, 'server/server.js'), 'utf8');
  const routes = fs.readFileSync(path.join(root, 'server/v5-routes.js'), 'utf8');
  const createBody = routes.slice(routes.indexOf('async function createDocument'), routes.indexOf("router.post('/pzi/:id/document'"));
  assert.match(finance, /function calcTotals\(items=state\.items\)/);
  assert.match(server, /String\(d\.status\|\|''\)\.toLowerCase\(\)!=='osnutek'/);
  assert.match(server, /if\(!lockedFiscal\(old\)[\s\S]*Object\.assign\(d,structuredClone\(old\)\)/);
  if (!fs.existsSync(modulePath)) {
    assert.match(finance, /const base = toNum\(row\.qty\) \* toNum\(row\.price\)/);
    assert.match(preview, /const base = toNum\(row\.qty\) \* toNum\(row\.price\)/);
    assert.match(server, /Math\.round\(Number\(i\.qty\)\*Number\(i\.price\)\*\(1-Number\(i\.discount\|\|0\)\/100\)\*100\)\/100/);
    assert.match(createBody, /discount:0/);
    assert.match(createBody, /Math\.round\(i\.qty\*i\.price\*100\)\/100/);
  } else {
    assert.match(finance, /HTFinanceCalc\.browserLine\(row\)/);
    assert.match(finance, /HTFinanceCalc\.browserTotals\(items\)/);
    assert.match(preview, /HTFinanceCalc\.previewLine\(row\)/);
    assert.equal(/\beval\s*\(/.test(finance), false);
    assert.equal(/\beval\s*\(/.test(preview), false);
    assert.equal(finance.includes(".open('GET'"), false);
    assert.equal(preview.includes('XMLHttpRequest'), false);
    const financeHtml = fs.readFileSync(path.join(root, 'web/Finance.html'), 'utf8').replace(/(\.js)\?v=[^"]+/g,'$1');
    const previewHtml = fs.readFileSync(path.join(root, 'web/docflow/document-preview.html'), 'utf8').replace(/(\.js)\?v=[^"]+/g,'$1');
    const financeCalcTag = financeHtml.indexOf('<script src="./finance-calc.js"></script>');
    const financeJsTag = financeHtml.indexOf('<script src="./finance.js"></script>');
    assert.ok(financeCalcTag !== -1 && financeCalcTag < financeJsTag);
    const previewCalcTag = previewHtml.indexOf('<script src="../finance-calc.js"></script>');
    const previewJsTag = previewHtml.indexOf('<script src="./document-preview.js"></script>');
    assert.ok(previewCalcTag !== -1 && previewCalcTag < previewJsTag);
    for(const [html,main] of [[financeHtml,financeJsTag],[previewHtml,previewJsTag]]){
      const sessionTag=html.indexOf('app-session.js"');
      assert.ok(sessionTag>=0 && sessionTag<main);
    }
    assert.match(server, /issuedDocumentTotals\(d\.items\)/);
    assert.equal(server.includes('Math.round(Number(i.qty)*Number(i.price)'), false);
    assert.match(createBody, /createDocumentLineDiscount\(\)/);
    assert.match(createBody, /createDocumentTotals\(rows\)/);
    assert.equal(createBody.includes('Math.round(i.qty*i.price*100)'), false);
  }
});

// Verbatim pre-move formulas. Golden amounts in the tests above are literals.
// This copy is only the old-vs-new comparison, so a move cannot change a result the literals did not list.
function preMoveFormulas() {
  return new Function(`
    function browserToNum(v) {
      let x=String(v ?? "").trim().replace(/\\s/g,""); if(x.includes(",")){ x=x.replace(/\\./g,"").replace(",", "."); } const n = Number(x);
      return Number.isFinite(n) ? n : 0;
    }
    function previewToNum(v) { const n = Number(String(v ?? "").replace(",", ".")); return Number.isFinite(n) ? n : 0; }
    function browserLine(row){
      const base = browserToNum(row.qty) * browserToNum(row.price);
      const discounted=base-base*browserToNum(row.discount)/100;
      const net=row.advanceDeduction?discounted:Math.max(0,discounted);
      const vat = net * browserToNum(row.vat) / 100;
      return { net, vat, gross: net + vat };
    }
    function browserTotals(items){
      return items.reduce((acc,row)=>{ const r = browserLine(row); acc.net += r.net; acc.vat += r.vat; acc.gross += r.gross; return acc; }, { net:0, vat:0, gross:0 });
    }
    function previewLine(row){
      const base = previewToNum(row.qty) * previewToNum(row.price);
      const discounted=base-base*previewToNum(row.discount)/100;
      const net=row.advanceDeduction?discounted:Math.max(0,discounted);
      const vat = net * previewToNum(row.vat) / 100;
      return { base, net, vat, gross:net+vat };
    }
    function issuedDocumentTotals(items){
      const sums=items.reduce((t,i)=>{const net=Math.round(Number(i.qty)*Number(i.price)*(1-Number(i.discount||0)/100)*100)/100;if(!Number.isFinite(net)||Number(i.qty)<=0||(Number(i.price)<0&&!i.advanceDeduction)||Number(i.discount||0)<0||Number(i.discount||0)>100)throw new Error('Neveljavna postavka dokumenta.');const vat=Math.round(net*i.vat)/100;return {net:t.net+net,vat:t.vat+vat,gross:t.gross+net+vat};},{net:0,vat:0,gross:0});
      return Object.fromEntries(Object.entries(sums).map(([k,v])=>[k,Math.round(v*100)/100]));
    }
    function createDocumentTotals(rows){
      const totals=rows.reduce((t,i)=>{const net=Math.round(i.qty*i.price*100)/100,vat=Math.round(net*i.vat)/100;t.net+=net;t.vat+=vat;t.gross+=net+vat;return t;},{net:0,vat:0,gross:0});Object.keys(totals).forEach(k=>totals[k]=Math.round(totals[k]*100)/100);
      return totals;
    }
    return {browserLine, browserTotals, previewLine, issuedDocumentTotals, createDocumentTotals};
  `)();
}

test('raw inputs keep legacy precision and monetary totals agree with a scaled integer reference', () => {
  function centsTotal({qty,price,vat,discount}, ignoreDiscount=false) {
    const product=Math.round(qty*10)*Math.round(price*1000)*(10000-(ignoreDiscount?0:Math.round(discount*100)));
    const net=Math.sign(product)*Math.round(Math.abs(product)/1000000);
    const tax=Math.sign(net)*Math.round(Math.abs(net)*Math.round(vat*10)/1000);
    return {net:net/100,vat:tax/100,gross:(net+tax)/100};
  }
  const reference = preMoveFormulas();
  const quantities = [0.5, 1, 2.5, 3];
  const prices = [0, 0.005, 0.105, 1.005, 10.005, 12.4, 50];
  const discounts = [0, 10, 33.33, 100];
  const rates = [0, 9.5, 22];
  for (const qty of quantities) for (const price of prices) for (const discount of discounts) for (const vat of rates) {
    const row = line(qty, price, vat, discount);
    assert.deepEqual(calc.browserLine(row), reference.browserLine(row));
    assert.deepEqual(calc.previewLine(row), reference.previewLine(row));
    assert.deepEqual(payable(calc.issuedDocumentTotals([row])), centsTotal(row));
    assert.deepEqual(payable(calc.createDocumentTotals([row])), centsTotal(row,true));
  }
  const advance = line(2, -0.105, 9.5, 0, {advanceDeduction:true});
  assert.deepEqual(calc.browserLine(advance), reference.browserLine(advance));
  assert.deepEqual(payable(calc.issuedDocumentTotals([advance])), centsTotal(advance));
  assert.deepEqual(calc.browserTotals([line(1, 0.105, 22), line(1, 8, 9.5, 10)]), reference.browserTotals([line(1, 0.105, 22), line(1, 8, 9.5, 10)]));
  assert.deepEqual(calc.browserLine(line(1, '1.234,5', 22)), reference.browserLine(line(1, '1.234,5', 22)));
  assert.deepEqual(calc.previewLine(line(1, '1.234,5', 22)), reference.previewLine(line(1, '1.234,5', 22)));
});

test('draft PUT keeps client totals, issuing recalculates, an issued document keeps the stored amounts', {timeout:90000}, async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fin-001-'));
  const secret = 'synthetic-fin-001-secret-1234567890';
  const port = 18841;
  fs.writeFileSync(path.join(dataDir, 'users.json'), JSON.stringify({'owner@example.invalid':{roles:['Owner']}}));
  fs.writeFileSync(path.join(dataDir, 'finance_customers.json'), JSON.stringify([{id:'c1', name:'Test kupec', address:'Test 1', post:'1000 Test'}]));
  const env = {
    ...process.env,
    PORT:String(port),
    DATA_DIR:dataDir,
    DATA_BACKEND:'local-json',
    NODE_ENV:'test',
    RENDER:'false',
    JWT_SECRET:secret,
    FINANCE_REQUIRE_2FA:'false',
    V5_IMPORT_REFERENCE_CATALOG:'false',
    ONEDRIVE_CLIENT_ID:'',
    ONEDRIVE_CLIENT_SECRET:'',
    ONEDRIVE_REFRESH_TOKEN:'',
    ONEDRIVE_DRIVE_ID:'',
    GROQ_API_KEY:'',
    OPENAI_API_KEY:'',
    DATABASE_URL:''
  };
  const child = spawn(process.execPath, ['server/start.cjs'], {cwd:root, env, stdio:['ignore', 'pipe', 'pipe']});
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk; });
  child.stderr.on('data', chunk => { logs += chunk; });
  t.after(async () => {
    child.kill();
    await new Promise(resolve => child.exitCode !== null ? resolve() : child.once('exit', resolve));
    fs.rmSync(dataDir, {recursive:true, force:true});
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server startup timed out\n' + logs)), 25000);
    child.stdout.on('data', chunk => {
      if (String(chunk).includes('Server running')) { clearTimeout(timer); resolve(); }
    });
    child.once('exit', code => { clearTimeout(timer); reject(new Error('Server exited ' + code + '\n' + logs)); });
  });

  const token = jwt.sign({sub:'owner@example.invalid', scope:'access', ver:0}, secret, {expiresIn:'5m', algorithm:'HS256'});
  async function put(body) {
    const res = await fetch('http://127.0.0.1:' + port + '/finance/docs', {
      method:'PUT',
      headers:{Authorization:'Bearer ' + token, 'Content-Type':'application/json'},
      body:JSON.stringify(body)
    });
    const data = await res.json();
    return {status:res.status, data};
  }
  function stored() {
    return JSON.parse(fs.readFileSync(path.join(dataDir, 'finance_docs.json'), 'utf8'));
  }
  const three = [line(1, 0.105, 22), line(1, 0.105, 22), line(1, 0.105, 22)].map((row, index) => ({...row, id:'l' + index, desc:'Postavka', taxCategory:'goods'}));
  const draft = {
    ...issueFields('2026-11-01'),id:'doc-three', type:'invoice', status:'Osnutek', no:'TEST-1', date:'2026-11-01',
    customer:{id:'c1', name:'Test kupec',address:'Test'}, items:three,
    totals:{net:0.315, vat:0.0693, gross:0.3843},
    taxProfile:{issuerStatus:'regular-si', recipientStatus:'consumer', country:'SI'}
  };
  const savedDraft = await put([draft]);
  assert.equal(savedDraft.status, 200, JSON.stringify(savedDraft.data));
  assert.deepEqual(savedDraft.data.find(doc => doc.id === 'doc-three').totals, {net:0.315, vat:0.0693, gross:0.3843});
  assert.deepEqual(stored().find(doc => doc.id === 'doc-three').totals, {net:0.315, vat:0.0693, gross:0.3843});

  const issued = await put([{...draft, status:'Izdano', totals:{net:0, vat:0, gross:0}}]);
  assert.equal(issued.status, 200, JSON.stringify(issued.data));
  assert.deepEqual(payable(issued.data.find(doc => doc.id === 'doc-three').totals), {net:0.33, vat:0.07, gross:0.40});
  assert.equal(issued.data.find(doc => doc.id === 'doc-three').totals.reverseChargeVat, 0);
  assert.deepEqual(payable(stored().find(doc => doc.id === 'doc-three').totals), {net:0.33, vat:0.07, gross:0.40});

  const issuedStored = stored().find(doc => doc.id === 'doc-three');
  const kept = await put([{
    ...issuedStored,
    status:'Plačano',
    items:three.map(row => ({...row, price:999})),
    totals:{net:1, vat:1, gross:1}
  }]);
  assert.equal(kept.status, 200, JSON.stringify(kept.data));
  const keptDoc = stored().find(doc => doc.id === 'doc-three');
  assert.equal(keptDoc.status, 'Plačano');
  assert.deepEqual(payable(keptDoc.totals), {net:0.33, vat:0.07, gross:0.40});
  assert.ok(keptDoc.items.every(row => row.price === 0.105));

  const zeroDraft = {
    id:'doc-zero', type:'invoice', status:'Osnutek', no:'', date:'2026-11-01',
    items:[{id:'z', desc:'Prazno', qty:0, price:10, discount:0, vat:22, taxCategory:'goods'}],
    totals:{net:1, vat:2, gross:3}
  };
  const withZero = await put([keptDoc, zeroDraft]);
  assert.equal(withZero.status, 200, JSON.stringify(withZero.data));
  assert.deepEqual(stored().find(doc => doc.id === 'doc-zero').totals, {net:1, vat:2, gross:3});
  assert.deepEqual(payable(stored().find(doc => doc.id === 'doc-three').totals), {net:0.33, vat:0.07, gross:0.40});

  const one = {
    ...issueFields('2026-11-01'),id:'doc-one', type:'invoice', status:'Izdano', no:'TEST-2', date:'2026-11-01',
    customer:{id:'c1', name:'Test kupec',address:'Test'},
    items:[{id:'only', desc:'Tri', qty:3, price:0.105, discount:0, vat:22, taxCategory:'goods'}],
    totals:{net:0, vat:0, gross:0},
    taxProfile:{issuerStatus:'regular-si', recipientStatus:'consumer', country:'SI'}
  };
  const issuedOne = await put([stored().find(doc => doc.id === 'doc-three'), stored().find(doc => doc.id === 'doc-zero'), one]);
  assert.equal(issuedOne.status, 200, JSON.stringify(issuedOne.data));
  assert.deepEqual(payable(stored().find(doc => doc.id === 'doc-one').totals), {net:0.32, vat:0.07, gross:0.39});

  const rejected = await put([
    stored().find(doc => doc.id === 'doc-three'),
    stored().find(doc => doc.id === 'doc-zero'),
    stored().find(doc => doc.id === 'doc-one'),
    {...zeroDraft, id:'doc-bad', status:'Izdano', totals:{net:5, vat:5, gross:10}, taxProfile:{issuerStatus:'regular-si', recipientStatus:'consumer', country:'SI'}}
  ]);
  assert.equal(rejected.status, 400);
  assert.match(rejected.data.message, /Neveljavna postavka dokumenta/);
  assert.equal(stored().some(doc => doc.id === 'doc-bad'), false);

  async function quote(items) {
    const res = await fetch('http://127.0.0.1:' + port + '/finance/v5/quote-document', {
      method:'POST',
      headers:{Authorization:'Bearer ' + token, 'Content-Type':'application/json'},
      body:JSON.stringify({
        confirmed:true, type:'offer', customerId:'c1',
        taxProfile:{issuerStatus:'regular-si', recipientStatus:'consumer', country:'SI'},
        items
      })
    });
    const data = await res.json();
    return {status:res.status, data};
  }
  const createdThree = await quote([
    {description:'A', qty:1, price:0.105, uom:'kos', kind:'MATERIAL', taxCategory:'goods', discount:33.33},
    {description:'B', qty:1, price:0.105, uom:'kos', kind:'MATERIAL', taxCategory:'goods', discount:33.33},
    {description:'C', qty:1, price:0.105, uom:'kos', kind:'MATERIAL', taxCategory:'goods', discount:33.33}
  ]);
  assert.equal(createdThree.status, 200, JSON.stringify(createdThree.data));
  assert.equal(createdThree.data.status, 'Osnutek');
  assert.deepEqual(payable(createdThree.data.totals), {net:0.33, vat:0.07, gross:0.40});
  assert.ok(createdThree.data.items.every(row => row.discount === 0));
  const createdOne = await quote([{description:'Tri', qty:3, price:0.105, uom:'kos', kind:'MATERIAL', taxCategory:'goods', discount:50}]);
  assert.equal(createdOne.status, 200, JSON.stringify(createdOne.data));
  assert.equal(createdOne.data.status, 'Osnutek');
  assert.deepEqual(payable(createdOne.data.totals), {net:0.32, vat:0.07, gross:0.39});
  assert.equal(createdOne.data.items[0].discount, 0);
});

test('FIN-B1: a journal billed in one invoice is not offered again and cannot be issued twice', {timeout:90000}, async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fin-b1-'));
  const secret = 'synthetic-fin-b1-secret-1234567890';
  const port = 18842;
  fs.writeFileSync(path.join(dataDir, 'users.json'), JSON.stringify({'owner@example.invalid':{roles:['Owner']}}));
  fs.writeFileSync(path.join(dataDir, 'jobs.json'), JSON.stringify([
    {id:'j1', projectId:'p1', ts:Date.parse('2026-11-02T08:00:00Z'), hours:2},
    {id:'j2', projectId:'p1', ts:Date.parse('2026-11-03T08:00:00Z'), hours:3}
  ]));
  const env = {...process.env, PORT:String(port), DATA_DIR:dataDir, DATA_BACKEND:'local-json', NODE_ENV:'test', RENDER:'false', JWT_SECRET:secret,
    FINANCE_REQUIRE_2FA:'false', V5_IMPORT_REFERENCE_CATALOG:'false', ONEDRIVE_CLIENT_ID:'', ONEDRIVE_CLIENT_SECRET:'', ONEDRIVE_REFRESH_TOKEN:'',
    ONEDRIVE_DRIVE_ID:'', GROQ_API_KEY:'', OPENAI_API_KEY:'', DATABASE_URL:''};
  const child = spawn(process.execPath, ['server/start.cjs'], {cwd:root, env, stdio:['ignore', 'pipe', 'pipe']});
  let logs = '';
  child.stdout.on('data', chunk => { logs += chunk; });
  child.stderr.on('data', chunk => { logs += chunk; });
  t.after(async () => {
    child.kill();
    await new Promise(resolve => child.exitCode !== null ? resolve() : child.once('exit', resolve));
    fs.rmSync(dataDir, {recursive:true, force:true});
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server startup timed out\n' + logs)), 25000);
    child.stdout.on('data', chunk => { if (String(chunk).includes('Server running')) { clearTimeout(timer); resolve(); } });
    child.once('exit', code => { clearTimeout(timer); reject(new Error('Server exited ' + code + '\n' + logs)); });
  });
  const token = jwt.sign({sub:'owner@example.invalid', scope:'access', ver:0}, secret, {expiresIn:'5m', algorithm:'HS256'});
  const headers = {Authorization:'Bearer ' + token, 'Content-Type':'application/json'};
  const base = 'http://127.0.0.1:' + port;
  const unbilled = async () => (await (await fetch(base + '/finance/unbilled-jobs?projectId=p1', {headers})).json()).map(j => j.id).sort();
  async function put(body) {
    const res = await fetch(base + '/finance/docs', {method:'PUT', headers, body:JSON.stringify(body)});
    return {status:res.status, data:await res.json()};
  }
  const doc = (id, status, jobIds, extra = {}) => ({
    ...issueFields('2026-11-05'),id, type:'invoice', status, no:'', date:'2026-11-05', customer:{name:'Test kupec',address:'Test'}, sourceJobIds:jobIds,
    items:[{id:'i-' + id, desc:'Delo', qty:1, price:10, discount:0, vat:22, taxCategory:'service'}],
    totals:{net:10, vat:2.2, gross:12.2}, taxProfile:{issuerStatus:'regular-si', recipientStatus:'consumer', country:'SI'}, ...extra
  });

  assert.deepEqual(await unbilled(), ['j1', 'j2']);
  const a = doc('inv-a', 'Osnutek', ['j1']);
  assert.equal((await put([a])).status, 200);
  assert.deepEqual(await unbilled(), ['j2'], 'a journal in a draft invoice is no longer offered');

  const b = doc('inv-b', 'Osnutek', ['j1', 'j2']);
  assert.equal((await put([a, b])).status, 200, 'drafts may still overlap');
  const blocked = await put([a, {...b, status:'Izdano', no:'B-1'}]);
  assert.equal(blocked.status, 400);
  assert.match(blocked.data.error, /že obračunani/);

  const issuedA = await put([{...a, status:'Izdano', no:'A-1'}, {...b, sourceJobIds:['j2']}]);
  assert.equal(issuedA.status, 200, JSON.stringify(issuedA.data));
  assert.deepEqual(await unbilled(), []);
  const unbilledTrack = async track => (await (await fetch(base + '/finance/unbilled-jobs?projectId=p1&track=' + track, {headers})).json()).map(j => j.id).sort();
  assert.deepEqual(await unbilledTrack('internal'), ['j1', 'j2'], 'a journal on an issued invoice stays available on the internal track');

  const dup = await put([...issuedA.data.filter(d => d.id === 'inv-a'), {...b, status:'Izdano', no:'B-1', sourceJobIds:['j2', 'j2']}]);
  assert.equal(dup.status, 400);

  const cancelled = await put([...issuedA.data.map(d => d.id === 'inv-a' ? {...d, status:'Stornirano'} : d)]);
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.data));
  assert.deepEqual(await unbilled(), ['j1'], 'cancelling the invoice frees its journals');

  const reissued = await put([...cancelled.data, doc('inv-c', 'Izdano', ['j1'], {no:'C-1'})]);
  assert.equal(reissued.status, 200, JSON.stringify(reissued.data));
  assert.deepEqual(await unbilled(), [], 'the reissued customer invoice hides j1 on the invoice track');
  assert.deepEqual(await unbilledTrack('internal'), ['j1', 'j2'], 'the customer invoice does not consume the internal track');
  const issuedInternal = await put([...reissued.data, doc('int-a', 'Izdano', ['j1'], {type:'internal', no:'INT-1'})]);
  assert.equal(issuedInternal.status, 200, JSON.stringify(issuedInternal.data));
  assert.deepEqual(await unbilledTrack('internal'), ['j2']);
  assert.deepEqual(await unbilled(), []);
  const secondInternal = await put([...issuedInternal.data, doc('int-b', 'Izdano', ['j1'], {type:'internal', no:'INT-2'})]);
  assert.equal(secondInternal.status, 400);
  assert.match(secondInternal.data.error, /že obračunani/);
});

test('FIN-002: VAT is rounded once per rate on the summed base', () => {
  const perLine = preMoveFormulas();
  const three = [line(1, 0.105, 22), line(1, 0.105, 22), line(1, 0.105, 22)];
  assert.deepEqual(payable(perLine.issuedDocumentTotals(three)), {net:0.33, vat:0.06, gross:0.39});
  const issued = calc.issuedDocumentTotals(three);
  assert.deepEqual(payable(issued), {net:0.33, vat:0.07, gross:0.40});
  assert.notDeepEqual(payable(issued), payable(perLine.issuedDocumentTotals(three)));
  assert.deepEqual(issued.vatBreakdown, [{rate:22, net:0.33, vat:0.07, gross:0.40, reverseCharge:false, informativeVat:0}]);
  assert.equal(issued.reverseChargeVat, 0);
  const created = calc.createDocumentTotals(three);
  assert.deepEqual(payable(created), {net:0.33, vat:0.07, gross:0.40});
  const mixed = calc.issuedDocumentTotals([line(1, 10, 22), line(2, 4, 9.5), line(1, 10.005, 22)]);
  assert.deepEqual(mixed.vatBreakdown.map(row => row.rate), [22, 9.5]);
  assert.equal(mixed.vatBreakdown.find(row => row.rate === 22).net, 20.01);
  assert.equal(mixed.vatBreakdown.find(row => row.rate === 22).vat, Math.round(20.01 * 22) / 100);
  assert.equal(mixed.net, 28.01);
  const reverse = calc.issuedDocumentTotals([
    {qty:1, price:10, discount:0, vat:0, tax:{mode:'reverse', underlyingRate:22, vat:0}},
    {qty:1, price:0.105, discount:0, vat:0, reverseCharge:true, underlyingRate:22}
  ]);
  assert.equal(reverse.vat, 0);
  assert.equal(reverse.gross, reverse.net);
  assert.equal(reverse.net, 10.11);
  assert.equal(reverse.reverseChargeVat, Math.round(10.11 * 22) / 100);
  assert.ok(reverse.vatBreakdown.every(row => row.reverseCharge && row.vat === 0 && row.informativeVat > 0));
  assert.equal(calc.issuedDocumentTotals([line(1, 10.005, 22)]).net, 10.01);
});

test('FIN-F2 preview layout, missing prices, and Finance visibility', () => {
  const finance = fs.readFileSync(path.join(root, 'web/finance.js'), 'utf8');
  const server = fs.readFileSync(path.join(root, 'server/server.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'web/Finance.html'), 'utf8');
  const index = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8');
  const v5 = fs.readFileSync(path.join(root, 'web/v5.js'), 'utf8');
  const labels = ['Vsota (pred popustom)', 'Popust', 'Osnova s popustom', 'DDV ', 'Skupaj za plačilo', 'Obrnjena davčna obveznost', 'zakonske zamudne obresti'];
  let at = -1;
  for (const label of labels) {
    const next = finance.indexOf(label, at + 1);
    assert.ok(next > at, label);
    at = next;
  }
  assert.equal(finance.includes('hourlyRate:35'), false);
  assert.equal(finance.includes('??35'), false);
  assert.equal(finance.includes('activePrice??0'), false);
  assert.equal(server.includes('hourlyRate??35'), false);
  assert.equal(server.includes('activePrice:Number.isFinite(price)?price:35'), false);
  assert.match(finance, /Brez cene:/);
  assert.match(finance, /Tuj DDV ID ne vklopi 76\.a/);
  assert.equal(finance.includes('!vat.startsWith("SI")'), false);
  assert.equal(v5.includes('/locations/search'), false);
  assert.equal(finance.includes('/finance/ai/catalog-from-samples'), false);
  assert.equal(html.includes('id="liveDocPreview"'), false);
  assert.match(html, /id="pdfPreviewDialog"/);
  assert.equal(finance.includes('SI00'), false);
  assert.equal(finance.includes('UPN QR'), false);
  assert.match(html, /<option>TRR<\/option>/);
  assert.equal(html.includes('>Gotovina<'), false);
  const financeLine = index.split(/\n/).find(line => line.includes('btnFinance.classList.toggle'));
  assert.ok(financeLine);
  assert.equal(financeLine.includes("roles.includes('Admin')"), false);
  assert.match(financeLine, /isOwner \|\| isCEO \|\| isAcc/);
  assert.match(finance, /status===409/);
});

test('FIN-P0 shell drops Plan ekip and OneDrive and uses the Evidenca palette', () => {
  const html = fs.readFileSync(path.join(root, 'web/Finance.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'web/finance.css'), 'utf8');
  assert.equal(html.includes('id="view-planning"'), false);
  assert.equal(html.includes('v5ConnectOneDrive'), false);
  assert.equal(html.includes('nav-more'), false);
  assert.equal(html.includes('Uvoz iz OneDrive'), false);
  assert.match(html, /id="authGate"/);
  assert.match(html, /id="twofaGate"/);
  for (const label of ['Dokumenti','Pregled','Prejeti računi','Banka','Cenik','Stranke','Nastavitve']) assert.match(html, new RegExp('>'+label+'<'));
  assert.equal(html.includes('Obračuni in cenik'), false);
  assert.match(css, /--bg:#F4F7FB/);
  assert.match(css, /--panel:#EEF3F8/);
  assert.match(css, /--border:#D6DEE8/);
});

test('FIN-P1 items are inline and the project chain includes proforma', () => {
  const items = fs.readFileSync(path.join(root, 'web/document-items.js'), 'utf8');
  const finance = fs.readFileSync(path.join(root, 'web/finance.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'web/Finance.html'), 'utf8');
  assert.match(items, /data-item-field="price"/);
  assert.match(items, /price:null/);
  assert.equal(items.includes('35'), false);
  assert.match(finance, /offer','proforma'/);
  assert.match(finance, /Pretvori v račun/);
  assert.match(html, /id="projectChain"/);
  assert.match(html, /id="offerOptions"/);
});

test('FIN-P1b documents submenu, on-demand preview, and catalog review clearing', () => {
  const html = fs.readFileSync(path.join(root, 'web/Finance.html'), 'utf8');
  const finance = fs.readFileSync(path.join(root, 'web/finance.js'), 'utf8');
  const items = fs.readFileSync(path.join(root, 'web/document-items.js'), 'utf8');
  const pdf = fs.readFileSync(path.join(root, 'server/finance-pdf.js'), 'utf8');
  const server = fs.readFileSync(path.join(root, 'server/server.js'), 'utf8');
  const routes = fs.readFileSync(path.join(root, 'server/v5-routes.js'), 'utf8');
  const v5 = fs.readFileSync(path.join(root, 'web/v5.js'), 'utf8');
  for (const type of ['offer','proforma','advance','invoice','credit','settlement']) assert.match(html, new RegExp('data-doc-type="'+type+'"'));
  assert.match(html, /id="serviceRangeToggle"/);
  assert.match(html, /aria-label="Nova stranka">\+/);
  assert.equal(html.includes('Obdobje od'), false);
  assert.match(html, /id="issueChecks"/);
  assert.match(html, /Potrdi vse predloge/);
  assert.match(html, /data-settings-tab="rules"/);
  assert.match(html, /data-catalog-tab="recipes"/);
  assert.match(html, /data-catalog-tab="reference"/);
  assert.match(items, /data-save-catalog/);
  assert.match(items, /Shrani ceno v cenik/);
  assert.match(finance, /Nepotrjen predlog/);
  assert.match(finance, /\/finance\/catalog\/price-tier/);
  assert.equal(pdf.includes('NI IZDAN'), false);
  assert.equal(pdf.includes(' - OSNUTEK'), false);
  assert.match(pdf, /function downloadName/);
  assert.match(pdf, /function contentDisposition/);
  assert.match(server, /financePdfLib.contentDisposition\(financePdfLib.downloadName/);
  assert.match(server, /\/finance\/catalog\/price-tier/);
  assert.match(routes, /referenceReview:space.referenceReview/);
  assert.match(v5, /Vsi predlogi so objavljeni/);
  assert.equal(v5.includes('if(!catalogRows.length&&space.referenceReview'), false);
});

test('FIN-P1c catalog search ignores diacritics and word order and drops the row select', () => {
  const items = fs.readFileSync(path.join(root, 'web/document-items.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'web/Finance.html'), 'utf8');
  const {searchCatalog} = require('../web/document-items.js');
  const catalog = [
    {desc:'Kabel NYY', category:'Elektro', uom:'m', kind:'material', usage:{count:1, lastRank:4}},
    {desc:'Črna doža', category:'Material', uom:'kos', kind:'material', usage:{count:2, lastRank:3}},
    {desc:'Kabel', category:'Elektro', uom:'m', kind:'material', usage:{count:1, lastRank:2}},
    {desc:'Kabel kanal', category:'Elektro', uom:'m', kind:'material', usage:{count:9, lastRank:1}},
    {desc:'Pokabel', category:'Elektro', uom:'kos', kind:'material', usage:{count:20, lastRank:0}}
  ];
  assert.deepEqual(searchCatalog(catalog, 'crna doza').map(hit => hit.item.desc), ['Črna doža']);
  assert.deepEqual(searchCatalog(catalog, 'nyy kabel').map(hit => hit.item.desc), ['Kabel NYY']);
  assert.deepEqual(searchCatalog(catalog, 'elektro vijak'), []);
  assert.deepEqual(searchCatalog([{desc:'Vijak', category:'Elektro', uom:'kos'}], 'kos elektro').map(hit => hit.item.desc), ['Vijak']);
  assert.deepEqual(searchCatalog(catalog, 'kabel').map(hit => hit.item.desc), ['Kabel', 'Kabel kanal', 'Kabel NYY', 'Pokabel']);
  const recent = [
    {desc:'Kabelska', category:'', uom:'m', usage:{count:1, lastRank:0}},
    {desc:'Kabelna', category:'', uom:'m', usage:{count:30, lastRank:5}}
  ];
  assert.deepEqual(searchCatalog(recent, 'kabel').map(hit => hit.item.desc), ['Kabelska', 'Kabelna']);
  assert.equal(items.includes('data-item-field="catalog"'), false);
  assert.equal(items.includes('Iz cenika'), false);
  assert.match(items, /searchCatalog/);
  assert.match(items, /textContent/);
  assert.match(items, /Dodaj "/);
  assert.match(html, /id="catalogQuickAdd"/);
  assert.match(html, /\+ Postavka iz cenika/);
});

test('FIN-P1d section subtotals match the document and old lines stay postavke', () => {
  const calc = require('../web/finance-calc');
  const rows = require('../web/document-items');
  const itemSrc = fs.readFileSync(path.join(root, 'web/document-items.js'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'web/Finance.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'web/finance.css'), 'utf8');
  const pdf = fs.readFileSync(path.join(root, 'server/finance-pdf.js'), 'utf8');
  const old = {desc:'Stara postavka', qty:1, price:4, discount:0, vat:22};
  assert.equal(rows.lineName(old), 'Stara postavka');
  assert.equal(rows.lineDetail(old), '');
  const lines = [
    {type:'section', name:'Elektroinštalacije'},
    {name:'Kabel', desc:'Kabel', description:'Položen v cev', qty:2, price:10, discount:0, vat:22},
    {type:'section', name:'Luči'},
    {desc:'LED', qty:1, price:5, discount:0, vat:9.5}
  ];
  const named = rows.sectionSubtotals(lines).filter(group => group.name).reduce((sum, group) => sum + group.net, 0);
  const plain = lines.filter(row => row.type !== 'section');
  assert.equal(named, 25);
  assert.equal(named, plain.reduce((sum, row) => sum + Math.round(row.qty * row.price * 100) / 100, 0));
  assert.deepEqual(calc.documentTotals(lines), calc.documentTotals(plain));
  assert.equal(calc.issuedDocumentTotals(lines).net, calc.issuedDocumentTotals(plain).net);
  assert.equal(calc.issuedDocumentTotals(lines).vat, calc.issuedDocumentTotals(plain).vat);
  assert.ok(html.indexOf('>Pregled<') < html.indexOf('>Dokumenti<'));
  assert.match(html, /class="nav-flyout"/);
  assert.match(html, /id="docFiltersClear"/);
  assert.match(html, /Počisti filtre/);
  assert.match(html, /id="addSectionBtn"/);
  assert.match(itemSrc, /data-item-field="name"/);
  assert.match(itemSrc, /placeholder="Postavka"/);
  assert.match(itemSrc, /data-item-field="description"/);
  assert.match(pdf, /Vsota sklopa/);
  assert.match(pdf, /textColor:\[100,116,139\]/);
  assert.match(css, /\.sidebar-collapsed \.nav-flyout\{display:none/);
  assert.match(css, /color-mix\(in srgb,var\(--danger\)/);
});

test('FIN-P1e reorders lines inside a sklop, across sklopi, and moves a whole sklop', () => {
  const rows = require('../web/document-items');
  const sec = (name) => ({type:'section', name, desc:name});
  const line = (desc) => ({desc, name:desc, qty:1, price:10, discount:0, vat:22});
  const start = [line('top'), sec('Elektro'), line('kabel'), line('doza'), sec('Luci'), line('led')];
  const within = rows.moveLine(start, 3, -1);
  assert.deepEqual(within.map(row => row.desc || row.name), ['top', 'Elektro', 'doza', 'kabel', 'Luci', 'led']);
  const across = rows.moveLine(start, 5, -1);
  assert.deepEqual(across.map(row => row.desc || row.name), ['top', 'Elektro', 'kabel', 'doza', 'led', 'Luci']);
  assert.deepEqual(rows.sectionGroups(across).map(group => group.lines.map(row => row.desc)), [['top'], ['kabel', 'doza', 'led'], []]);
  const intoOpen = rows.moveLine([sec('Elektro'), line('kabel')], 1, -1);
  assert.deepEqual(intoOpen.map(row => row.desc || row.name), ['kabel', 'Elektro']);
  assert.deepEqual(rows.sectionGroups(intoOpen)[0].lines.map(row => row.desc), ['kabel']);
  const block = rows.moveSectionBlock(start, 4, -1);
  assert.deepEqual(block.map(row => row.desc || row.name), ['top', 'Luci', 'led', 'Elektro', 'kabel', 'doza']);
  const dropped = rows.placeEntry(start, 5, 2);
  assert.deepEqual(dropped.map(row => row.desc || row.name), ['top', 'Elektro', 'led', 'kabel', 'doza', 'Luci']);
  assert.deepEqual(rows.sectionSubtotals(dropped).map(group => group.net), [10, 30, 0]);
  const src = fs.readFileSync(path.join(root, 'web/document-items.js'), 'utf8');
  assert.match(src, /data-line-up/);
  assert.match(src, /data-drag-handle/);
  assert.match(src, /e\.altKey&&\(e\.key==='ArrowUp'\|\|e\.key==='ArrowDown'\)/);
});

test('FIN-P1e2 line-item header and row share one column set', () => {
  const html = fs.readFileSync(path.join(root, 'web/Finance.html'), 'utf8');
  const src = fs.readFileSync(path.join(root, 'web/document-items.js'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'web/finance.css'), 'utf8');
  const head = html.match(/<table class="document-items-table"><thead><tr>([\s\S]*?)<\/tr><\/thead>/);
  assert.ok(head, 'items header');
  const th = head[1].match(/<th\b/g).length;
  const start = src.indexOf('<tr class="document-item-row');
  const end = src.indexOf('</tr>`;', start);
  const row = src.slice(start, end);
  const td = row.match(/<td\b/g).length;
  assert.equal(td, th, 'header cells and row cells');
  assert.equal(th, 10);
  assert.match(src, /colspan="10"/);
  assert.match(head[1], /Znesek/);
  assert.doesNotMatch(css, /td:first-child\{width:46%/);
  assert.doesNotMatch(css, /\.price-missing td\{background:color-mix/);
  assert.match(css, /\.document-items-table thead tr,\.document-items-table tr\.document-item-row\{display:grid/);
});

test('FIN-P2a classic PDFs cover every customer type, sklopi, discount, reverse charge and extra pages', async () => {
  const {documentPdf, downloadName} = require('../server/finance-pdf');
  const {PDFParse} = require('pdf-parse');
  const font = fs.readFileSync('/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf').toString('base64');
  const customer = {name:'Kupec', address:'Cesta 2', post:'2000 Maribor'};
  const settings = {companyName:'Hiša s.p. - HOUSETECH', address:'Ulica 1', post:'1000 Kraj', companyVat:'SI11111111', companyReg:'123', iban:'SI56TEST', email:'a@b.si', phone:'040000000', website:'https://example.invalid', paymentDays:8};
  const totals = {net:100, vat:22, gross:122, vatBreakdown:[{rate:22, net:100, vat:22, reverseCharge:false, informativeVat:0}], reverseChargeVat:0};
  const line = (n) => ({name:'Postavka '+n, desc:'Postavka '+n, description:n%2?'Opis '+n:'', qty:1, price:12.5, discount:n%4?0:10, vat:22, uom:'kos'});
  async function textOf(doc){
    const parser = new PDFParse({data:Buffer.from(doc.output('arraybuffer'))});
    const result = await parser.getText();
    if(parser.destroy) await parser.destroy();
    return result.text || '';
  }
  for (const type of ['offer','proforma','advance','invoice','credit']) {
    const doc = await documentPdf({type, no:'001/2026', date:'2026-05-09', dueDate:'2026-06-09', serviceDate:'2026-05-02', customer, totals, settingsSnapshot:settings, items:[line(1)]});
    assert.ok(doc.getNumberOfPages() >= 1, type);
    const text = await textOf(doc);
    assert.match(text, /POSTAVKA/, type);
    assert.match(text, /OPIS/, type);
    assert.match(text, /Stran 1 \/ /, type);
    assert.match(text, /ZAHVALJUJEMO SE VAM ZA SODELOVANJE/, type);
    assert.equal(text.includes('Page '), false, type);
  }
  const grouped = await documentPdf({type:'invoice', status:'Izdano', no:'002/2026', date:'2026-05-09', dueDate:'2026-06-09', serviceDate:'2026-05-01', serviceRange:{from:'2026-05-01', to:'2026-05-08'}, customer, totals, settingsSnapshot:{...settings, iban:'SI59191000000000000'}, items:[{type:'section', name:'Elektroinštalacije'}, line(1), line(2)]});
  const groupedText = await textOf(grouped);
  assert.match(groupedText, /Elektroinštalacije/);
  assert.match(groupedText, /Vsota sklopa/);
  assert.match(groupedText, /ŠT\. RAČUNA: 002\/2026/);
  assert.match(groupedText, /UPN QR/);
  assert.match(groupedText, /SI00 2-2026/);
  const discounted = await documentPdf({type:'invoice', no:'003/2026', date:'2026-05-09', customer, totals:{net:18, vat:3.96, gross:21.96, vatBreakdown:[{rate:22, net:18, vat:3.96}]}, settingsSnapshot:settings, items:[{name:'Kabel', desc:'Kabel', qty:2, price:10, discount:10, vat:22, uom:'m'}]});
  const discountText = await textOf(discounted);
  assert.match(discountText, /POPUST/);
  assert.match(discountText, /20,00 €/);
  assert.match(discountText, /18,00 €/);
  const reverse = await documentPdf({type:'invoice', no:'004/2026', date:'2026-05-09', vatMode:'reverse', customer, totals:{net:100, vat:0, gross:100, reverseChargeVat:22, vatBreakdown:[{rate:22, net:100, vat:0, reverseCharge:true, informativeVat:22}]}, settingsSnapshot:settings, items:[line(1)]});
  const reverseText = await textOf(reverse);
  assert.match(reverseText, /76\.a/);
  assert.match(reverseText, /SKUPAJ ZA PLAČILO/);
  assert.match(reverseText, /100,00 €/);
  const many = await documentPdf({type:'proforma', no:'005/2026', date:'2026-05-09', dueDate:'2026-06-09', customer, totals, settingsSnapshot:settings, items:Array.from({length:55}, (_,i)=>line(i+1))});
  assert.ok(many.getNumberOfPages() > 1);
  const manyText = await textOf(many);
  assert.match(manyText, /Stran 2 \/ /);
  assert.equal(manyText.includes('Page '), false);
  assert.equal(downloadName({type:'invoice', no:'001/2026', customer:{name:'Novak'}}), '001-2026-Novak.pdf');
  assert.equal(downloadName({type:'offer', no:'O001/2026', customer:{name:'Novak'}}), 'O001-2026-Novak.pdf');
  const internal = await documentPdf({type:'internal', no:'I001/2026', date:'2026-05-09', customer, totals, settingsSnapshot:settings, items:[line(1)]}, font, null);
  assert.ok(internal.getNumberOfPages() >= 1);
});

test('FIN-P1h a comma price updates the line, the sklop and the document total', () => {
  const rows = require('../web/document-items');
  const calc = require('../web/finance-calc');
  assert.equal(rows.parseAmount('12,5'), 12.5);
  assert.equal(rows.parseAmount('10'), 10);
  const items = [{type:'section', name:'Elektro'}, {qty:'2', price:'12,5', discount:'0', vat:22}];
  items[1].qty = rows.parseAmount(items[1].qty);
  items[1].price = rows.parseAmount(items[1].price);
  items[1].discount = rows.parseAmount(items[1].discount);
  assert.equal(rows.lineAmount(items[1]), 25);
  assert.equal(rows.sectionSubtotals(items).find(group => group.name==='Elektro').net, 25);
  assert.equal(calc.documentTotals(items).net, 25);
  const src = fs.readFileSync(path.join(root, 'web/document-items.js'), 'utf8');
  assert.match(src, /addEventListener\('change'/);
  assert.match(src, /addEventListener\('focusout'/);
});

test('FIN-P1h alternatives belong to lines and a sklop alternative moves to its first line', () => {
  const rows = require('../web/document-items');
  const kept = [{type:'section', name:'Elektro', alternatives:[{id:'s', name:'Premium', price:50}]}, {name:'Kabel', desc:'Kabel', qty:1, price:10, vat:22, alternatives:[{id:'l', name:'Kabel XL', price:12}]}];
  rows.absorbSectionAlternatives(kept);
  assert.equal(kept[0].alternatives, undefined);
  assert.deepEqual(kept[1].alternatives.map(alt => alt.name), ['Kabel XL', 'Premium']);
  const empty = [{type:'section', name:'Prazno', alternatives:[{name:'Nihče', price:1}]}];
  rows.absorbSectionAlternatives(empty);
  assert.equal(empty[0].alternatives, undefined);
  assert.equal(empty.length, 1);
  assert.equal(rows.choiceGroups([{type:'section', name:'S', alternatives:[{name:'A', price:3}]}]).length, 0);
  const src = fs.readFileSync(path.join(root, 'web/document-items.js'), 'utf8');
  const section = src.slice(src.indexOf('class="item-section"'), src.indexOf('const missing='));
  assert.equal(section.includes('data-add-alternative'), false);
  assert.equal(src.includes('!isSection(row)&&api&&api.allowAlternatives?.()'), true);
  assert.equal(src.includes('class="text-btn alt-link" data-add-alternative="${index}"'), true);
  assert.match(src, /if\(!isSection\(api\.items\(\)\[index\]\)\)api\.editAlternative\?\.\(index\)/);
  const finance = fs.readFileSync(path.join(root, 'web/finance.js'), 'utf8');
  assert.match(finance, /if\(!row\|\|row\.type==='section'\)return/);
  assert.match(finance, /openEntity\(altIndex==null\?"Nova alternativa":"Uredi alternativo"/);
  assert.match(finance, /Iskanje po ceniku/);
});

test('FIN-P1f document header keeps one stable grid', () => {
  const html = fs.readFileSync(path.join(root, 'web/Finance.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'web/finance.css'), 'utf8');
  const finance = fs.readFileSync(path.join(root, 'web/finance.js'), 'utf8');
  assert.match(html, /class="builder-fields"/);
  assert.match(html, /class="input-group"><select id="customerSelect"><\/select><button type="button" id="quickCustomerBtn"[^>]*title="Nova stranka"/);
  const project = html.slice(html.indexOf('builder-project'), html.indexOf('builder-property'));
  assert.match(project, /id="projectChain" class="project-note"/);
  const service = html.slice(html.indexOf('builder-service'), html.indexOf('builder-days'));
  assert.match(service, /id="serviceDate"/);
  assert.match(service, /id="serviceTo"/);
  assert.match(service, /id="serviceFrom" type="hidden"/);
  assert.match(css, /\.builder-fields\{display:grid;grid-template-columns:repeat\(4/);
  assert.match(css, /@media\(max-width:1100px\)\{\.builder-fields\{grid-template-columns:repeat\(2/);
  assert.match(css, /@media\(max-width:680px\)\{\.builder-fields\{grid-template-columns:1fr/);
  assert.equal(finance.includes('$("#serviceFrom").value=$("#serviceDate").value'), true);
});

test('FIN-P2b fits the logo and prices equipment swaps once per VAT rate', async () => {
  const zlib = require('zlib');
  const rows = require('../web/document-items');
  const calc = require('../web/finance-calc');
  const {documentPdf} = require('../server/finance-pdf');
  const {PDFParse} = require('pdf-parse');
  assert.deepEqual(rows.fitLogoPixels(76, 69), {width:152, height:138});
  assert.deepEqual(rows.fitLogoPixels(760, 690), {width:152, height:138});
  assert.deepEqual(rows.fitLogoPixels(38, 69), {width:76, height:138});
  assert.deepEqual(rows.fitLogoPixels(10, 10), {width:138, height:138});
  const offer = [
    {name:'Kabel', desc:'Kabel', qty:1, price:100, discount:0, vat:22, uom:'kos', alternatives:[{id:'a', name:'Kabel XL', description:'debelejši', price:130}]},
    {name:'Stikalo', desc:'Stikalo', qty:2, price:10, discount:0, vat:9.5, uom:'kos', alternatives:[{id:'b', name:'Stikalo LED', description:'', price:15}]}
  ];
  const groups = rows.choiceGroups(offer);
  assert.equal(groups[0].options[0].surcharge, 30);
  assert.equal(groups[1].options[0].surcharge, 10);
  const quotes = rows.configurationQuotes(offer);
  assert.equal(quotes.mode, 'combinations');
  assert.deepEqual(quotes.rows.map(row => row.label), ['Osnovna', 'A', 'B', 'A + B']);
  const chosen = rows.applyConfiguration(offer, {0:0});
  assert.equal(chosen[0].name, 'Kabel XL');
  assert.equal(chosen[0].qty, 1);
  assert.equal(chosen[0].price, 130);
  assert.equal(chosen[0].alternatives, undefined);
  assert.deepEqual(offer[0].alternatives.map(alt => alt.name), ['Kabel XL']);
  const priced = quotes.rows.find(row => row.label === 'A');
  const totals = calc.documentTotals(chosen);
  assert.equal(priced.net, totals.net);
  assert.equal(priced.vat, totals.vat);
  assert.equal(priced.gross, totals.gross);
  assert.equal(priced.net, 150);
  assert.equal(priced.vat, 30.5);
  const rounding = [
    {name:'Ena', qty:1, price:33.33, discount:0, vat:22},
    {name:'Dva', qty:1, price:33.33, discount:0, vat:22, alternatives:[{name:'Dva+', price:40}]}
  ];
  const rounded = rows.configurationQuotes(rounding);
  assert.equal(rounded.rows[0].vat, 14.67);
  assert.equal(rounded.rows.find(row => row.label === 'A').vat, calc.documentTotals(rows.applyConfiguration(rounding, {1:0})).vat);
  const sectioned = [
    {type:'section', name:'Elektro', alternatives:[{id:'s', name:'Premium', description:'sklop', price:50}]},
    {name:'A', qty:1, price:20, discount:0, vat:22},
    {name:'B', qty:1, price:10, discount:0, vat:9.5}
  ];
  rows.absorbSectionAlternatives(sectioned);
  assert.equal(rows.choiceGroups(sectioned)[0].options[0].surcharge, 30);
  const replaced = rows.applyConfiguration(sectioned, {1:0});
  assert.equal(replaced.filter(row => row.type !== 'section').length, 2);
  assert.equal(replaced[1].qty, 1);
  assert.equal(replaced[1].price, 50);
  assert.equal(replaced[1].vat, 22);
  assert.equal(replaced[2].price, 10);
  assert.equal(calc.documentTotals(replaced).net, 60);
  const many = Array.from({length:5}, (_, index) => ({name:'L'+index, qty:1, price:10, discount:0, vat:22, alternatives:[{name:'X'+index, price:12}, {name:'Y'+index, price:8}]}));
  const impacts = rows.configurationQuotes(many);
  assert.equal(impacts.mode, 'impacts');
  assert.match(impacts.note, /več kot 16/);
  assert.equal(impacts.rows.length, 10);
  function png(width, height){
    const raw = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 255)]);
    const idat = zlib.deflateSync(Buffer.concat(Array.from({length:height}, () => raw)));
    const chunk = (type, data) => {
      const body = Buffer.concat([Buffer.from(type), data]);
      const out = Buffer.alloc(8 + body.length);
      out.writeUInt32BE(data.length, 0);
      body.copy(out, 4);
      out.writeUInt32BE(zlib.crc32(body) >>> 0, 4 + body.length);
      return out;
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
    return 'data:image/png;base64,' + Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]).toString('base64');
  }
  const customer = {name:'Kupec', address:'Cesta 2', post:'2000 Maribor'};
  const settings = {companyName:'Hiša', address:'Ulica 1', post:'1000 Kraj', companyVat:'SI1', iban:'SI56', logoDataUrl:png(8, 2)};
  const baseTotals = {net:120, vat:24.5, gross:144.5, vatBreakdown:[{rate:22, net:100, vat:22}, {rate:9.5, net:20, vat:1.9}]};
  async function textOf(doc){
    const parser = new PDFParse({data:Buffer.from(doc.output('arraybuffer'))});
    const result = await parser.getText();
    if(parser.destroy) await parser.destroy();
    return result.text || '';
  }
  const swapped = await textOf(await documentPdf({type:'offer', no:'O001/2026', date:'2026-05-09', dueDate:'2026-06-09', customer, totals:baseTotals, settingsSnapshot:{...settings, logoDataUrl:png(40, 10)}, items:offer}));
  assert.equal(swapped.includes('Osnovna konfiguracija'), false);
  assert.match(swapped, /2\. Možnosti zamenjave opreme/);
  assert.match(swapped, /3\. Končni zneski glede na izbiro/);
  assert.match(swapped, /Kabel XL/);
  assert.match(swapped, /Doplačilo/);
  assert.match(swapped, /Kabel \+ Stikalo/);
  assert.match(swapped, /Kabel XL \+ Stikalo/);
  assert.match(swapped, /Kabel \+ Stikalo LED/);
  assert.match(swapped, /Kabel XL \+ Stikalo LED/);
  assert.equal(swapped.includes('A + B'), false);
  assert.equal(swapped.includes('UPN QR'), false);
  const plain = await textOf(await documentPdf({type:'invoice', no:'001/2026', date:'2026-05-09', customer, totals:{net:100, vat:22, gross:122, vatBreakdown:[{rate:22, net:100, vat:22}]}, settingsSnapshot:settings, items:[{name:'Kabel', qty:1, price:100, discount:0, vat:22, uom:'kos'}]}));
  assert.equal(plain.includes('Osnovna konfiguracija'), false);
  assert.equal(plain.includes('Možnosti zamenjave'), false);
  async function imageBox(dataUrl){
    const doc = await documentPdf({type:'invoice', no:'009/2026', date:'2026-05-09', customer, totals:{net:1, vat:0.22, gross:1.22, vatBreakdown:[{rate:22, net:1, vat:0.22}]}, settingsSnapshot:{...settings, logoDataUrl:dataUrl}, items:[{name:'X', qty:1, price:1, vat:22}]});
    const page = String(doc.internal.pages[1] || '');
    const match = page.match(/q,([0-9.]+) 0 0 ([0-9.]+) /);
    assert.ok(match, 'logo draw size');
    return {width:Number(match[1]), height:Number(match[2])};
  }
  const wide = await imageBox(png(80, 20));
  const tall = await imageBox(png(20, 80));
  const boxW = 20.2 * 72 / 25.4, boxH = 18.4 * 72 / 25.4;
  assert.ok(Math.abs(wide.width / wide.height - 4) < 0.05, JSON.stringify(wide));
  assert.ok(Math.abs(tall.width / tall.height - 0.25) < 0.05, JSON.stringify(tall));
  assert.ok(wide.width <= boxW + 0.2 && wide.height <= boxH + 0.2);
  assert.ok(tall.width <= boxW + 0.2 && tall.height <= boxH + 0.2);
  const html = fs.readFileSync(path.join(root, 'web/Finance.html'), 'utf8');
  const finance = fs.readFileSync(path.join(root, 'web/finance.js'), 'utf8');
  const pdf = fs.readFileSync(path.join(root, 'server/finance-pdf.js'), 'utf8');
  assert.match(html, /Priporočena velikost 76 × 69 px/);
  assert.match(finance, /fitLogoPixels/);
  assert.match(finance, /Izbira konfiguracije/);
  assert.match(finance, /applyConfiguration/);
  assert.match(finance, /data-chain="proforma"/);
  assert.match(pdf, /require\('\.\.\/web\/finance-calc'\)/);
  assert.match(pdf, /calc\.documentTotals\(lines\)/);
  assert.match(pdf, /Number\(i\.qty\)\*Number\(i\.price\)\*\(1-Number\(i\.discount\|\|0\)\/100\)/);
  assert.equal(pdf.includes('browserLine'), false);
  const qr = pdf.slice(pdf.indexOf('function drawUpnQr'), pdf.indexOf('function classicDocumentPdf'));
  assert.match(qr, /function upnMatrix/);
  assert.doesNotMatch(qr, /fitLogoPixels|Osnovna konfiguracija/);
});

test('FIN-P2c draws the real UPN QR on an issued invoice and skips a draft and a credit note', async () => {
  const {documentPdf} = require('../server/finance-pdf');
  const {PDFParse} = require('pdf-parse');
  const customer = {name:'Kupec', address:'Cesta 2', post:'2000 Maribor'};
  const settings = {companyName:'Hiša', address:'Ulica 1', post:'1000 Kraj', companyVat:'SI1', iban:'SI59191000000000000'};
  const totals = {net:100, vat:22, gross:122, vatBreakdown:[{rate:22, net:100, vat:22}]};
  const items = [{name:'Kabel', qty:1, price:100, discount:0, vat:22, uom:'kos'}];
  const qrSize = 42 * 72 / 25.4;
  function squares(doc){
    const page = [1,2].map(n => String(doc.internal.pages[n] || '')).join('');
    return [...page.matchAll(/q,([0-9.]+) 0 0 ([0-9.]+) /g)].map(m => [Number(m[1]), Number(m[2])]);
  }
  const hasQr = doc => squares(doc).some(([w,h]) => Math.abs(w-h)<0.2 && Math.abs(w-qrSize)<1.5);
  async function textOf(doc){
    const parser = new PDFParse({data:Buffer.from(doc.output('arraybuffer'))});
    const result = await parser.getText();
    if(parser.destroy) await parser.destroy();
    return result.text || '';
  }
  const issued = await documentPdf({type:'invoice', status:'Izdano', no:'001/2026', date:'2026-05-09', dueDate:'2026-06-09', customer, totals, settingsSnapshot:settings, items});
  const issuedText = await textOf(issued);
  assert.equal(hasQr(issued), true, JSON.stringify(squares(issued)));
  assert.match(issuedText, /UPN QR/);
  assert.match(issuedText, /SI00 1-2026/);
  const draft = await documentPdf({type:'invoice', status:'Osnutek', no:'001/2026', date:'2026-05-09', dueDate:'2026-06-09', customer, totals, settingsSnapshot:settings, items});
  assert.equal(hasQr(draft), false);
  assert.equal((await textOf(draft)).includes('UPN QR'), false);
  const credit = await documentPdf({type:'credit', status:'Izdano', no:'D001/2026', date:'2026-05-09', dueDate:'2026-06-09', customer, totals, settingsSnapshot:settings, items});
  assert.equal(hasQr(credit), false);
  assert.equal((await textOf(credit)).includes('UPN QR'), false);
});
