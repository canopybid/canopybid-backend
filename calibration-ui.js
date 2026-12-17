"use strict";
const $=id=>document.getElementById(id),h=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const key=sessionStorage.getItem("cbEstimatorKey")||"";
let pending=null,busy=false;
async function api(path,body){const r=await fetch("/api/calibration"+path,{method:body?"POST":"GET",headers:{"x-api-key":key,"content-type":"application/json"},...(body?{body:JSON.stringify(body)}:{})});const d=await r.json();if(!r.ok)throw Error(d.error||"Unable to connect.");return d;}
function msg(s){$("status").textContent=s;}
const pct=x=>x==null?"—":x.toFixed(1)+"%";
function render(d){
 const metric=(version,name,m)=>"<tr><td>"+h(version)+"</td><td>"+name+"</td><td>"+m.count+"</td><td>"+pct(m.medianAPE)+"</td><td>"+pct(m.signedError)+"</td><td>"+pct(m.coverage)+"</td><td>"+pct(m.under)+"</td></tr>";
 $("report").innerHTML='<div class="metrics">'+[["Jobs",d.records],["Training",d.train],["Held out",d.holdout]].map(([k,v])=>'<div class="metric"><small>'+k+'</small><strong>'+v+'</strong></div>').join("")+'</div><div class="panel"><h2>Dataset quality</h2><p>'+d.contractors+' anonymous contractors · '+d.accepted+' accepted prices · '+d.costed+' completed job costs.</p><p>'+d.inspection+' jobs require inspection or have unknown hazard status. '+d.unsafePredictions+' recorded predictions on unsafe/uncertain jobs; these are excluded from accuracy metrics.</p><div class="cal-scroll"><table class="cal-table"><thead><tr><th>Market</th><th>All jobs</th><th>Holdout jobs</th></tr></thead><tbody>'+d.markets.map(m=>"<tr><td>"+h(m.name)+"</td><td>"+m.count+"</td><td>"+m.holdout+"</td></tr>").join("")+'</tbody></table></div></div><div class="panel"><h2>Held-out accuracy</h2><p>Metrics use only explicit nonhazardous held-out jobs with a recorded prediction and a positive reference price. Median error is absolute; signed error shows directional bias; coverage is the share within the quoted range; under-range is the share above its maximum. Small samples are not evidence of launch readiness.</p>'+(d.versions.length?'<div class="cal-scroll"><table class="cal-table"><thead><tr><th>Engine</th><th>Reference</th><th>n</th><th>Median error</th><th>Bias</th><th>Coverage</th><th>Under-range</th></tr></thead><tbody>'+d.versions.map(v=>metric(v.version,"Contractor estimate",v.estimate)+metric(v.version,"Accepted price",v.accepted)).join("")+'</tbody></table></div>':'<p>No eligible recorded model predictions yet. No accuracy claim can be made.</p>')+'</div>';
}
async function refresh(){render(await api("/report?dataset="+encodeURIComponent($("dataset").value)));}
function reset(){pending=null;$("commit").disabled=true;msg("");}
$("file").onchange=reset;$("dataset").onchange=()=>{reset();refresh().catch(e=>msg(e.message));};
async function run(commit){if(busy)return;busy=true;$("validate").disabled=true;$("commit").disabled=true;try{
 if(!commit){const f=$("file").files[0];if(!f||f.size>2_000_000)throw Error("Choose a CSV or JSONL file under 2 MB.");pending={dataset:$("dataset").value,format:f.name.toLowerCase().endsWith(".csv")?"csv":"jsonl",text:await f.text()};}
 if(!pending)throw Error("Validate the file first.");
 const r=await api("/import",{...pending,commit});
 if(!r.valid){msg(r.errors.map(x=>(x.row?"Row "+x.row+": ":"")+x.message).join("\n"));pending=null;return;}
 msg((commit?"Imported ":"Validated ")+r.count+" jobs · "+r.train+" training · "+r.holdout+" holdout.");
 if(commit){pending=null;await refresh();}else $("commit").disabled=false;
 }catch(e){msg(e.message);pending=null;}finally{busy=false;$("validate").disabled=false;}}
$("validate").onclick=()=>run(false);$("commit").onclick=()=>run(true);
if(key)refresh().then(()=>{$("gate").hidden=true;$("dashboard").hidden=false;}).catch(e=>{$("gate").querySelector("p").textContent=e.message;});

async function exportData(split){try{const dataset=$("dataset").value,r=await api("/export?dataset="+encodeURIComponent(dataset)+"&split="+split);const blob=new Blob([r.rows.map(x=>JSON.stringify(x)).join("\n")+(r.rows.length?"\n":"")],{type:"application/x-ndjson"}),a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download="canopybid-"+dataset+"-"+split+"-"+new Date().toISOString().slice(0,10)+".jsonl";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);msg("Exported "+r.rows.length+" jobs.");}catch(e){msg(e.message);}}
$("export-train").onclick=()=>exportData("train");$("export-backup").onclick=()=>exportData("backup");
