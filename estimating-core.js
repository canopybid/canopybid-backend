"use strict";
const crypto = require("node:crypto");
const BOOK = {
 minimum: "Minimum job charge ($)", labor: "Loaded labor / worker hour ($)", crew: "Default crew size",
 removalRate: "Removal units / crew hour", pruningRate: "Pruning units / crew hour",
 bucket: "Bucket truck / hour ($)", crane: "Crane / hour ($)", chipper: "Chipper / hour ($)",
 mobilization: "Mobilization per job ($)", travel: "Travel / mile ($)", hauling: "Hauling / load ($)",
 disposal: "Disposal / load ($)", stump: "Stump grinding / diameter inch ($)", overhead: "Overhead (% of direct cost)", margin: "Target profit margin (%)"
};
const DEMO_BOOK = {minimum:350,labor:42,crew:3,removalRate:1,pruningRate:2,bucket:90,crane:350,chipper:55,mobilization:100,travel:2,hauling:85,disposal:65,stump:5,overhead:15,margin:30};
const err = (message,status=400) => Object.assign(new Error(message),{status});
const text = (v,max=500) => typeof v==="string" ? v.trim().slice(0,max) : "";
function num(v,label,max=1000000,min=0) {
 if(v==="" || v===null || v===undefined || typeof v==="boolean" || (typeof v!=="number" && typeof v!=="string") || !Number.isFinite(+v) || +v<min || +v>max) throw err("Enter a valid "+label+".");
 return +v;
}
function book(input) {
 const out={}; for(const k of Object.keys(BOOK)) out[k]=num(input?.[k],BOOK[k],k==="margin"?95:k==="overhead"?1000:k==="crew"?50:1000000,["crew","removalRate","pruningRate"].includes(k)?0.01:0);
 if(!Number.isInteger(out.crew)) throw err("Crew size must be a whole number.");
 return out;
}
const money = n => Math.round((n+Number.EPSILON)*100)/100;
function calculate(job, rates) {
 rates=book(rates);
 if(!Array.isArray(job.trees)||job.trees.length<1||job.trees.length>30) throw err("Add 1–30 trees.");
 const base=[], optional=[], blocks=[];
 const seen=new Set();
 for(const [i,t] of job.trees.entries()){
  if(!t.id||seen.has(t.id)) throw err("Tree IDs must be unique."); seen.add(t.id);
  const label=text(t.label,80)||"Tree "+(i+1);
  if(t.safety!=="verified" || t.analysis?.conditions?.some(c=>c.severity==="severe") || t.analysis?.uncertain===true) blocks.push(label+": inspection required");
  if(!["removal","pruning","stump"].includes(t.service)) throw err("Choose a service.");
  const scope=text(t.scope,1000);
  if(!scope) throw err(label+": describe the scope.");
  const crew=num(t.crew??rates.crew,"crew size",50,1);
  if(!Number.isInteger(crew)) throw err("Crew size must be a whole number.");
  const hours=t.service==="stump"?0:t.hours===""||t.hours==null?num(t.units,"production units")/rates[t.service==="removal"?"removalRate":"pruningRate"]:num(t.hours,"crew hours",1000);
  if(t.service!=="stump"&&hours<=0) throw err(label+": enter crew hours or production units.");
  const direct=hours*crew*rates.labor+num(t.bucketHours??0,"bucket hours")*rates.bucket+num(t.craneHours??0,"crane hours")*rates.crane+num(t.chipperHours??0,"chipper hours")*rates.chipper+num(t.loads??0,"loads")*(rates.hauling+rates.disposal)+num(t.stumpInches??0,"stump inches")*rates.stump+num(t.otherCost??0,"other cost");
  if(direct<=0) throw err(label+": enter a positive scope cost.");
  const cost=money(direct*(1+rates.overhead/100)), suggested=money(cost/(1-rates.margin/100));
  const price=t.override===""||t.override==null?suggested:money(num(t.override,"manual price"));
  const row={id:t.id,label,scope,cost,suggested,price,margin:price?money((price-cost)/price*100):null,optional:!!t.optional};
  (row.optional?optional:base).push(row);
 }
 if(!base.length) throw err("At least one service must be required.");
 const shared=money((rates.mobilization+num(job.miles??0,"travel miles",10000)*rates.travel)*(1+rates.overhead/100));
 const sharedPrice=money(shared/(1-rates.margin/100));
 const subtotal=money(base.reduce((s,r)=>s+r.price,0)+sharedPrice);
 const minimumAdjustment=money(Math.max(0,rates.minimum-subtotal));
 const total=money(subtotal+minimumAdjustment);
 const cost=money(base.reduce((s,r)=>s+r.cost,0)+shared);
 if(blocks.length) return {blocked:true,blocks};
 return {blocked:false,blocks,base,optional,sharedPrice,minimumAdjustment,total,cost,margin:total?money((total-cost)/total*100):null};
}
function cleanJob(input){
 const j={customer:text(input.customer,120),address:text(input.address,240),email:text(input.email,200),phone:text(input.phone,40),title:text(input.title,120),miles:input.miles??0,notes:text(input.notes,1500),trees:[]};
 if(!j.customer||!j.address) throw err("Customer name and job address are required.");
 if(!Array.isArray(input.trees)||input.trees.length>30) throw err("Maximum 30 trees.");
 let bytes=0;
 j.trees=input.trees.map(t=>{
  const photos=Array.isArray(t.photos)?t.photos:[];
  if(photos.length>4) throw err("Maximum four photos per tree.");
  const pics=photos.map(p=>{if(typeof p!=="string"||!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(p)||p.length>1000000) throw err("Invalid or oversized photo.");bytes+=p.length;return p;});
  return {id:text(t.id,80),label:text(t.label,80),service:t.service,scope:text(t.scope,1000),safety:["verified","hazard","unknown"].includes(t.safety)?t.safety:"unknown",crew:t.crew,hours:t.hours,units:t.units,bucketHours:t.bucketHours,craneHours:t.craneHours,chipperHours:t.chipperHours,loads:t.loads,stumpInches:t.stumpInches,otherCost:t.otherCost,override:t.override,optional:!!t.optional,photos:pics,analysis:t.analysis&&typeof t.analysis==="object"?{species:text(t.analysis.species,120),notes:text(t.analysis.notes,1000),uncertain:t.analysis.uncertain!==false,conditions:Array.isArray(t.analysis.conditions)?t.analysis.conditions.slice(0,8).map(c=>({text:text(c.text,250),severity:["ok","watch","severe"].includes(c.severity)?c.severity:"watch"})):[]}:null};
 });
 if(bytes>8000000) throw err("Job photos exceed 8 MB. Use smaller images.");
 return j;
}
function publicProposal(p){
 return {id:p.id,brand:p.brand,customer:p.customer,address:p.address,title:p.title,notes:p.notes,issuedAt:p.issuedAt,expiresAt:p.expiresAt,status:p.status,base:p.base.map(({id,label,scope,price})=>({id,label,scope,price})),optional:p.optional.map(({id,label,scope,price})=>({id,label,scope,price})),sharedPrice:p.sharedPrice,minimumAdjustment:p.minimumAdjustment,total:p.total,decision:p.decision||null};
}
function sign(p,input,now=new Date()){
 if(p.status!=="sent" || new Date(p.expiresAt)<=now) throw err("This proposal is no longer open.",409);
 if(input.decision==="declined") return {...p,status:"declined",decision:{at:now.toISOString(),decision:"declined"}};
 if(input.decision!=="accepted"||input.consent!==true||!text(input.signature,120)) throw err("Type your name and explicitly approve the proposal.");
 const ids=input.selected??[];
 if(!Array.isArray(ids)||new Set(ids).size!==ids.length||ids.some(id=>!p.optional.some(o=>o.id===id))) throw err("Invalid add-on selection.");
 return {...p,status:"accepted",decision:{decision:"accepted",at:now.toISOString(),signature:text(input.signature,120),selected:ids,total:money(p.total+p.optional.filter(o=>ids.includes(o.id)).reduce((s,o)=>s+o.price,0)),consentVersion:"proposal-approval-v1"}};
}
function splitFor(row){ const key=text(row.contractor_id,100)+"|"+text(row.job_id,100);if(!text(row.contractor_id)||!text(row.job_id))throw err("contractor_id and job_id required");return crypto.createHash("sha256").update("canopybid-holdout-v1:"+key).digest().readUInt32BE(0)%5===0?"holdout":"train"; }
module.exports={BOOK,DEMO_BOOK,book,calculate,cleanJob,publicProposal,sign,splitFor,err,text,money};
