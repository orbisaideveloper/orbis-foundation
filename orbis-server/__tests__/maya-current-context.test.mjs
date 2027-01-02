import {test} from 'vitest';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const assert=require('node:assert/strict');
const real=require('./maya-current-context-fixture.json');
const {validateMayaRequest}=require('../ai/maya/MayaContract.cjs');
const {buildMayaMessages,chartReplyConsistent}=require('../ai/maya/MayaService.cjs');
const clone=()=>structuredClone(real);
test('accepts exact real Astro JPL paired facts and legacy natal-only clients',()=>{
 const r=validateMayaRequest(real);assert.equal(r.valid,true);
 const legacy=clone();delete legacy.input.currentContext;
 legacy.input.chart.engine='Astronomy Engine 2.1.19';legacy.input.chart.method='Lahiri J2000 anchor; IERS UTC/TT (1972+); whole-sign; true-frame mean nodes';
 assert.equal(validateMayaRequest(legacy).valid,true);
 legacy.input.chart.method=real.input.chart.method;assert.equal(validateMayaRequest(legacy).valid,false);
});
test('fails closed for unsupported version, invented period, sign, house and context identity',()=>{
 const cases=[
  r=>r.input.currentContext.version='v2',
  r=>r.input.currentContext.periods.maha.endMs++,
  r=>r.input.currentContext.periods.antara.lord='Sun',
  r=>r.input.currentContext.sky.planets[0].house=12,
  r=>r.input.currentContext.transits[0].moonHouse=12,
  r=>r.input.currentContext.houses[0].house=12,
  r=>r.input.currentContext.houses[0].periodLinks.push({level:0,id:'Sun',occupies:true,owns:true,aspects:true}),
  r=>r.input.currentContext.natalDignities[0].dignity='exalted',
  r=>r.input.currentContext.moonSign=(r.input.currentContext.moonSign+1)%12,
  r=>r.input.currentContext.at='2027-01-03T03:47:00.000Z',
  r=>r.input.currentContext.name='Other Person',
 ];
 for(const change of cases){const r=clone();change(r);assert.equal(validateMayaRequest(r).valid,false,change.toString());}
});
test('current prompt contains schema-checked date/period/house facts and explicit source distinction, legacy remains natal only',()=>{
 const parsed=validateMayaRequest(real);assert.equal(parsed.valid,true);
 const messages=buildMayaMessages(parsed.data);
 assert.ok(messages.some(m=>m.role==='system'&&m.content.includes('2027-01-02T03:47:00.000Z')&&m.content.includes('activePeriodLinks')));
 assert.ok(messages[0].content.includes('Do not invent dates'));
 const legacy=clone();delete legacy.input.currentContext;
 assert.ok(buildMayaMessages(validateMayaRequest(legacy).data)[0].content.includes('transits, aspects, yogas'));
});
test('requires explicit distinction between natal and transit sign claims',()=>{
 const signs=['Aries','Taurus','Gemini','Cancer','Leo','Virgo','Libra','Scorpio','Sagittarius','Capricorn','Aquarius','Pisces'];
 const natal=real.input.chart,ctx=real.input.currentContext;
 const p=natal.planets.find(p=>p.sign!==ctx.sky.planets.find(q=>q.id===p.id).sign);
 const q=ctx.sky.planets.find(q=>q.id===p.id);
 const natalText='Natal: '+p.id+' in '+signs[p.sign]+'.';
 const transitText='Transit: '+p.id+' in '+signs[q.sign]+'.';
 assert.equal(chartReplyConsistent(natalText+'\n'+transitText,natal,ctx),true);
 assert.equal(chartReplyConsistent('Transit: '+p.id+' in '+signs[p.sign]+'.',natal,ctx),false);
 assert.equal(chartReplyConsistent('Natal: '+p.id+' in '+signs[q.sign]+'.',natal,ctx),false);
 assert.equal(chartReplyConsistent(transitText,natal),false);
});
