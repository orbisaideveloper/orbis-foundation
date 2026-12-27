import {createRequire} from "node:module";
import {randomBytes} from "node:crypto";
import {expect,it,vi} from "vitest";
import express from "express";
import supertest from "supertest";
const require=createRequire(import.meta.url);
const {createMayaRouter}=require("../maya-api.cjs");
const {createMayaAuthorization}=require("../ai/maya/MayaAuthorization.cjs");
const {createReportStore,parseReport,liveSession}=require("../ai/maya/MayaReports.cjs");
const userId="11111111-1111-4111-8111-111111111111";
const sessionId="22222222-2222-4222-8222-222222222222";
const responseId="33333333-3333-4333-8333-333333333333";
const issuer="https://aqcwhqdzniruvoqwfsij.supabase.co";
// Generate an ephemeral synthetic password for the injected fake database only.
function fixtureDbUrl(path="/moderation") {
 const url=new URL("postgresql://db.invalid"+path);
 url.username="test";
 url.password=randomBytes(16).toString("hex");
 return url.href;
}
const env={SUPABASE_URL:issuer,MAYA_REPORTS:"enabled",MAYA_REPORT_DATABASE_URL:fixtureDbUrl()};
const capability="general.chat";
const body={version:"maya.v1",capability,language:"en",input:{messages:[{role:"user",content:"fixture"}]}};
const status={version:"maya.report.v1",capability,responseId};
const report={...status,reason:"unsafe"};
const result={id:responseId,state:"queued"};
const token=(patch={})=>"Bearer header."+Buffer.from(JSON.stringify({sub:userId,iss:issuer+"/auth/v1",session_id:sessionId,role:"authenticated",exp:Math.floor(Date.now()/1000)+60,...patch})).toString("base64url")+".fixture";
function setup(options={}){
 const providerManager={generateChat:vi.fn().mockResolvedValue({content:'{"reply":"hello"}'})};
 const authorizeCapability=vi.fn().mockResolvedValue(true);
 const reportStore=vi.fn().mockResolvedValue(result);
 const authMiddleware=(req,_res,next)=>{req.publicUser={id:userId};next()};
 const app=express();
 app.use("/api/maya",createMayaRouter({providerManager,authorizeCapability,reportStore,authMiddleware,allowedOrigins:["https://localhost"],...options}));
 const send=(path="/report",access=token())=>supertest(app).post("/api/maya"+path).set("Origin","https://localhost").set("Authorization",access);
 return {send,reportStore,providerManager,authorizeCapability,app};
}
it("preserves strict legacy keys, opts in explicitly and never uses a trace as proof",async()=>{
 const {send,app,reportStore}=setup();
 const legacy=await send("/request").send(body);
 expect(Object.keys(legacy.body).sort()).toEqual(["capability","language","result","success","version"]);
 expect(reportStore).not.toHaveBeenCalled();
 expect((await supertest(app).options("/api/maya/request").set("Origin","https://localhost")).headers["access-control-allow-headers"]).toContain("X-Maya-Receipt");
 reportStore.mockResolvedValueOnce(responseId);
 const response=await send("/request").set("X-Maya-Receipt","v1").send(body);
 expect(response.body).toEqual({...legacy.body,responseId});
 expect(reportStore).toHaveBeenCalledExactlyOnceWith(userId,capability);
 expect(response.headers["x-request-id"]).not.toBe(responseId);
 expect((await send("/request").set("X-Maya-Receipt","v2").send(body)).status).toBe(400);
 expect((await send().set("X-Maya-Receipt","v1").send(report)).status).toBe(400);
});
it("does not start inference when reporting or receipt setup is unavailable",async()=>{
 const {send,providerManager}=setup({reportStore:undefined});
 expect((await send("/request").set("X-Maya-Receipt","v1").send(body)).status).toBe(503);
 expect((await send().send(report)).status).toBe(503);
 expect(providerManager.generateChat).not.toHaveBeenCalled();
});
it("accepts bounded consent, authorizes status and hides absent or foreign records",async()=>{
 const {send,reportStore,authorizeCapability,providerManager}=setup();
 const response=await send().send({...report,excerpt:" safe ",consent:true});
 expect(response.body).toEqual({version:status.version,success:true,report:result});
 expect(reportStore).toHaveBeenCalledWith(userId,capability,{...report,excerpt:"safe",consent:true});
 expect(authorizeCapability).toHaveBeenCalledWith({userId,capability,projectId:"orbis-maya",sessionId});
 expect((await send("/report/status").send(status)).status).toBe(200);
 reportStore.mockResolvedValueOnce(null);
 expect((await send().send(report)).status).toBe(404);
 reportStore.mockRejectedValueOnce(new Error("private"));
 const unavailable=await send().send(report);
 expect(unavailable.status).toBe(503);expect(unavailable.text).not.toContain("private");
 authorizeCapability.mockResolvedValueOnce(false);
 expect((await send().send(report)).status).toBe(403);
 expect((await send().set("Origin","https://localhost.invalid").send(report)).status).toBe(403);
 expect(providerManager.generateChat).not.toHaveBeenCalled();
});
it("rejects invalid fields and session claims without contacting policy",async()=>{
 expect(parseReport(null,false)).toBeNull();
 expect(parseReport(report,false)).toEqual(report);
 for(const patch of [{version:"old"},{responseId:1},{responseId:"forged"},{capability:"no"},{reason:"no"},{userId},{excerpt:"x"},{consent:false,excerpt:"x"},{consent:true,excerpt:1},{consent:true,excerpt:" "},{consent:true,excerpt:"x".repeat(501)},{consent:true,excerpt:"x\ny"}])
  expect(parseReport({...report,...patch},false)).toBeNull();
 expect(parseReport(report,true)).toBeNull();
 const {send,authorizeCapability}=setup();
 expect((await send().send({...report,userId})).status).toBe(400);
 expect((await send("/report",token({sub:"other"})).send(report)).status).toBe(401);
 for(const access of [undefined,"Basic x","Bearer bad","Bearer "+"x".repeat(8200),...([{iss:"wrong"},{role:"anon"},{exp:null},{exp:1},{session_id:3},{session_id:"bad"}].map(token))])
  expect(liveSession({get:()=>access},userId)).toBeNull();
 expect(authorizeCapability).not.toHaveBeenCalled();
});
it("validates exact own fields independent of order and rejects crafted keys",()=>{
 expect(parseReport({responseId,version:status.version,capability,reason:"unsafe"},false)).toEqual(report);
 expect(parseReport({...status,["reason,extra"]:"unsafe"},false)).toBeNull();
 expect(parseReport({...report,extra:true},false)).toBeNull();
 expect(parseReport({...status},true)).toEqual(status);
 expect(parseReport(Object.assign(Object.create({reason:"unsafe"}),status,{extra:true}),false)).toBeNull();
 expect(parseReport({...report,consent:true,excerpt:"safe",extra:true},false)).toBeNull();
});
it("limits intake before durable storage",async()=>{
 const {send,reportStore}=setup({maxRequests:1});
 expect((await send().send(report)).status).toBe(200);
 expect((await send().send(report)).status).toBe(429);
 expect(reportStore).toHaveBeenCalledOnce();
});
it("binds the service-only session assertion and rejects legacy or mismatched echoes",async()=>{
 const request={userId,sessionId,projectId:"orbis-maya",capability};
 const approved={...request,authIssuer:issuer,version:"maya.access.v1",orbisIdentityId:"33333333-3333-7333-8333-333333333333",allowed:true};
 const fetchImpl=vi.fn();
 const authorize=createMayaAuthorization({env:{...env,MAYA_MEMBERSHIP_URL:"https://example.test/access",MAYA_MEMBERSHIP_SOURCE_PROJECT_ID:"foundation",MAYA_MEMBERSHIP_SERVICE_KEY:"fixture"},fetchImpl});
 for(const value of [undefined,"other",sessionId]){
  fetchImpl.mockResolvedValueOnce(Response.json({...approved,sessionId:value}));
  if(value===sessionId)expect(await authorize(request)).toBe(true);
  else await expect(authorize(request)).rejects.toThrow();
 }
 expect(fetchImpl.mock.calls[0][1].headers["x-orbis-maya-session"]).toBe(sessionId);
});
it("constrains database setup, minimizes intake and validates stored receipt shape",async()=>{
 for(const change of [{MAYA_REPORTS:""},{SUPABASE_URL:"wrong"},{MAYA_REPORT_DATABASE_URL:""}])expect(createReportStore({...env,...change})).toBeUndefined();
 for(const target of ["malformed","http://db","postgresql://db/path?sslmode=disable","postgresql://db/path#x","postgresql://db/path","postgresql://name@db/path",fixtureDbUrl("/")])
  expect(createReportStore({...env,MAYA_REPORT_DATABASE_URL:target})).toBeUndefined();
 const query=vi.fn();
 class Fake {
  constructor(options){expect(options.ssl).toEqual({rejectUnauthorized:true});expect(options.connectionString).toBe(env.MAYA_REPORT_DATABASE_URL)}
  on(_event,listener){listener()}
  query(...args){return query(...args)}
 }
 const store=createReportStore(env,Fake);
 const next=value=>query.mockResolvedValueOnce({rows:[{trusted:true,result:value}]});
 next(responseId);expect(await store(userId,capability)).toBe(responseId);
 expect(query.mock.calls[0][1][0]).toMatch(/^[a-f0-9]{64}$/);
 expect(query.mock.calls[0][0]).toContain("current_user='maya_report_api' and session_user='maya_report_api'");
 expect(query.mock.calls[0][0]).toContain("case when trusted then maya_safety.intake");
 for(const trusted of [false,null,undefined]){
  query.mockResolvedValueOnce({rows:[{trusted,result:responseId}]});
  await expect(store(userId,capability)).rejects.toThrow("Invalid moderation database role");
 }
 next({...result,secret:"private"});expect(await store(userId,capability,report)).toEqual(result);
 next(null);expect(await store(userId,capability,status)).toBeNull();
 for(const invalid of [{},{id:"bad"},{...result,state:"other"}]){
  next(invalid);await expect(store(userId,capability,status)).rejects.toThrow();
 }
 next(null);await expect(store(userId,capability)).rejects.toThrow();
 query.mockResolvedValueOnce({rows:[]});await expect(store(userId,capability,status)).rejects.toThrow();
});
it("uses the configured origin default and forwards errors once headers have gone out",async()=>{
 vi.stubEnv("MAYA_ALLOWED_ORIGINS",undefined)
 const closed=express();
 closed.use(createMayaRouter());
 expect((await supertest(closed).options("/request").set("Origin","https://localhost")).status).toBe(403);
 vi.stubEnv("MAYA_ALLOWED_ORIGINS","https://localhost, https://other.invalid")
 try {
  const app=express();
  app.use(createMayaRouter({authorizeCapability:vi.fn(), authMiddleware(_req,res,next){
   res.write("started"); next(new Error("private"));
  }}));
  app.use((_error,_req,res,_next)=>res.end("-handled"));
  const response=await supertest(app).post("/request").set("Origin","https://localhost").send(body);
  expect(response.text).toBe("started-handled");
 } finally {vi.unstubAllEnvs()}
});
it("surfaces durable abuse limits without echoing storage details",async()=>{
 const {send,reportStore}=setup();
 reportStore.mockRejectedValueOnce(Object.assign(new Error("private"),{code:"P0429"}));
 const response=await send().send(report);
 expect(response.status).toBe(429);
 expect(response.text).not.toContain("private");
});
