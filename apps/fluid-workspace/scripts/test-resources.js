// Reproducible resource acceptance. No real workspace database is opened.
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { resourceConnection, stopLocalResourceDatabase } from '../resources/postgres.js';
const appRoot=resolve(import.meta.dirname,'..');
const directory=await mkdtemp(join(tmpdir(),'flow-resource-acceptance-'));
const databasePath=join(directory,'acceptance.sqlite');
let info;
try {
  let configFile=process.env.FLUID_RESOURCE_TEST_CONFIG;
  if(!configFile){
    info=await resourceConnection({databasePath});
    configFile=join(directory,'connection.json');
    await writeFile(configFile,JSON.stringify(info.connectionConfig),{mode:0o600});
  }
  const args=process.argv.includes('--benchmark')?['scripts/benchmark-orchestration.js']:process.argv.includes('--browser')?['scripts/test-assistant-browser.js']:['--test','test/resource-contracts.test.js','test/resource-store.test.js','test/grammar.test.js','test/assistant-agent.test.js','test/assistant-http.test.js','test/orchestration.test.js'];
  const code=await new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,args,{cwd:appRoot,stdio:'inherit',env:{...process.env,FLUID_RESOURCE_TEST_CONFIG:configFile}});
    child.once('error',reject);child.once('exit',code=>resolve(code??1));
  });
  process.exitCode=code;
} finally {
  if(info?.managed)await stopLocalResourceDatabase(databasePath);
  await rm(directory,{recursive:true,force:true});
}
