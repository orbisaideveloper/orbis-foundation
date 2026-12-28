import { createRequire } from "node:module";
import { expect, it, vi } from "vitest";
import express from "express";
import supertest from "supertest";
const require = createRequire(import.meta.url);
const { createMayaRuntime } = require("../ai/maya/MayaCentralRuntime.cjs");
const { createMayaRouter } = require("../maya-api.cjs");
const { createAuthenticatedUserMiddleware } = require("../admin-auth.cjs");
const { createMayaAuthorization } = require("../ai/maya/MayaAuthorization.cjs");
const issuer="https://aqcwhqdzniruvoqwfsij.supabase.co";
const userId="11111111-1111-4111-8111-111111111111";
const sessionId="22222222-2222-4222-8222-222222222222";
const identity="33333333-3333-7333-8333-333333333333";
const env={MAYA_CENTRAL_AUTH:"enabled",MAYA_CENTRAL_PUBLISHABLE_KEY:"sb_publishable_synthetic_fixture",MAYA_CENTRAL_MEMBERSHIP_SERVICE_KEY:"fixture_key_abcdefghijklmnopqrstuvwxyz0123456789",SUPABASE_URL:"https://legacy.invalid",SUPABASE_ANON_KEY:"legacy",MAYA_ALLOWED_ORIGINS:"https://prior.example"};
const token=(patch={})=>"header."+Buffer.from(JSON.stringify({sub:userId,iss:issuer+"/auth/v1",role:"authenticated",session_id:sessionId,exp:Math.floor(Date.now()/1000)+600,...patch})).toString("base64url")+".fixture";
const body=()=>({version:"maya.v1",capability:"general.chat",language:"bn",input:{messages:[{role:"user",content:"fixture"}]}});
function fixture(overrides={}){
 const getUser=vi.fn().mockResolvedValue({data:{user:{id:userId,email:"fixture@example.test"}},error:null});
 const createClient=vi.fn(()=>({auth:{getUser}}));
 const providerManager={generateChat:vi.fn().mockResolvedValue({content:'{"reply":"fixture reply"}'})};
 const fetchImpl=vi.fn(async(_url,init)=>{
   const request=JSON.parse(init.body);
   return Response.json({version:"maya.access.v1",authIssuer:issuer,userId,projectId:"orbis-maya",capability:request.capability,allowed:true,orbisIdentityId:identity,sessionId});
 });
 const legacyAuth=vi.fn();
 const runtime=createMayaRuntime({env,legacyAuth,makeAuth:options=>createAuthenticatedUserMiddleware({...options,createClient}),makePolicy:options=>createMayaAuthorization({...options,fetchImpl}),makeReports:()=>undefined,...overrides});
 const app=express();app.use("/api/maya",createMayaRouter({...runtime,providerManager}));
 const send=(jwt=token())=>supertest(app).post("/api/maya/request").set("Origin","https://localhost").set("Authorization","Bearer "+jwt).send(body());
 return {app,send,providerManager,fetchImpl,createClient,getUser,runtime,legacyAuth};
}
it("pins only Maya to Central Auth and the session-bound product policy",async()=>{
 const f=fixture();const result=await f.send();
 expect(result.status).toBe(200);
 expect(result.body).toEqual({version:"maya.v1",success:true,capability:"general.chat",language:"bn",result:{reply:"fixture reply"}});
 expect(f.createClient.mock.calls[0].slice(0,2)).toEqual([issuer,env.MAYA_CENTRAL_PUBLISHABLE_KEY]);
 expect(f.getUser).toHaveBeenCalledOnce();
 expect(f.fetchImpl.mock.calls[0][0]).toBe(issuer+"/functions/v1/orbis-maya-access");
 const request=f.fetchImpl.mock.calls[0][1];
 expect(request.headers["x-orbis-maya-session"]).toBe(sessionId);
 expect(JSON.parse(request.body)).toEqual({version:"maya.access.v1",sourceProjectId:"orbis-admin",authIssuer:issuer,userId,projectId:"orbis-maya",capability:"general.chat"});
 expect(f.providerManager.generateChat).toHaveBeenCalledOnce();
 expect(f.legacyAuth).not.toHaveBeenCalled();
 expect(result.text).not.toContain(env.MAYA_CENTRAL_MEMBERSHIP_SERVICE_KEY);
});
it.each([{iss:"https://legacy.invalid/auth/v1"},{session_id:null},{sub:"other"},{role:"anon"},{exp:0}])("denies invalid or foreign session claims before permission and inference: %j",async patch=>{
 const f=fixture();expect((await f.send(token(patch))).status).toBe(401);
 expect(f.fetchImpl).not.toHaveBeenCalled();expect(f.providerManager.generateChat).not.toHaveBeenCalled();
});
it("denies a valid bearer without a capability grant or independently verified session",async()=>{
 const f=fixture();
 f.fetchImpl.mockResolvedValueOnce(Response.json({version:"maya.access.v1",authIssuer:issuer,userId,projectId:"orbis-maya",capability:"general.chat",allowed:false}));
 expect((await f.send()).body.error.code).toBe("MAYA_CAPABILITY_DENIED");
 f.fetchImpl.mockResolvedValueOnce(Response.json({version:"maya.access.v1",authIssuer:issuer,userId,projectId:"orbis-maya",capability:"general.chat",allowed:true,orbisIdentityId:identity}));
 expect((await f.send()).status).toBe(503);
 expect(f.providerManager.generateChat).not.toHaveBeenCalled();
});
it("allows the exact Android origin and keeps existing explicit origins without accepting arbitrary origins",async()=>{
 const f=fixture();
 expect((await supertest(f.app).options("/api/maya/request").set("Origin","https://localhost")).status).toBe(204);
 expect((await supertest(f.app).options("/api/maya/request").set("Origin","https://prior.example")).status).toBe(204);
 expect((await supertest(f.app).options("/api/maya/request").set("Origin","https://localhost.attacker.invalid")).status).toBe(403);
 expect(f.providerManager.generateChat).not.toHaveBeenCalled();
});
it.each([{MAYA_CENTRAL_PUBLISHABLE_KEY:undefined},{MAYA_CENTRAL_PUBLISHABLE_KEY:"sb_secret_private"},{MAYA_CENTRAL_MEMBERSHIP_SERVICE_KEY:undefined},{MAYA_CENTRAL_MEMBERSHIP_SERVICE_KEY:"sb_secret_abcdefghijklmnopqrstuvwxyz0123456789"},{MAYA_CENTRAL_MEMBERSHIP_SERVICE_KEY:"sb_publishable_abcdefghijklmnopqrstuvwxyz0123456789"}])("fails closed when central configuration is incomplete or unsafe: %j",async patch=>{
 const f=fixture({env:{...env,...patch}});
 expect((await f.send()).status).toBe(403);
 expect(f.legacyAuth).not.toHaveBeenCalled();
 expect(f.fetchImpl).not.toHaveBeenCalled();
 expect(f.providerManager.generateChat).not.toHaveBeenCalled();
});
it("keeps existing auth and policy entirely unchanged when the Central switch is off",()=>{
 const legacyAuth=vi.fn(),makePolicy=vi.fn().mockReturnValue("original-policy"),makeReports=vi.fn().mockReturnValue("original-reports"),makeAuth=vi.fn();
 const legacyEnv={...env,MAYA_CENTRAL_AUTH:""};
 const runtime=createMayaRuntime({env:legacyEnv,legacyAuth,makePolicy,makeReports,makeAuth});
 expect(runtime).toEqual({authMiddleware:legacyAuth,authorizeCapability:"original-policy",reportStore:"original-reports"});
 expect(makePolicy).toHaveBeenCalledWith({env:legacyEnv});
 expect(makeReports).toHaveBeenCalledWith(legacyEnv);
 expect(makeAuth).not.toHaveBeenCalled();
});
