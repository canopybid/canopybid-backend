"use strict";
// A deliberately isolated service: no production routes or integrations.
const express=require("express"), {Pool}=require("pg"), rateLimit=require("express-rate-limit");
const crypto=require("node:crypto"), path=require("node:path");
const {mount,postgresStore}=require("./estimating-routes");
const db=process.env.DATABASE_URL, key=process.env.STAGING_ACCESS_KEY;
if(!db || decodeURIComponent(new URL(db).pathname)!=="/canopybid_staging" || decodeURIComponent(new URL(db).username)!=="canopybid_staging_user") throw Error("Refusing non-staging database");
if(!key || key.length<32) throw Error("Set unique STAGING_ACCESS_KEY (at least 32 characters)");
const pool=new Pool({connectionString:db,max:3,connectionTimeoutMillis:8000});
const store=postgresStore(pool), app=express();
const hash=s=>crypto.createHash("sha256").update(s).digest(), expected=hash(key);
app.disable("x-powered-by");
app.set("trust proxy",1);
app.use((req,res,next)=>{
 res.set({"Cache-Control":"no-store","Referrer-Policy":"no-referrer","X-Robots-Tag":"noindex, nofollow","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'"});
 next();
});
app.use(rateLimit({windowMs:60000,limit:180,standardHeaders:true,legacyHeaders:false}));
app.use(express.json({limit:"10mb"}));
mount({app,store,preview:true,limiter:rateLimit({windowMs:60000,limit:30}),authCompany:async req=>crypto.timingSafeEqual(hash(req.get("x-api-key")||""),expected)?{id:1,name:"Sample Tree Company"}:null});
app.get("/api/healthz",async(req,res)=>{try{await pool.query("SELECT 1");res.json({status:"ready",staging:true});}catch{res.status(503).json({status:"unavailable",staging:true});}});
app.get("/",(req,res)=>res.redirect("/contractor.html"));
for(const file of ["contractor.html","estimator.js","estimator.css","proposal.html","proposal.js"])app.get("/"+file,(req,res)=>res.sendFile(path.join(__dirname,file)));
app.use((req,res)=>res.status(404).json({error:"Not available in staging."}));
(async()=>{
 const r=await pool.query("SELECT current_database() AS name, current_user AS username");
 if(r.rows[0].name!=="canopybid_staging"||r.rows[0].username!=="canopybid_staging_user")throw Error("Database identity mismatch");
 await pool.query("CREATE TABLE IF NOT EXISTS companies(id INTEGER PRIMARY KEY, name TEXT NOT NULL)");
 await pool.query("INSERT INTO companies(id,name) VALUES (1,$1) ON CONFLICT DO NOTHING",["Sample Tree Company"]);
 await store.schema();
 app.listen(Number(process.env.PORT)||10000,"0.0.0.0",()=>console.log("Isolated staging service ready"));
})().catch(e=>{console.error("Staging startup failed",e.code||e.name);process.exit(1);});
