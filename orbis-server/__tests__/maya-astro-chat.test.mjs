import {createRequire} from 'node:module';
import {expect,it,vi} from 'vitest';
const require=createRequire(import.meta.url);
const {validateMayaRequest}=require('../ai/maya/MayaContract.cjs');
const {buildMayaMessages,generateMayaResult,namedChartFacts,chartReplyConsistent}=require('../ai/maya/MayaService.cjs');
const ids=['Sun','Moon','Mercury','Venus','Mars','Jupiter','Saturn','Rahu','Ketu'];
function body(){return {version:'maya.v1',capability:'astro.interpretation',language:'bn',input:{messages:[{role:'user',content:'আমার প্রথম ঘর খালি কেন?'}],chart:{utc:'1986-05-09T18:35:00.000Z',ascendant:291,ayanamsa:23.66,engine:'Astronomy Engine 2.1.19',method:'Lahiri J2000 anchor; IERS UTC/TT (1972+); whole-sign; true-frame mean nodes',timePolicy:'IERS test fixture',planets:ids.map((id,i)=>{const longitude=id==='Rahu'?5:id==='Ketu'?185:i*30+4;const sign=Math.floor(longitude/30);return {id,longitude,sign,degree:longitude%30,house:(sign-9+12)%12+1,retrograde:id==='Rahu'||id==='Ketu'};})}}};}
it('accepts complete consistent facts and rejects duplicate/inconsistent chart facts',()=>{
 expect(validateMayaRequest(body()).valid).toBe(true);
 for(const mutate of [v=>{v.input.chart.planets[0].house=1;},v=>{v.input.chart.planets[1].id='Sun';},v=>{v.input.chart.planets[0].degree=20;},v=>{v.input.chart.planets[8].longitude=186;},v=>{v.input.chart.name='private';}]){const v=body();mutate(v);expect(validateMayaRequest(v).valid).toBe(false);}
});
it('grounds discussion and leaves uncomputed timing explicit while using registry routing',async()=>{
 const request=body(),messages=buildMayaMessages(request);
 expect(messages[0].content).toContain('have NOT been computed');expect(messages[0].content).toContain('not a report generator');expect(messages[1].role).toBe('system');expect(messages[1].content).toContain('মকর');
 const manager={generateChat:vi.fn().mockResolvedValue({content:JSON.stringify({reply:'প্রশ্নের উত্তর'})})};
 expect(await generateMayaResult(manager,request)).toEqual({reply:'প্রশ্নের উত্তর'});
 expect(manager.generateChat.mock.calls[0][1]).toMatchObject({task:'reasoning',requirements:{capabilities:['chat','multilingual']}});
});

it('renders sign names, in-sign ascendant degree, rulers and occupants without asking the model to decode indices',()=>{
 const facts=namedChartFacts(body().input.chart,'bn');
 expect(facts.ascendant).toMatchObject({sign:'মকর',signEnglish:'Capricorn',degreeInSign:21});
 expect(facts.houses[0]).toMatchObject({house:1,sign:'মকর',ruler:'শনি',rulerHouse:10,occupants:[]});
});
it('rejects explicit contradictory chart positions, including the reported wrong first house',()=>{
 const chart=body().input.chart;
 for(const reply of ['আপনার লগ্ন কর্কট।','আপনার প্রথম ঘর কর্কট রাশিতে।','Your ascendant is Cancer.','আপনার সূর্য বৃষ রাশিতে।','आपका लग्न कर्क है।'])
  expect(chartReplyConsistent(reply,chart)).toBe(false);
 for(const reply of ['আপনার লগ্ন মকর। প্রথম ঘরে গ্রহ নেই।','Your ascendant is Capricorn.','আপনার সূর্য মেষ রাশিতে।','প্রথম ঘর খালি মানেই খারাপ নয়।'])
  expect(chartReplyConsistent(reply,chart)).toBe(true);
});
it('passes contradiction validation into provider fallback and rejects a bad final reply',async()=>{
 const request=body(),bad={content:JSON.stringify({reply:'আপনার লগ্ন কর্কট।'})};
 const manager={generateChat:vi.fn().mockResolvedValue(bad)};
 await expect(generateMayaResult(manager,request)).rejects.toThrow('MAYA_RESULT_INVALID');
 const validate=manager.generateChat.mock.calls[0][1].validateResponse;
 expect(validate(bad)).toBe(false);
 expect(validate({content:JSON.stringify({reply:'আপনার লগ্ন মকর।'})})).toBe(true);
});

