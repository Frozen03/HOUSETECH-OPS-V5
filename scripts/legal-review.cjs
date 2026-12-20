'use strict';
// Local read-only release comparison. Never edit the Git pin or approve a release here.
const {execFileSync}=require('node:child_process');
const path=require('node:path');
const {diffRulePacks,canonicalJson}=require('../server/legal/snapshot');
const {current,table}=require('../server/legal/release');
const {loadPackForJurisdiction}=require('../server/legal/registry');
const rules=loadPackForJurisdiction('SI').rules;
function review(base){
  if(!/^[a-f0-9]{7,40}$/.test(base))throw new Error('Navedi SHA izhodiščnega commita.');
  const git=(...args)=>execFileSync('git',args,{cwd:path.resolve(__dirname,'..'),encoding:'utf8',maxBuffer:2e6});
  const sha=git('rev-parse','--verify',base+'^{commit}').trim();
  const read=file=>JSON.parse(git('show',sha+':server/legal/'+file));
  const before=read('si-2026.json');
  const previous=git('ls-tree','--name-only',sha,'server/legal/decisions-si.json').trim()?read('decisions-si.json'):{};
  const diff=diffRulePacks(before,rules);
  if(!diff.afterSha256)throw new Error('Razlik ni mogoče preveriti.');
  const decisions=Array.from(new Set([...Object.keys(previous),...Object.keys(table)])).sort()
    .filter(key=>canonicalJson(previous[key]??null)!==canonicalJson(table[key]??null))
    .map(key=>({key,before:previous[key]??null,after:table[key]??null}));
  const unchangedVersion=(decisions.length>0||diff.hasChanges)&&previous.version===table.version;
  const changes={base:sha.slice(0,12),added:diff.added.map(r=>r.id),changed:diff.changed.map(r=>r.id),removed:diff.removed.map(r=>r.id)};
  return {base:sha,version:current.version,sha256:current.sha256,changes,diff,decisions,
    matchesPin:current.matchesPin,versionRequired:unchangedVersion,approvalMode:'git_only',liveActivationAllowed:false};
}
if(require.main===module){
  const report=review(process.argv[2]);
  process.stdout.write(JSON.stringify(report,null,2)+'\n');
  if(!report.matchesPin||report.versionRequired)process.exitCode=2;
}
module.exports={review};
