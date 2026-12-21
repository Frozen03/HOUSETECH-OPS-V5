const accounts=require('./bank-accounts'),imports=require('./import-core');
function collect(transactions,metadata=[],sourceFile='',fallback=null){
 const entries=[],byId=new Map(),snapshots=new Map();
 for(const m of metadata){if(m.scope==='personal')throw new Error('Osebnih računov ne uvažamo. Uporabi izpisek poslovnega računa.');const identified=accounts.identity(m),a=identified?accounts.normalize(m):fallback&&fallback.currency===(m.currency||'EUR')?fallback:null;if(!a)throw new Error('Izpisek nima jasne oznake lastnega računa. Izberi račun za uvoz.');byId.set(a.id,a);entries.push({...a,openingBalance:m.openingBalance,openingDate:m.openingDate,completeThrough:m.completeThrough,statementTotals:m.statementTotals,closingBalance:m.closingBalance,balanceDate:m.balanceDate,sourceFile});}
 const rows=transactions.map(raw=>{let t=imports.normalizeTx(raw);if(!t.accountId&&byId.size===1){const only=[...byId.values()][0];if(only.currency===t.currency)t.accountId=only.id;}if(!t.accountId&&fallback?.currency===t.currency)t.accountId=fallback.id;
  if(accounts.identity(t)){const a=accounts.normalize(t);byId.set(a.id,a);if(!entries.some(x=>x.id===a.id))entries.push({...a,sourceFile});}
  if(t.accountId&&t.statementBalance!==undefined)snapshots.set(t.accountId+'|'+t.date,{id:t.accountId,date:t.date,amount:t.statementBalance});
  t.sourceFile=sourceFile;t.importFingerprint=imports.fingerprint(t);return t;
 });
 const occurrences=new Map();
 for(const [i,t] of rows.entries()){
  if(t.transactionId){t.statementIndex=0;continue;}
  const base=(transactions[i].statementGroup??0)+'|'+imports.fingerprint({...t,statementIndex:0});
  const index=occurrences.get(base)||0;
  occurrences.set(base,index+1);
  t.statementIndex=index;
  if(index>0)t.importFingerprint=imports.fingerprint(t);
 }
 for(const s of snapshots.values()){const a=byId.get(s.id)||fallback;if(a)entries.push({...a,closingBalance:s.amount,balanceDate:s.date,sourceFile});}
 return {transactions:rows,accounts:entries};
}
module.exports={collect};
