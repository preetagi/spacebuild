import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stopLocalResourceDatabase } from '../resources/postgres.js';
if(process.argv[2]!=='stop')throw new Error('Usage: node scripts/resource-storage.js stop');
const databasePath=process.env.FLUID_WORKSPACE_DB||resolve(fileURLToPath(new URL('../data/',import.meta.url)),'fluid-workspace.sqlite');
await stopLocalResourceDatabase(databasePath);
console.log('Local resource storage stopped if it was running. External database services are unchanged.');