it('applies the Groq budget without dropping supplied chart facts', async()=>{
 vi.stubEnv('GROQ_ENABLED','true');
 try {
  const request=body(),manager={generateChat:vi.fn().mockResolvedValue({content:JSON.stringify({reply:'আপনার লগ্ন মকর।'})})};
  expect(await generateMayaResult(manager,request)).toEqual({reply:'আপনার লগ্ন মকর।'});
  expect(manager.generateChat.mock.calls[0][1]).toMatchObject({preferredProvider:'Groq',maxTokens:768});
  expect(manager.generateChat.mock.calls[0][0].some(m=>m.role==='system'&&m.content.includes('মকর'))).toBe(true);
 } finally {vi.unstubAllEnvs();}
});

it.each([['bn','শনি'],['hi','शनि'],['en','Saturn']])('supplies all twelve houses and exact full natal aspects in %s, including Saturn 10 to 12', (language,saturn)=>{
 const request=body();request.language=language;
 const validated=validateMayaRequest(request);expect(validated.valid).toBe(true);
 const facts=namedChartFacts(validated.data.input.chart,language);
 expect(facts.houses.map(h=>h.house)).toEqual(Array.from({length:12},(_,i)=>i+1));
 const label={bn:"3 নম্বর পূর্ণ দৃষ্টি",hi:"3वीं पूर्ण दृष्टि",en:"full aspect number 3"}[language];
 expect(facts.houses[11].natalAspects).toContainEqual({planet:saturn,id:'Saturn',fromHouse:10,aspectNumber:3,toHouse:12,aspectLabel:label});
 const all=facts.houses.flatMap(h=>h.natalAspects);
 const offsets={Sun:[7],Moon:[7],Mercury:[7],Venus:[7],Mars:[4,7,8],Jupiter:[5,7,9],Saturn:[3,7,10],Rahu:[],Ketu:[]};
 for(const p of request.input.chart.planets){
  const actual=all.filter(a=>a.id===p.id).map(a=>a.aspectNumber).sort((a,b)=>a-b);
  expect(actual).toEqual(offsets[p.id]);
  for(const a of all.filter(a=>a.id===p.id))expect(a.toHouse).toBe((p.house+a.aspectNumber-2)%12+1);
 }
 const messages=buildMayaMessages(validated.data);
 expect(messages[0].content).toContain('Full natal aspects are available');
 expect(messages[0].content).toContain('Use only listed aspects');
 expect(messages[0].content).toContain('NOT a Western angular aspect');
 expect(messages[0].content).toContain('Rahu and Ketu special aspects are not included');
 expect(messages[0].content).toContain('requested response language');
 expect(messages[1].content).toContain(JSON.stringify({planet:saturn,id:'Saturn',fromHouse:10,aspectNumber:3,toHouse:12,aspectLabel:label}));
});

it.each([['bn','জন্মছক: দশম ঘর থেকে শনির তৃতীয় দৃষ্টি দ্বাদশ ঘরে পড়ে।'],['hi','जन्म कुंडली: शनि की तीसरी दृष्टि दसवें भाव से बारहवें भाव पर है।'],['en','Natal: Saturn in house 10 casts its third aspect on house 12.']])('returns one contextual provider response in %s, not a canned interpretation',async(language,reply)=>{
 const request=body();request.language=language;
 const manager={generateChat:vi.fn().mockResolvedValue({content:JSON.stringify({reply})})};
 expect(await generateMayaResult(manager,request)).toEqual({reply});
 expect(manager.generateChat).toHaveBeenCalledTimes(1);
 const [messages,options]=manager.generateChat.mock.calls[0];
 expect(messages[0].content).toContain('Reply in '+({bn:'Bengali',hi:'Hindi',en:'English'})[language]);
 expect(messages[1].content).toContain('"aspectNumber":3,"toHouse":12');
 expect(options.validateResponse({content:JSON.stringify({reply})})).toBe(true);
});

it('keeps Bengali language examples only for Bengali requests, even with a Bengali source question',()=>{
 const examples=require('../ai/bengali/examples.json');
 const fixture=examples.find(entry=>entry.status==='approved'&&/[\u0980-\u09ff]/u.test(entry.variants[0]));
 const request=body();request.input.messages[0].content=fixture.variants[0];
 const guidance='Reviewed Bengali language examples';
 expect(buildMayaMessages(request).some(m=>m.content.startsWith(guidance))).toBe(true);
 for(const language of ['hi','en']){
  request.language=language;
  expect(buildMayaMessages(request).some(m=>m.content.startsWith(guidance))).toBe(false);
 }
});
