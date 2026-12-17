"use strict";
const crypto=require("node:crypto"), fs=require("node:fs"), path=require("node:path");
const C=require("./estimating-core");
const empty=()=>({book:null,brand:null,jobs:{},proposals:{}});
function fileStore(file){
 let data=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,"utf8")):{};
 return {
 read:async id=>structuredClone(data[id]||empty()),
 update:async(id,fn)=>{const s=structuredClone(data[id]||empty());const result=fn(s);const next={...data,[id]:s};fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file+".tmp",JSON.stringify(next),{mode:0o600});fs.renameSync(file+".tmp",file);data=next;return result;},
 find:async token=>{for(const [id,s] of Object.entries(data)) if(s.proposals[token])return id;return null;}
 };
}
function postgresStore(pool){
 return {
 schema:()=>pool.query("CREATE TABLE IF NOT EXISTS contractor_estimate_workspace (company_id INTEGER PRIMARY KEY REFERENCES companies(id), data JSONB NOT NULL DEFAULT '{}'::jsonb)"),
 read:async id=>{const r=await pool.query("SELECT data FROM contractor_estimate_workspace WHERE company_id=$1",[id]);return {...empty(),...r.rows[0]?.data};},
 update:async(id,fn)=>{const c=await pool.connect();try{await c.query("BEGIN");await c.query("INSERT INTO contractor_estimate_workspace(company_id) VALUES($1) ON CONFLICT DO NOTHING",[id]);const r=await c.query("SELECT data FROM contractor_estimate_workspace WHERE company_id=$1 FOR UPDATE",[id]);const s={...empty(),...r.rows[0].data};const result=fn(s);await c.query("UPDATE contractor_estimate_workspace SET data=$2 WHERE company_id=$1",[id,JSON.stringify(s)]);await c.query("COMMIT");return result;}catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}},
 find:async token=>{const r=await pool.query("SELECT company_id FROM contractor_estimate_workspace WHERE (data->'proposals') ? $1 LIMIT 1",[token]);return r.rows[0]?.company_id??null;}
 };
}
function mount({app,store,authCompany,limiter,analyze,preview=false}){
 const root="/api/estimator", auth=async(req,res,next)=>{try{const company=await authCompany(req);if(!company||company.deleted_at||["revoked","deleted","suspended"].includes(company.account_status))throw C.err("Sign in to your contractor account.",401);req.company=company;next();}catch(e){res.status(e.status||500).json({error:e.status?e.message:"Unable to sign in."});}};
 const wrap=fn=>async(req,res)=>{res.set("Cache-Control","no-store");try{res.json(await fn(req));}catch(e){res.status(e.status||500).json({error:e.status?e.message:"Unable to complete that action."});if(!e.status)console.error("[estimator]",e.code||e.name);}};
 const now=()=>new Date().toISOString(), id=()=>crypto.randomUUID(), token=()=>crypto.randomBytes(32).toString("base64url");
 app.get(root+"/session",auth,wrap(async r=>({preview,company:r.company.name})));
 app.get(root+"/workspace",auth,wrap(async r=>{const s=await store.read(r.company.id);return {...s,proposals:Object.values(s.proposals).map(p=>({...p})),book:s.book};}));
 app.put(root+"/settings",auth,wrap(r=>store.update(r.company.id,s=>{s.book=C.book(r.body.book);s.brand={name:C.text(r.body.brand?.name,120)||r.company.name,phone:C.text(r.body.brand?.phone,40),email:C.text(r.body.brand?.email,180)};return {saved:true};})));
 app.post(root+"/jobs",auth,wrap(r=>store.update(r.company.id,s=>{const j=C.cleanJob(r.body);const jid=id();s.jobs[jid]={...j,id:jid,createdAt:now(),updatedAt:now(),version:1};return s.jobs[jid];})));
 app.put(root+"/jobs/:id",auth,wrap(r=>store.update(r.company.id,s=>{const old=s.jobs[r.params.id];if(!old)throw C.err("Job not found.",404);if(old.version!==r.body.version)throw C.err("This job changed. Reload before editing.",409);const j=C.cleanJob(r.body);s.jobs[old.id]={...j,id:old.id,createdAt:old.createdAt,updatedAt:now(),version:old.version+1};return s.jobs[old.id];})));
 app.post(root+"/calculate",auth,wrap(async r=>{const s=await store.read(r.company.id);if(!s.book)throw C.err("Set up your price book first.");return C.calculate(C.cleanJob(r.body),s.book);}));
 app.post(root+"/analyze",limiter,auth,wrap(async r=>{
  if(!analyze)throw C.err("Photo AI is not configured in this environment. Add your own observations; uncertain jobs need inspection.",503);
  const pics=r.body.photos;if(!Array.isArray(pics)||pics.length<1||pics.length>4||pics.some(p=>typeof p!=="string"||p.length>1000000||!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(p)))throw C.err("Add 1–4 supported photos.");
  return analyze(pics);
 }));
 app.post(root+"/jobs/:id/proposals",auth,wrap(r=>store.update(r.company.id,s=>{
  const j=s.jobs[r.params.id];if(!j)throw C.err("Save your job first.",404);
  if(r.body.version!==j.version)throw C.err("Save the current version of the job first.",409);
  if(!s.book)throw C.err("Set up your price book first.");
  const result=C.calculate(j,s.book);if(result.blocked)throw C.err("Inspection required. A price cannot be issued for this job.");
  if(Object.values(s.proposals).some(p=>p.jobId===j.id&&p.status==="sent"&&new Date(p.expiresAt)>new Date()))throw C.err("An open proposal already exists. Withdraw it before issuing another.",409);
  const t=token(), stamp=now(); const p={id:id(),token:t,jobId:j.id,jobVersion:j.version,brand:s.brand||{name:r.company.name},customer:j.customer,address:j.address,title:j.title||"Tree service proposal",notes:j.notes,issuedAt:stamp,expiresAt:new Date(Date.now()+30*864e5).toISOString(),status:"sent",followUpAt:new Date(Date.now()+3*864e5).toISOString(),...result};
  s.proposals[t]=p;return p;
 })));
 app.post(root+"/proposals/:id/action",auth,wrap(r=>store.update(r.company.id,s=>{
  const p=Object.values(s.proposals).find(p=>p.id===r.params.id);if(!p)throw C.err("Proposal not found.",404);
  if(p.status!=="sent")throw C.err("Proposal is closed.",409);
  if(r.body.action==="withdraw")p.status="withdrawn";
  else if(r.body.action==="followed-up"){p.lastFollowUpAt=now();p.followUpAt=new Date(Date.now()+3*864e5).toISOString();}
  else throw C.err("Unknown action.");return p;
 })));
 const lookup=async t=>{if(!/^[A-Za-z0-9_-]{43}$/.test(t))throw C.err("Proposal not found.",404);const cid=await store.find(t);if(cid==null)throw C.err("Proposal not found.",404);return cid;};
 app.get(root+"/public/:token",limiter,wrap(async r=>{const cid=await lookup(r.params.token);const s=await store.read(cid);return C.publicProposal(s.proposals[r.params.token]);}));
 app.post(root+"/public/:token/decision",limiter,wrap(async r=>{const cid=await lookup(r.params.token);return store.update(cid,s=>{const p=C.sign(s.proposals[r.params.token],r.body);s.proposals[r.params.token]=p;return C.publicProposal(p);});}));
}
function aiAnalyzer(key){
 return key?async pics=>{
  const content=pics.map(p=>({type:"image",source:{type:"base64",media_type:p.slice(5,p.indexOf(";")),data:p.split(",")[1]}}));
  content.push({type:"text",text:"Return JSON only: {species:string,notes:string,uncertain:boolean,conditions:[{text:string,severity:'ok'|'watch'|'severe'}]}. Describe visible features, possible species, access, scope considerations; never certify safety or suggest a price. Mark uncertain if scale, access or hazards cannot be assessed. Power lines, unstable trees, structures and hanging limbs require professional inspection."});
  try{const r=await fetch("https://api.anthropic.com/v1/messages",{method:"POST",headers:{"x-api-key":key,"anthropic-version":"2023-06-01","content-type":"application/json"},body:JSON.stringify({model:"claude-sonnet-4-6",max_tokens:650,messages:[{role:"user",content}]}),signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error();const d=await r.json(),a=JSON.parse(d.content.find(x=>x.type==="text").text.replace(/^```(?:json)?| ```$/g,"").replace(/```$/,"").trim());if(!Array.isArray(a.conditions)||typeof a.species!=="string"||typeof a.notes!=="string")throw Error();return {species:a.species,notes:a.notes,uncertain:a.uncertain!==false,conditions:a.conditions};}catch{throw C.err("Photo analysis unavailable. Do not rely on an incomplete result.",502);}
 }:null;
}
module.exports={mount,fileStore,postgresStore,aiAnalyzer};
