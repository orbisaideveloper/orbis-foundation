const { z } = require("zod");
const ruleVersion = "parashara-samhita-v1";
const signs = ["Mars","Venus","Mercury","Moon","Sun","Mercury","Venus","Mars","Jupiter","Saturn","Saturn","Jupiter"];
const cycle = ["Ketu","Venus","Sun","Moon","Mars","Rahu","Jupiter","Saturn","Mercury"];
const years = [7,20,6,10,7,18,16,19,17];
const yearMs = 365.25 * 86400000;
const extras = { Mars:[3,7], Jupiter:[4,8], Saturn:[2,9] };
const favorable = {Sun:[3,6,10,11],Moon:[1,3,6,7,10,11],Mars:[3,6,11],Mercury:[2,4,6,8,10,11],Jupiter:[2,5,7,9,11],Venus:[1,2,3,4,5,8,9,11,12],Saturn:[3,6,11]};
const exalted = {Sun:0,Moon:1,Mars:9,Mercury:5,Jupiter:3,Venus:11,Saturn:6};

function currentContextSchema(chartFacts, ids) {
  const id = z.enum(ids), house = z.number().int().min(1).max(12), sign = z.number().int().min(0).max(11);
  const period = z.object({lord:id,startMs:z.number().int(),endMs:z.number().int()}).strict();
  const relat = {id,occupies:z.boolean(),owns:z.boolean(),aspects:z.boolean()};
  const contact=z.object(relat).strict();
  const transit=z.object({id,house,sign,degree:z.number().min(0).lt(30),moonHouse:house,traditional:z.enum(["supportive","caution","unrated"])}).strict();
  return z.object({
    version:z.literal(ruleVersion),at:z.iso.datetime(),sky:chartFacts,
    periods:z.object({maha:period,antara:period,pratyantara:period}).strict(),
    transits:z.array(transit).length(9), houses:z.array(z.object({
      house,periodLinks:z.array(z.object({level:z.number().int().min(0).max(2),...relat}).strict()).max(3),
      transitLinks:z.array(z.object({planet:transit,contacts:contact}).strict()).max(9),
    }).strict()).length(12),
    natalDignities:z.array(z.object({id,dignity:z.enum(["exalted","debilitated","own","other","unrated"])}).strict()).length(3),
    sadeSati:z.enum(["before","same","after","outside"]),moonSign:sign,
  }).strict();
}
function equal(a,b) {
  if (a===b) return true;
  if (!a||!b||typeof a!=="object"||typeof b!=="object") return false;
  if (Array.isArray(a)!==Array.isArray(b)) return false;
  const ak=Object.keys(a),bk=Object.keys(b);
  return ak.length===bk.length&&ak.every(key=>Object.hasOwn(b,key)&&equal(a[key],b[key]));
}
function child(period,at){
  const first=cycle.indexOf(period.lord),span=period.endMs-period.startMs;
  let start=period.startMs,total=0;
  for(let i=0;i<9;i++){
    const index=(first+i)%9;total+=years[index];
    const end=period.startMs+Math.round(span*total/120);
    if(start<=at&&at<end)return {lord:cycle[index],startMs:start,endMs:end};
    start=end;
  }
  return null;
}
function expectedPeriods(natal,at){
  const birth=Date.parse(natal.utc),moon=natal.planets.find(p=>p.id==="Moon");
  if(at<birth)return null;
  const n=Array.from({length:108},(_,i)=>(i+1)*10/3).findIndex(end=>moon.longitude<end);
  const nak=Math.floor(n/4),first=nak%9,full=years[first]*yearMs;
  const elapsed=Math.min(full-1,Math.round(full*((moon.longitude-nak*40/3)/(40/3))));
  let start=birth-elapsed;
  for(let i=0;i<10;i++){
    const index=(first+i)%9,end=start+years[index]*yearMs;
    if(start<=at&&at<end){
      const maha={lord:cycle[index],startMs:start,endMs:end},antara=child(maha,at),pratyantara=antara&&child(antara,at);
      return {maha,antara,pratyantara};
    }
    start=end;
  }
  return null;
}
// Same whole-sign full Parashari aspect convention as Astro: nodes are excluded
// because their special aspects differ across schools. The ordinal includes the
// occupied house (offset 6 = 7th aspect), wrapping at house 12.
function fullAspectTargets(planet) {
  if (["Rahu","Ketu"].includes(planet.id)) return [];
  return [6,...(extras[planet.id]||[])].map(offset=>({
    fromHouse:planet.house,aspectNumber:offset+1,toHouse:(planet.house-1+offset)%12+1
  }));
}
function relation(planet,house,asc){
  return {id:planet.id,occupies:planet.house===house,owns:signs[(asc+house-1)%12]===planet.id,
    aspects:fullAspectTargets(planet).some(aspect=>aspect.toHouse===house)};
}
function dignity(planet){
  const ex=exalted[planet.id];
  if(ex===undefined)return "unrated";
  if(planet.sign===ex)return "exalted";
  if(planet.sign===(ex+6)%12)return "debilitated";
  return signs[planet.sign]===planet.id?"own":"other";
}
function currentContextConsistent(natal,current){
  if(natal.engine!=="NASA JPL DE440s + IAU 2006/2000A"||current.sky.engine!==natal.engine||current.sky.method!==natal.method)return false;
  const at=Date.parse(current.at);
  const year=new Date(at).getUTCFullYear();
  if(at!==Date.parse(current.sky.utc)||year<1900||year>2100)return false;
  const periods=expectedPeriods(natal,at);
  if(!periods||!equal(periods,current.periods))return false;
  const asc=Math.floor(natal.ascendant/30),moon=natal.planets.find(p=>p.id==="Moon"),saturn=current.sky.planets.find(p=>p.id==="Saturn");
  const distance=(saturn.sign-moon.sign+12)%12,phase=distance===11?"before":distance===0?"same":distance===1?"after":"outside";
  if(current.moonSign!==moon.sign||current.sadeSati!==phase)return false;
  const active=[periods.maha.lord,periods.antara.lord,periods.pratyantara.lord];
  const transits=current.sky.planets.map(p=>{
    const moonHouse=(p.sign-moon.sign+12)%12+1,rules=favorable[p.id];
    return {id:p.id,house:(p.sign-asc+12)%12+1,sign:p.sign,degree:p.degree,moonHouse,traditional:rules?(rules.includes(moonHouse)?"supportive":"caution"):"unrated"};
  });
  if(!equal(transits,current.transits))return false;
  const dignities=active.map(id=>({id,dignity:dignity(natal.planets.find(p=>p.id===id))}));
  if(!equal(dignities,current.natalDignities))return false;
  return current.houses.every((entry,i)=>{
    const house=i+1;
    const periodLinks=active.map((id,level)=>({level,...relation(natal.planets.find(p=>p.id===id),house,asc)})).filter(r=>r.owns||r.occupies||r.aspects);
    const transitLinks=transits.map(planet=>({planet,contacts:relation(planet,house,asc)})).filter(t=>t.contacts.occupies||t.contacts.aspects);
    return entry.house===house&&equal(periodLinks,entry.periodLinks)&&equal(transitLinks,entry.transitLinks);
  });
}
module.exports={currentContextSchema,currentContextConsistent,fullAspectTargets};
