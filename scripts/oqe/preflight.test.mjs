import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeJavaScript, rules } from './javascript.mjs';
import { classify, issue, receipt } from './core.mjs';
const file='orbis-server/fixture.cjs';
const makeClone=(name,literal)=>`function ${name}(x) {\n${Array.from({length:14},(_,i)=>`  x.value${i} = x.value${i} + ${literal};`).join('\n')}\n  return x;\n}\n`;
const cloned=makeClone('first',1)+'\n'+makeClone('second',2);
test('normalizes literal variants and catches real 100-token same-file clone',()=>{
  const findings=analyzeJavaScript(file,cloned);assert(findings.some(row=>row.rule===rules[0]&&row.related.length===1));
  assert.equal(analyzeJavaScript(file,makeClone('common',1)).filter(x=>x.rule===rules[0]).length,0);
});
test('finds whole stateless factory dependency chain but preserves stateful closure',()=>{
  const src='function createService(db){ function first(x){return x+1;} function second(x){return first(x);} function stateful(){return db.read();} return {second,stateful}; }';
  const findings=analyzeJavaScript(file,src).filter(x=>x.rule===rules[1]);assert.equal(findings.length,2);assert(findings.some(x=>x.message.includes('first can move')));assert(findings.some(x=>x.message.includes('second can move')));assert(!findings.some(x=>x.message.includes('stateful')));
});
test('existing debt remains visible and moved clone becomes blocking even at same identity',()=>{
  const old=issue({rule:rules[0],path:file,line:10,endLine:20,severity:'MAJOR',message:'clone',identity:'same',related:[{line:50,endLine:60}]});
  assert.equal(classify([old],[old],[{start:90,end:99}])[0].disposition,'EXISTING_UNCHANGED');
  assert.equal(classify([old],[old],[{start:52,end:53}])[0].disposition,'NEW_OR_TOUCHED');
  assert.equal(classify([],[old],[])[0].disposition,'NEW_OR_TOUCHED');
});
test('strict structured receipt distinguishes no applicable files from pass and fail',()=>{
  const common={base:'base',head:'head',fingerprint:'fingerprint',files:[file],findings:[],supportedRules:rules,excluded:[],durationMs:1,scope:'fixture',limitations:[]};
  assert.equal(receipt(common).status,'PASS_SCOPED');assert.equal(receipt({...common,files:[]}).status,'NO_APPLICABLE_FILES');assert.equal(receipt({...common,findings:[{disposition:'NEW_OR_TOUCHED'}]}).status,'FAIL');assert.throws(()=>receipt({...common,fingerprint:''}),/INCOMPLETE/);
});
test('broken JavaScript fails closed',()=>assert.throws(()=>analyzeJavaScript(file,'function {'),/OQE_SOURCE_PARSE_ERROR/));
