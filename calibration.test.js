"use strict";
const test=require("node:test"),a=require("node:assert/strict"),C=require("./calibration");
const row={contractor_id:"company-01",job_id:"job-01",market:"Nashville",date:"2026-12-01",services:["removal"],tree_count:1,contractor_estimated_price:1000,accepted_price:900,actual_job_cost:650,outcome:"completed",hazard:false,canopybid_low:800,canopybid_high:1200,canopybid_engine_version:"demo-v1"};
const parse=r=>C.prepare(JSON.stringify(r),"jsonl");
test("strict anonymous validation and nonnegative costs",()=>{a.equal(parse(row).errors.length,0);for(const r of [{...row,customer_name:"X"},{...row,actual_job_cost:-1},{...row,outcome:"lost"},{...row,date:"2026-02-31"},{...row,market:"Atlanta"},{...row,hazard:"no"},{...row,canopybid_high:1}])a.equal(parse(r).errors.length,1);});
test("malformed and duplicate jobs fail",()=>{a.throws(()=>C.prepare("{x","jsonl"));a.equal(C.prepare(JSON.stringify(row)+"\n"+JSON.stringify(row),"jsonl").errors.length,1);});
test("CSV imports typed values, rejects extra fields",()=>{const r=C.prepare("contractor_id,job_id,market,date,services,tree_count,contractor_estimated_price,outcome,hazard\nA,B,Memphis,2026-12-01,removal|stump,2,1000,pending,false","csv");a.equal(r.errors.length,0);a.equal(r.rows[0].hazard,false);a.deepEqual(r.rows[0].services,["removal","stump"]);a.throws(()=>C.prepare("name,job_id\nX,Y","csv"));});
test("holdout split stable; training excluded; unsafe predictions excluded",()=>{const r=Array.from({length:200},(_,i)=>C.validate({...row,job_id:"job-"+i}));a.deepEqual(r.map(x=>x.split),r.map((_,i)=>C.validate({...row,job_id:"job-"+i}).split));const s=C.summary(r);a.ok(s.holdout>0&&s.train>0);a.equal(s.versions[0].estimate.count,s.holdout);a.equal(s.versions[0].estimate.coverage,100);const unsafe=C.summary([{...r[0],split:"holdout",hazard:true}]);a.equal(unsafe.unsafePredictions,1);a.equal(unsafe.versions[0].estimate.count,0);});
test("accepted price and contractor estimate measured separately; no invented metric",()=>{const r={...row,split:"holdout"};const s=C.summary([r]);a.equal(s.versions[0].estimate.medianAPE,0);a.equal(s.versions[0].accepted.medianAPE,11.1);a.deepEqual(C.metric([],"accepted_price"),{count:0});});
test("import endpoint enforces auth, preview vs commit, and duplicate rejection",async()=>{
 const routes={},data=[];const app={get:(p,h)=>routes["GET "+p]=h,post:(p,h)=>routes["POST "+p]=h};
 const c={query:async(sql,args)=>{
  if(sql.includes("SELECT contractor_id"))return{rows:data.filter(r=>r.dataset===args[0])};
  if(sql.includes("INSERT INTO calibration_jobs"))data.push({dataset:args[0],contractor_id:args[1],job_id:args[2],data:JSON.parse(args[3])});
  return {rows:[]};},release(){}};
 const pool={connect:async()=>c,query:async(sql,args)=>({rows:data.filter(r=>r.dataset===args[0]).map(r=>({data:r.data}))})};
 C.mount(app,pool,req=>req.ok===true);
 async function call(method,path,body={},ok=true,query={}){const r={body,query,ok},out={status:200},res={set(){return this;},status(x){out.status=x;return this;},json(x){out.body=x;return this;}};await routes[method+" "+path](r,res);return out;}
 const base={dataset:"fictional",format:"jsonl",text:JSON.stringify(row)};
 a.equal((await call("POST","/api/calibration/import",base,false)).status,401);
 a.equal((await call("POST","/api/calibration/import",base)).body.valid,true);a.equal(data.length,0);
 a.equal((await call("POST","/api/calibration/import",{...base,commit:true})).body.committed,true);a.equal(data.length,1);
 a.equal((await call("POST","/api/calibration/import",{...base,commit:true})).body.valid,false);a.equal(data.length,1);
 a.equal((await call("GET","/api/calibration/report",{},true,{dataset:"real"})).body.records,0);
 a.equal((await call("GET","/api/calibration/report",{},true,{dataset:"fictional"})).body.records,1);
 a.equal((await call("GET","/api/calibration/export",{},true,{dataset:"fictional",split:"backup"})).body.rows.length,1);
});
