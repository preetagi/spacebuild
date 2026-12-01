// Fixture comparison of HTTP planning/activation costs; no live-model or browser SLA.
import {mkdtemp,readFile,mkdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createWorkspaceServer} from '../server.js';
const config=JSON.parse(await readFile(process.env.FLUID_RESOURCE_TEST_CONFIG,'utf8'));
const directory=await mkdtemp(join(tmpdir(),'flow-agent-benchmark-'));
const server=await createWorkspaceServer({databasePath:join(directory,'benchmark.sqlite'),resourceConnectionConfig:config});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base=`http://127.0.0.1:${server.address().port}/api/assistant/`;
const request=async(path,body)=>{const started=performance.now();const response=await fetch(base+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const result=await response.json();if(!response.ok)throw new Error(result.error);return performance.now()-started;};
const values={direct:[],langgraph:[]};
try{
 const cold={};
 for(let round=0;round<21;round++)for(const mode of ['direct','langgraph']){
  const elapsed=await request(mode==='direct'?'ask':'tasks',{prompt:'Review my commitments',connector:'mock',...(mode==='direct'?{mode:'compose'}:{kind:'review',request_key:`bench_${randomUUID().replaceAll('-','')}`})});
  if(round===0)cold[mode]=elapsed;else values[mode].push(elapsed);
 }
 const percentile=(values,p)=>[...values].sort((a,b)=>a-b)[Math.min(values.length-1,Math.ceil(values.length*p)-1)];
 const report={recorded_at:new Date().toISOString(),node:process.version,fixture:'mock connector; zero resources; calendar disconnected; local PostgreSQL; completed HTTP JSON response including activation/checkpoint; browser rendering excluded',samples:20,firstRequestMs:cold,results:Object.fromEntries(Object.entries(values).map(([name,values])=>[name,{p50Ms:percentile(values,.5),p95Ms:percentile(values,.95)}])),liveModelMeasured:false};
 const output=resolve(import.meta.dirname,'../../../output/benchmarks');await mkdir(output,{recursive:true});await writeFile(join(output,'langgraph-orchestration.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
}finally{const closed=new Promise(resolve=>server.close(resolve));server.closeAllConnections();await closed;await server.closeAssistant();await rm(directory,{recursive:true,force:true});}
