"use strict";
const crypto=require("node:crypto");
const markets=["Nashville","Knoxville","Memphis","Chattanooga"], services=["removal","pruning","stump","storm","other"], outcomes=["pending","won","lost","completed","unknown"];
const fields=["contractor_id","job_id","market","date","services","tree_count","contractor_estimated_price","accepted_price","actual_job_cost","outcome","hazard","height_ft","dbh_in","crew_size","crew_hours","stump_diameter_in","haul_loads","access","equipment","canopybid_low","canopybid_high","canopybid_engine_version"];
const numbers=new Set(["tree_count","contractor_estimated_price","accepted_price","actual_job_cost","height_ft","dbh_in","crew_size","crew_hours","stump_diameter_in","haul_loads","canopybid_low","canopybid_high"]);
const ids=/^[a-zA-Z0-9_-]{1,80}$/;
const fail=(m,status=400)=>Object.assign(new Error(m),{status});
function csv(text){
 const records=[]; let row=[],field="",quoted=false,closed=false;
 for(let i=0;i<text.length;i++){const c=text[i];
  if(quoted){if(c==='"'){if(text[i+1]==='"'){field+='"';i++;}else{quoted=false;closed=true;}}else field+=c;continue;}
  if(c==='"'&&!field&&!closed){quoted=true;continue;}
  if(c===","||c==="\n"||c==="\r"){row.push(field);field="";closed=false;if(c!==","){if(c==="\r"&&text[i+1]==="\n")i++;if(row.some(x=>x.trim()))records.push(row);row=[];}continue;}
  if(closed||c==='"')throw fail("Malformed CSV quoting."); field+=c;
 }
 if(quoted)throw fail("Unclosed CSV quote.");
 row.push(field);if(row.some(x=>x.trim()))records.push(row);
 const header=records.shift()?.map(s=>s.trim());
 if(!header?.length||new Set(header).size!==header.length||header.some(k=>!fields.includes(k)))throw fail("CSV headers must match the template; remove unknown or personal-data columns.");
 return records.map((r,i)=>{if(r.length!==header.length)throw fail("CSV row "+(i+2)+": wrong number of columns.");const obj={};header.forEach((k,j)=>{const v=r[j].trim();if(!v)return;if(numbers.has(k))obj[k]=Number(v);else if(k==="services"||k==="equipment")obj[k]=v.split("|").map(x=>x.trim()).filter(Boolean);else if(k==="hazard")obj[k]=v==="true"?true:v==="false"?false:v==="unknown"?null:v;else obj[k]=v;});return obj;});
}
function parse(text,format){
 if(typeof text!=="string"||!text.trim()||Buffer.byteLength(text)>2_000_000)throw fail("Choose a nonempty CSV or JSONL file under 2 MB.");
 text=text.replace(/^\uFEFF/,"");
 if(format==="csv")return csv(text);
 if(format!=="jsonl")throw fail("Use CSV or JSONL.");
 return text.split(/\r?\n/).filter(l=>l.trim()).map((s,i)=>{try{return JSON.parse(s);}catch{throw fail("JSONL row "+(i+1)+": invalid JSON.");}});
}
function validate(r){
 if(!r||typeof r!=="object"||Array.isArray(r)||Object.keys(r).some(k=>!fields.includes(k)))throw fail("Unknown or personal-data fields are not permitted.");
 if(typeof r.contractor_id!=="string"||typeof r.job_id!=="string"||!ids.test(r.contractor_id)||!ids.test(r.job_id))throw fail("Use anonymous company and job IDs (letters, numbers, hyphens, underscores only).");
 if(!markets.includes(r.market))throw fail("Invalid Tennessee market.");
 if(typeof r.date!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(r.date)||!Number.isFinite(Date.parse(r.date))||new Date(r.date).toISOString().slice(0,10)!==r.date||r.date>"2099-12-31")throw fail("Invalid job date.");
 if(!Array.isArray(r.services)||!r.services.length||new Set(r.services).size!==r.services.length||r.services.some(x=>!services.includes(x)))throw fail("Invalid service list.");
 if(!outcomes.includes(r.outcome))throw fail("Invalid outcome.");
 for(const k of numbers)if(r[k]!=null&&(typeof r[k]!=="number"||!Number.isFinite(r[k])||r[k]<0||r[k]>1e8))throw fail("Invalid "+k+".");
 if(!Number.isInteger(r.tree_count)||r.tree_count<1||r.tree_count>1000||!(r.contractor_estimated_price>0))throw fail("A positive contractor estimate and whole tree count are required.");
 if(r.crew_size!=null&&!Number.isInteger(r.crew_size))throw fail("Crew size must be a whole number.");
 if(r.hazard!=null&&typeof r.hazard!=="boolean")throw fail("Hazard must be true, false or unknown.");
 if(r.accepted_price!=null&&!["won","completed"].includes(r.outcome))throw fail("Accepted price requires a won or completed job.");
 if(r.actual_job_cost!=null&&r.outcome!=="completed")throw fail("Actual cost requires a completed job.");
 if((r.canopybid_low==null)!==(r.canopybid_high==null)||r.canopybid_low>r.canopybid_high||(r.canopybid_low!=null&&(!(r.canopybid_low>0)||!ids.test(r.canopybid_engine_version||""))))throw fail("A model prediction requires positive ordered bounds and an anonymous engine version.");
 if(r.canopybid_engine_version!=null&&!ids.test(r.canopybid_engine_version))throw fail("Invalid engine version.");
 if(r.access!=null&&!["easy","moderate","difficult","unknown"].includes(r.access))throw fail("Invalid access classification.");
 if(r.equipment!=null&&(!Array.isArray(r.equipment)||r.equipment.some(x=>!["climbing","bucket","crane","chipper","grinder","truck","other"].includes(x))))throw fail("Use equipment categories from the template.");
 const out=Object.fromEntries(fields.filter(k=>r[k]!=null).map(k=>[k,r[k]]));
 out.split=crypto.createHash("sha256").update("canopybid-holdout-v1:"+r.contractor_id+"|"+r.job_id).digest().readUInt32BE(0)%5===0?"holdout":"train";
 return out;
}
function prepare(text,format){const raw=parse(text,format);if(!raw.length||raw.length>2000)throw fail("Import 1–2,000 jobs at a time.");const seen=new Set(),rows=[],errors=[];raw.forEach((r,i)=>{try{const clean=validate(r), key=clean.contractor_id+"|"+clean.job_id;if(seen.has(key))throw fail("Duplicate job in this file.");seen.add(key);rows.push(clean);}catch(e){errors.push({row:i+1,message:e.message});}});return{rows,errors};}
function metric(rows,target){
 const eligible=rows.filter(r=>r.hazard===false&&r.canopybid_low!=null&&r[target]>0);
 if(!eligible.length)return {count:0};
 const values=eligible.map(r=>({err:((r.canopybid_low+r.canopybid_high)/2-r[target])/r[target],covered:r[target]>=r.canopybid_low&&r[target]<=r.canopybid_high,under:r.canopybid_high<r[target]})),n=values.length,a=values.map(v=>Math.abs(v.err)).sort((a,b)=>a-b);
 const pct=(x)=>Math.round(x*1000)/10;
 return {count:n,medianAPE:pct(n%2?a[(n-1)/2]:(a[n/2-1]+a[n/2])/2),signedError:pct(values.reduce((s,v)=>s+v.err,0)/n),coverage:pct(values.filter(v=>v.covered).length/n),under:pct(values.filter(v=>v.under).length/n)};
}
function summary(rows){
 const holdout=rows.filter(r=>r.split==="holdout"),versions=[...new Set(holdout.map(r=>r.canopybid_engine_version).filter(Boolean))];
 return {records:rows.length,train:rows.length-holdout.length,holdout:holdout.length,contractors:new Set(rows.map(r=>r.contractor_id)).size,accepted:rows.filter(r=>r.accepted_price!=null).length,costed:rows.filter(r=>r.actual_job_cost!=null).length,inspection:rows.filter(r=>r.hazard!==false).length,unsafePredictions:rows.filter(r=>r.hazard!==false&&r.canopybid_low!=null).length,markets:markets.map(m=>({name:m,count:rows.filter(r=>r.market===m).length,holdout:holdout.filter(r=>r.market===m).length})),versions:versions.map(v=>({version:v,estimate:metric(holdout.filter(r=>r.canopybid_engine_version===v),"contractor_estimated_price"),accepted:metric(holdout.filter(r=>r.canopybid_engine_version===v),"accepted_price")}))};
}
function mount(app,pool,auth){
 const wrap=fn=>async(req,res)=>{try{if(!auth(req))throw fail("Sign in to staging.",401);res.set("Cache-Control","no-store");res.json(await fn(req));}catch(e){res.status(e.status||500).json({error:e.status?e.message:"Calibration operation failed."});}};
 const dataset=req=>{const d=req.body?.dataset??req.query?.dataset??"real";if(!["real","fictional"].includes(d))throw fail("Invalid dataset.");return d;};
 app.get("/api/calibration/report",wrap(async req=>{const q=await pool.query("SELECT data FROM calibration_jobs WHERE dataset=$1",[dataset(req)]);return summary(q.rows.map(r=>r.data));}));
 app.get("/api/calibration/export",wrap(async req=>{const split=req.query.split||"train";if(!["train","backup"].includes(split))throw fail("Invalid export.");const q=await pool.query("SELECT data FROM calibration_jobs WHERE dataset=$1",[dataset(req)]);return{rows:q.rows.map(r=>r.data).filter(r=>split==="backup"||r.split==="train").map(r=>Object.fromEntries(fields.filter(k=>r[k]!=null).map(k=>[k,r[k]])))};}));
 app.post("/api/calibration/import",wrap(async req=>{
  const d=dataset(req),{rows,errors}=prepare(req.body.text,req.body.format);
  if(errors.length)return {valid:false,errors:errors.slice(0,50),count:rows.length};
  const c=await pool.connect();try{
   await c.query("BEGIN");await c.query("SELECT pg_advisory_xact_lock(427510)");
   const existing=await c.query("SELECT contractor_id,job_id FROM calibration_jobs WHERE dataset=$1",[d]),seen=new Set(existing.rows.map(r=>r.contractor_id+"|"+r.job_id));
   const duplicates=rows.filter(r=>seen.has(r.contractor_id+"|"+r.job_id));
   if(duplicates.length){await c.query("ROLLBACK");return {valid:false,errors:[{message:duplicates.length+" duplicate job(s) already imported. No records changed."}]};}
   if(req.body.commit===true){for(const r of rows)await c.query("INSERT INTO calibration_jobs(dataset,contractor_id,job_id,data) VALUES($1,$2,$3,$4)",[d,r.contractor_id,r.job_id,JSON.stringify(r)]);}
   await c.query("COMMIT");return {valid:true,committed:req.body.commit===true,count:rows.length,train:rows.filter(x=>x.split==="train").length,holdout:rows.filter(x=>x.split==="holdout").length};
  }catch(e){await c.query("ROLLBACK");throw e;}finally{c.release();}
 }));
}
module.exports={prepare,validate,summary,metric,mount,fields};
