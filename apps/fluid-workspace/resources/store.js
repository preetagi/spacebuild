import pg from 'pg';
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { validateContract, TYPE_PINS, OPERATION_PINS, APPLET_PINS, canonicalStringify, assertOperationPin, assertTypePin, BUILTIN_APPLETS, compileAppletPackage, RELATIONSHIP_PINS, assertRelationshipPin, compileGeneratedEntityContract, validateGeneratedAppData } from './contracts.js';
import { executeReportQuery, reportFields } from '../report-query.js';

const id = prefix => `${prefix}_${randomUUID().replaceAll('-', '')}`;
const hash = value => createHash('sha256').update(typeof value === 'string' ? value : canonicalStringify(value)).digest('hex');
const clone = value => structuredClone(value);
const err = (code, message, status = 400) => Object.assign(new Error(message), { code, status });
const unavailable = () => err('NOT_AVAILABLE', 'Resource or operation is not available.', 404);
const same = (a, b) => canonicalStringify(a) === canonicalStringify(b);
const refValues = ref => [ref.tenant_id, ref.workspace_id, ref.collection_id];
const APP_OPERATIONS = new Set(['list','get','create','update','archive','report','export']);
const EXTERNAL_APP_OPERATIONS = new Set(['google_calendar.list','google_calendar.create','google_tasks.list','google_tasks.get','google_tasks.complete']);
const MAX_GENERATED_APP_IMPORT_RECORDS = 10_000;
const generatedOperation = name => ({ id:`flow.core/generated-app.${name}`, version:'1.0.0', sha256:hash({ id:`flow.core/generated-app.${name}`, version:'1.0.0', effect:['create','update','archive'].includes(name)?'local-write':'read', implementation:`host:generated-app.${name}:v1` }) });
function appRecordFromResource(resource) {
  const state=resource.state||{};
  return { id:state.record_id, ...(state.values||{}), archived:!!state.archived, version:Number(resource.record_version)||1, createdAt:state.created_at, updatedAt:state.updated_at };
}
function filterGeneratedRows(rows,binding,values,entity) {
  const query=typeof values._query==='string'?values._query.trim().toLocaleLowerCase():'';
  const fields=binding.filterFields?.length?binding.filterFields:entity.fields.map(field=>field.name);
  return rows.filter(row=>{
    if(query&&!fields.some(field=>String(row[field]??'').toLocaleLowerCase().includes(query)))return false;
    return fields.every(field=>{const requested=values[field];return requested===undefined||requested===null||!String(requested).trim()||String(row[field]??'').toLocaleLowerCase().includes(String(requested).trim().toLocaleLowerCase());});
  });
}
function generatedFieldShape(field) {
  return hash({type:field.type,options:field.options??null,minimum:field.minimum??null,maximum:field.maximum??null,step:field.step??null});
}
function retainGeneratedValue(retained,field,value,sequence) {
  const variants={...(retained[field.name]||{})};
  variants[generatedFieldShape(field)]={value:clone(value),sequence:++sequence.value};
  retained[field.name]=variants;
}
const csvCell=value=>`"${String(value??'').replaceAll('"','""')}"`;
function assertContext(ctx) {
  if (!ctx || !/^usr_[A-Za-z0-9_-]{8,64}$/.test(ctx.actor_id || '') || !/^ten_[A-Za-z0-9_-]{8,64}$/.test(ctx.tenant_id || '') || !/^wsp_[A-Za-z0-9_-]{8,64}$/.test(ctx.workspace_id || '')) throw unavailable();
}
function inScope(ctx, ref) { assertContext(ctx); if (!ref || ref.tenant_id !== ctx.tenant_id || ref.workspace_id !== ctx.workspace_id) throw unavailable(); }
function validDue(due) {
  if (due === null) return;
  if (!due || typeof due.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(due.date) || !Number.isFinite(Date.parse(due.date)) || new Date(due.date).toISOString().slice(0, 10) !== due.date) throw err('INVALID_ARGUMENT', 'Commitment due date must be a valid calendar date.');
  try { new Intl.DateTimeFormat('en', { timeZone: due.time_zone }).format(); } catch { throw err('INVALID_ARGUMENT', 'Commitment timezone is invalid.'); }
}

export class ResourceStore {
  static async open(options = {}) {
    const store = new ResourceStore(options);
    try { await store.initialize(); return store; } catch (error) { await store.pool.end(); throw error; }
  }
  constructor({ connectionConfig, namespace = 'flow_7265736f75726365', clock = () => new Date() } = {}) {
    if (!/^flow_[a-f0-9]+$/.test(namespace) || namespace.length > 60) throw err('INVALID_ARGUMENT', 'Invalid resource namespace.');
    this.namespace = namespace; this.clock = clock;
    this.pool = new pg.Pool({ ...connectionConfig, binary: false, max: connectionConfig?.max ?? 10 });
  }
  table(name) { return `"${this.namespace}".${name}`; }
  now() { const value = this.clock(); return new Date(value).toISOString(); }
  async initialize() {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`flow-schema:${this.namespace}`]);
      await client.query(`CREATE SCHEMA IF NOT EXISTS "${this.namespace}"`);
      await client.query((await readFile(new URL('./storage.sql', import.meta.url), 'utf8')).replaceAll('__SCHEMA__', `"${this.namespace}"`));
      await client.query(`INSERT INTO ${this.table('metadata')} VALUES('cursor-secret',$1) ON CONFLICT DO NOTHING`, [randomBytes(32).toString('hex')]);
      this.cursorSecret = (await client.query(`SELECT value FROM ${this.table('metadata')} WHERE key='cursor-secret'`)).rows[0].value;
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  }
  async close() { await this.pool.end(); }
  async tx(fn) {
    const client = await this.pool.connect();
    try { await client.query('BEGIN'); const result = await fn(client); await client.query('COMMIT'); return result; }
    catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  }
  async authorize(client, ctx, ref, write = false, lock = 'SHARE') {
    inScope(ctx, ref);
    const collection = (await client.query(`SELECT * FROM ${this.table('collections')} WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3 ${lock ? `FOR ${lock}` : ''}`, refValues(ref))).rows[0];
    if (!collection) throw unavailable();
    const result = await client.query(`SELECT g.role FROM ${this.table('memberships')} m
      JOIN ${this.table('grants')} g USING(tenant_id,workspace_id,actor_id)
      WHERE m.tenant_id=$1 AND m.workspace_id=$2 AND g.collection_id=$3 AND m.actor_id=$4`, [...refValues(ref), ctx.actor_id]);
    if (!result.rows.length || write && !['writer','owner'].includes(result.rows[0].role)) throw unavailable();
    result.rows[0] = { ...collection, ...result.rows[0] };
    return result.rows[0];
  }
  async bootstrap(actorId) {
    if (!/^usr_[A-Za-z0-9_-]{8,64}$/.test(actorId || '')) throw err('INVALID_ARGUMENT', 'Invalid trusted actor identity.');
    const suffix = hash(actorId).slice(0,32);
    const scope = { tenant_id: `ten_${suffix}`, workspace_id: `wsp_${suffix}` };
    const collection_ref = { ...scope, collection_id: `col_${suffix}` };
    const ctx = { actor_id: actorId, ...scope };
    await this.tx(async c => {
      await c.query(`INSERT INTO ${this.table('workspaces')} VALUES($1,$2,$3) ON CONFLICT DO NOTHING`, [scope.tenant_id,scope.workspace_id,actorId]);
      await c.query(`INSERT INTO ${this.table('memberships')} VALUES($1,$2,$3) ON CONFLICT DO NOTHING`, [scope.tenant_id,scope.workspace_id,actorId]);
      await c.query(`INSERT INTO ${this.table('collections')}(tenant_id,workspace_id,collection_id,owner_actor_id,type_pin) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, [...refValues(collection_ref),actorId,TYPE_PINS.commitment]);
      await c.query(`INSERT INTO ${this.table('grants')} VALUES($1,$2,$3,$4,'owner') ON CONFLICT DO NOTHING`, [...refValues(collection_ref),actorId]);
      for (const [key,pin] of [['today',APPLET_PINS.today],['review',APPLET_PINS.review || APPLET_PINS.weeklyReview]]) {
        const binding = { instance_id:`app_${hash(`${actorId}:${key}`).slice(0,32)}`, scope, applet:pin,
          datasets:[{alias:'commitments',collection:collection_ref,resource_type:TYPE_PINS.commitment,requested_operations:Object.values(OPERATION_PINS).filter(p => p.id.startsWith('flow.core/commitment.'))}], lifecycle:'installed' };
        validateContract('applet-binding',binding);
        await c.query(`INSERT INTO ${this.table('instances')} VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, [scope.tenant_id,scope.workspace_id,binding.instance_id,actorId,binding]);
      }
    });
    const instances = await this.instances(ctx);
    return { actor_id:actorId,scope,collection_ref,instances,operation_pins:clone(OPERATION_PINS),type_pins:clone(TYPE_PINS) };
  }
  async provision(actorId) { return this.bootstrap(actorId); }
  async workspaces(actorId) {
    if (!/^usr_[A-Za-z0-9_-]{8,64}$/.test(actorId || '')) throw unavailable();
    const result = await this.pool.query(`SELECT DISTINCT w.tenant_id,w.workspace_id,w.owner_actor_id
      FROM ${this.table('workspaces')} w
      JOIN ${this.table('memberships')} m USING(tenant_id,workspace_id)
      JOIN ${this.table('grants')} g USING(tenant_id,workspace_id,actor_id)
      WHERE m.actor_id=$1
      ORDER BY w.tenant_id,w.workspace_id`, [actorId]);
    return result.rows;
  }
  async collections(ctx) {
    assertContext(ctx);
    const result = await this.pool.query(`SELECT c.tenant_id,c.workspace_id,c.collection_id,c.owner_actor_id,c.type_pin,c.version,g.role
      FROM ${this.table('collections')} c
      JOIN ${this.table('memberships')} m USING(tenant_id,workspace_id)
      JOIN ${this.table('grants')} g USING(tenant_id,workspace_id,collection_id)
      WHERE c.tenant_id=$1 AND c.workspace_id=$2 AND m.actor_id=$3 AND g.actor_id=$3
      ORDER BY c.collection_id`, [ctx.tenant_id,ctx.workspace_id,ctx.actor_id]);
    return result.rows.map(row => ({
      collection_ref: { tenant_id:row.tenant_id, workspace_id:row.workspace_id, collection_id:row.collection_id },
      role:row.role, type_pin:row.type_pin, owner_actor_id:row.owner_actor_id, version:Number(row.version)
    }));
  }
  async bootstrapScope(actorId, selection) {
    if (!selection || typeof selection !== 'object' || Array.isArray(selection) || Object.keys(selection).some(key => !['tenant_id','workspace_id','collection_id'].includes(key))) throw err('INVALID_ARGUMENT','Invalid workspace selection.');
    const ctx={actor_id:actorId,tenant_id:selection.tenant_id,workspace_id:selection.workspace_id};
    assertContext(ctx);
    if(selection.collection_id!==undefined&&!/^col_[A-Za-z0-9_-]{8,64}$/.test(selection.collection_id)) throw err('INVALID_ARGUMENT','Invalid collection selection.');
    const available=await this.collections(ctx);
    if(!available.length) throw unavailable();
    let chosen;
    if(selection.collection_id!==undefined) {
      chosen=available.find(item=>item.collection_ref.collection_id===selection.collection_id);
      if(!chosen) throw unavailable();
      if(!same(chosen.type_pin,TYPE_PINS.commitment)) throw err('CAPABILITY_UNAVAILABLE','This collection is not compatible with the commitment workspace.',409);
    } else {
      const compatible=available.filter(item=>same(item.type_pin,TYPE_PINS.commitment));
      if(!compatible.length) throw err('CAPABILITY_UNAVAILABLE','No compatible commitment collection is available.',409);
      if(compatible.length!==1) throw err('SELECTION_REQUIRED','Choose an accessible commitment collection explicitly.',409);
      chosen=compatible[0];
    }
    const instances=(await this.instances(ctx)).filter(instance=>instance.datasets.some(dataset=>same(dataset.collection,chosen.collection_ref)));
    return {
      actor_id:actorId, scope:{tenant_id:ctx.tenant_id,workspace_id:ctx.workspace_id}, collection_ref:chosen.collection_ref,
      collection_role:chosen.role, instances, operation_pins:clone(OPERATION_PINS), type_pins:clone(TYPE_PINS),
      workspaces:await this.workspaces(actorId), collections:available
    };
  }
  async instances(ctx) {
    assertContext(ctx);
    const result = await this.pool.query(`SELECT i.document FROM ${this.table('instances')} i JOIN ${this.table('memberships')} m USING(tenant_id,workspace_id) WHERE i.tenant_id=$1 AND i.workspace_id=$2 AND m.actor_id=$3 AND i.document->>'lifecycle'<>'uninstalled' ORDER BY i.instance_id`, [ctx.tenant_id,ctx.workspace_id,ctx.actor_id]);
    const items=[];
    for(const {document} of result.rows) {
      const allowed=[];
      for(const d of document.datasets) { try { await this.tx(c=>this.authorize(c,ctx,d.collection,false)); allowed.push(d); } catch(error) { if(error.code!=='NOT_AVAILABLE') throw error; } }
      if(allowed.length) items.push({...document,datasets:allowed});
    }
    return items;
  }
  async get(ctx, ref) {
    return this.tx(async c=>{ await this.authorize(c,ctx,ref); const row=(await c.query(`SELECT document FROM ${this.table('resources')} WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3 AND resource_id=$4`,[...refValues(ref),ref.resource_id])).rows[0]; if(!row) throw unavailable(); return row.document; });
  }
  cursor(payload) { const text=Buffer.from(canonicalStringify(payload)).toString('base64url'); return `${text}.${createHmac('sha256',this.cursorSecret).update(text).digest('base64url')}`; }
  readCursor(value) {
    try { const [text,sig,...extra]=value.split('.'); const expected=createHmac('sha256',this.cursorSecret).update(text).digest(); const actual=Buffer.from(sig,'base64url'); if(extra.length || actual.length!==expected.length || !timingSafeEqual(actual,expected)) throw 0; return JSON.parse(Buffer.from(text,'base64url').toString()); } catch { throw err('INVALID_ARGUMENT','Pagination cursor is invalid.'); }
  }
  async list(ctx, query = {}) {
    assertContext(ctx);
    if(Object.keys(query).some(k=>!['collection_ref','status','due_from','due_to','include_undated','limit','cursor'].includes(k))) throw err('INVALID_ARGUMENT','Unknown resource filter.');
    const ref=query.collection_ref; const limit=query.limit??100;
    if(!Number.isInteger(limit)||limit<1||limit>100||query.status!==undefined&&!['open','completed'].includes(query.status)) throw err('INVALID_ARGUMENT','Invalid resource query.');
    for(const key of ['due_from','due_to']) if(query[key]!==undefined) validDue({date:query[key],time_zone:'UTC'});
    if(query.due_from&&query.due_to&&query.due_from>query.due_to) throw err('INVALID_ARGUMENT','Date range is inverted.');
    if(query.include_undated!==undefined&&typeof query.include_undated!=='boolean')throw err('INVALID_ARGUMENT','Invalid undated filter.');
    const filter={actor_id:ctx.actor_id,collection_ref:ref,status:query.status??null,due_from:query.due_from??null,due_to:query.due_to??null,include_undated:query.include_undated??false,limit};
    return this.tx(async c=>{
      const collection=await this.authorize(c,ctx,ref); if(!same(collection.type_pin,TYPE_PINS.commitment))throw err('INVALID_ARGUMENT','Commitment query requires a commitment collection.'); let offset=0;
      if(query.cursor) { if(typeof query.cursor!=='string'||query.cursor.length>8192)throw err('INVALID_ARGUMENT','Invalid pagination cursor.');const cursor=this.readCursor(query.cursor); if(!same(cursor.filter,filter))throw err('INVALID_ARGUMENT','Pagination cursor scope changed.'); if(cursor.version!==Number(collection.version)) throw err('VERSION_CONFLICT','Resources changed; restart pagination.',409); offset=cursor.offset; }
      const values=[...refValues(ref)]; let where='tenant_id=$1 AND workspace_id=$2 AND collection_id=$3';
      if(query.status){ values.push(query.status);where+=` AND document->'state'->>'status'=$${values.length}`; }
      const dateClauses=[];
      for(const [key,op]of[['due_from','>='],['due_to','<=']])if(query[key]){ values.push(query[key]);dateClauses.push(`document->'state'->'due'->>'date' ${op} $${values.length}`); }
      if(dateClauses.length)where+=` AND (${dateClauses.join(' AND ')}${query.include_undated?" OR document->'state'->'due'->>'date' IS NULL":''})`;
      values.push(limit+1,offset);
      const rows=(await c.query(`SELECT document FROM ${this.table('resources')} WHERE ${where} ORDER BY document->'state'->'due'->>'date' ASC NULLS LAST,resource_id ASC LIMIT $${values.length-1} OFFSET $${values.length}`,values)).rows;
      const items=rows.slice(0,limit).map(row=>row.document);const hasMore=rows.length>limit;
      return {items,next_cursor:hasMore?this.cursor({filter,version:Number(collection.version),offset:offset+limit}):null,collection_version:Number(collection.version),completeness:hasMore?'partial':'complete',observed_at:this.now()};
    });
  }
  async command(ctx, proposal, { beforeExecute } = {}) {
    validateContract('command',proposal); assertOperationPin(proposal.operation); inScope(ctx,proposal.target);
    if(proposal.input.due!==undefined) validDue(proposal.input.due);
    if(proposal.input.title!==undefined&&!proposal.input.title.trim())throw err('INVALID_ARGUMENT','Commitment title is required.');
    const normalized=clone(proposal);const fingerprint=hash({actor_id:ctx.actor_id,...normalized});
    return this.tx(async c=>{
      await this.authorize(c,ctx,proposal.target,true,'UPDATE');
      const instance=(await c.query(`SELECT document FROM ${this.table('instances')} WHERE tenant_id=$1 AND workspace_id=$2 AND instance_id=$3`,[ctx.tenant_id,ctx.workspace_id,proposal.instance_id])).rows[0]?.document;
      if(!instance||instance.lifecycle!=='installed'||!instance.datasets.some(d=>same(d.collection,((({resource_id,...v})=>v)(proposal.target)))&&d.requested_operations.some(p=>same(p,proposal.operation))))throw err('CAPABILITY_UNAVAILABLE','The applet cannot perform this operation.',403);
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${ctx.tenant_id}:${ctx.actor_id}:${proposal.request_key}`]);
      const old=(await c.query(`SELECT * FROM ${this.table('invocations')} WHERE tenant_id=$1 AND actor_id=$2 AND request_key=$3`,[ctx.tenant_id,ctx.actor_id,proposal.request_key])).rows[0];
      if(old){if(old.fingerprint!==fingerprint)throw err('IDEMPOTENCY_CONFLICT','Request key was used for different content.',409);return {...old.result,replayed:true};}
      if(beforeExecute)await beforeExecute(c);
      let run;
      if(proposal.run_id){run=(await c.query(`SELECT document FROM ${this.table('runs')} WHERE tenant_id=$1 AND workspace_id=$2 AND run_id=$3 AND actor_id=$4 FOR UPDATE`,[ctx.tenant_id,ctx.workspace_id,proposal.run_id,ctx.actor_id])).rows[0]?.document;if(!run||['succeeded','failed','cancelled'].includes(run.status))throw unavailable();}
      const now=this.now(),invocationId=id('inv');let resource,noChange=false;
      if(proposal.operation.id.endsWith('.create')) {
        resource={ref:{...proposal.target,resource_id:id('rsc')},type:TYPE_PINS.commitment,record_version:1,authority:'flow',source:null,observed_at:now,state:{title:proposal.input.title,notes:proposal.input.notes,status:'open',due:proposal.input.due,completed_at:null}};
      } else {
        const row=(await c.query(`SELECT document,version FROM ${this.table('resources')} WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3 AND resource_id=$4 FOR UPDATE`,[...refValues(proposal.target),proposal.target.resource_id])).rows[0];if(!row)throw unavailable();resource=row.document;
        if(Number(row.version)!==proposal.expected_version)throw err('VERSION_CONFLICT','This commitment changed; refresh before retrying.',409);
        if(resource.state.status!=='open')throw err('PRECONDITION_FAILED','The commitment is already completed.',409);
        if(proposal.operation.id.endsWith('.complete'))resource.state={...resource.state,status:'completed',completed_at:now};
        else if(proposal.operation.id.endsWith('.reschedule')){noChange=same(resource.state.due,proposal.input.due);resource.state={...resource.state,due:proposal.input.due};}
        else throw err('CAPABILITY_UNAVAILABLE','Operation is not registered.',403);
        if(!noChange){resource.record_version++;resource.observed_at=now;}
      }
      assertTypePin(resource.type);validateContract('resource',resource);
      const stepId=run?id('stp'):null;
      const receipt={invocation_id:invocationId,request_key:proposal.request_key,operation:proposal.operation,target:resource.ref,instance_id:proposal.instance_id,run_id:proposal.run_id,step_id:stepId,status:'succeeded',outcome:noChange?'no_change':'changed',resource_version:resource.record_version,recorded_at:now};
      const result={receipt,resource,no_change:noChange,replayed:false};
      if(!noChange){
        await c.query(`INSERT INTO ${this.table('resources')} VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(tenant_id,workspace_id,collection_id,resource_id) DO UPDATE SET document=excluded.document,version=excluded.version`,[...refValues(resource.ref),resource.ref.resource_id,resource,resource.record_version]);
        await c.query(`INSERT INTO ${this.table('resource_history')} VALUES($1,$2,$3,$4,$5,$6,$7)`,[...refValues(resource.ref),resource.ref.resource_id,resource.record_version,resource,now]);
        await c.query(`UPDATE ${this.table('collections')} SET version=version+1 WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3`,refValues(resource.ref));
      }
      await c.query(`INSERT INTO ${this.table('invocations')}(tenant_id,actor_id,request_key,invocation_id,workspace_id,collection_id,fingerprint,protected_input,result) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[ctx.tenant_id,ctx.actor_id,proposal.request_key,invocationId,ctx.workspace_id,proposal.target.collection_id,fingerprint,normalized,result]);
      if(!noChange){const event={id:id('evt'),kind:'resource.changed',ref:resource.ref,version:resource.record_version,invocation_id:invocationId};await c.query(`INSERT INTO ${this.table('outbox')}(event_id,tenant_id,workspace_id,collection_id,resource_id,resource_version,invocation_id,payload) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[event.id,...refValues(resource.ref),resource.ref.resource_id,resource.record_version,invocationId,event]);}
      if(run){run.steps.push({id:stepId,operation:proposal.operation,status:'succeeded',depends_on:[],invocation_id:invocationId});run.resource_refs=[...run.resource_refs.filter(r=>!same(r,resource.ref)),resource.ref].slice(-64);run.status='waiting';run.record_version++;run.updated_at=now;validateContract('execution-run',run);await c.query(`UPDATE ${this.table('runs')} SET document=$4,version=$5 WHERE tenant_id=$1 AND workspace_id=$2 AND run_id=$3`,[ctx.tenant_id,ctx.workspace_id,run.id,run,run.record_version]);}
      return result;
    });
  }
  async registerGeneratedApp(ctx,{app_id,revision_id,entities,bindings,legacy_records={},confirm_destructive=false}) {
    assertContext(ctx);
    if(typeof app_id!=='string'||!/^(?:session|app|flow)_[A-Za-z0-9_-]{8,64}$/.test(app_id)||typeof revision_id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(revision_id)||!Array.isArray(entities)||entities.length>32||!Array.isArray(bindings)||bindings.length>128||!legacy_records||typeof legacy_records!=='object'||Array.isArray(legacy_records)||typeof confirm_destructive!=='boolean')throw err('INVALID_ARGUMENT','Generated app registration is invalid.');
    const contracts=entities.map(entity=>compileGeneratedEntityContract(app_id,entity));
    if(new Set(contracts.map(item=>item.entity.name)).size!==contracts.length)throw err('INVALID_ARGUMENT','Generated app entity names must be unique.');
    const entityNames=new Set(contracts.map(item=>item.entity.name));
    const normalizedBindings=bindings.map(binding=>{
      if(!binding||typeof binding!=='object'||Array.isArray(binding)||typeof binding.event!=='string'||! /^[a-z][a-z0-9_.:-]{0,127}$/.test(binding.event)||!APP_OPERATIONS.has(binding.operation)&&!EXTERNAL_APP_OPERATIONS.has(binding.operation)&&binding.operation!=='none'||binding.entity!==null&&binding.entity!==undefined&&!entityNames.has(binding.entity))throw err('INVALID_ARGUMENT','Generated app action binding is invalid.');
      if(APP_OPERATIONS.has(binding.operation)&&!entityNames.has(binding.entity))throw err('INVALID_ARGUMENT','Generated app operation has no declared entity.');
      const result={event:binding.event,operation:binding.operation,...(APP_OPERATIONS.has(binding.operation)?{operation_pin:generatedOperation(binding.operation)}:{}),...(binding.entity?{entity:binding.entity}:{}),...(binding.idField?{idField:binding.idField}:{}),...(binding.filterFields?{filterFields:binding.filterFields}:{}),...(binding.query?{query:binding.query}:{}),...(binding.resultKey?{resultKey:binding.resultKey}:{})};
      if(result.idField!==undefined&&!/^[a-z][a-zA-Z0-9_]{0,63}$/.test(result.idField)||result.filterFields!==undefined&&(!Array.isArray(result.filterFields)||result.filterFields.some(field=>!contracts.find(item=>item.entity.name===result.entity)?.entity.fields.some(def=>def.name===field))))throw err('INVALID_ARGUMENT','Generated app action fields are invalid.');
      return result;
    });
    if(new Set(normalizedBindings.map(binding=>binding.event)).size!==normalizedBindings.length)throw err('INVALID_ARGUMENT','Generated app action events must be unique.');
    for(const contract of contracts)for(const binding of normalizedBindings.filter(item=>item.entity===contract.entity.name&&item.query))try{executeReportQuery([],binding.query,contract.entity);}catch(error){throw err('INVALID_ARGUMENT',error.message);}
    let importCount=0;
    for(const name of Object.keys(legacy_records)){
      if(!entityNames.has(name)||!Array.isArray(legacy_records[name])||legacy_records[name].length>5000)throw err('INVALID_ARGUMENT','Legacy app records do not match the declared entities.');
      importCount+=legacy_records[name].length;
    }
    if(importCount>MAX_GENERATED_APP_IMPORT_RECORDS)throw err('RESOURCE_LIMIT','Legacy migration is limited to 10,000 records per app registration.',413);
    const appDocument={app_id,revision_id,entities:contracts.map(item=>item.entity),bindings:normalizedBindings};
    return this.tx(async c=>{
      const prior=(await c.query(`SELECT owner_actor_id FROM ${this.table('generated_apps')} WHERE tenant_id=$1 AND workspace_id=$2 AND app_id=$3 FOR UPDATE`,[ctx.tenant_id,ctx.workspace_id,app_id])).rows[0];
      const appOwner=prior?.owner_actor_id||ctx.actor_id;
      if(prior&&appOwner!==ctx.actor_id){
        const writable=(await c.query(`SELECT 1 FROM ${this.table('generated_app_memberships')} WHERE tenant_id=$1 AND workspace_id=$2 AND app_id=$3 AND actor_id=$4 AND role='writer'`,[ctx.tenant_id,ctx.workspace_id,app_id,ctx.actor_id])).rows[0];
        if(!writable)throw unavailable();
      }
      await c.query(`INSERT INTO ${this.table('generated_apps')}(tenant_id,workspace_id,app_id,owner_actor_id,revision_id,document) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(tenant_id,workspace_id,app_id) DO UPDATE SET revision_id=excluded.revision_id,document=excluded.document,updated_at=now()`,[ctx.tenant_id,ctx.workspace_id,app_id,appOwner,revision_id,appDocument]);
      const datasets=[];
      for(const contract of contracts){
        const entity=contract.entity;
        const collection_ref={tenant_id:ctx.tenant_id,workspace_id:ctx.workspace_id,collection_id:''};
        const previous=(await c.query(`SELECT collection_id,type_pin,contract FROM ${this.table('generated_app_datasets')} WHERE tenant_id=$1 AND workspace_id=$2 AND app_id=$3 AND entity_name=$4 FOR UPDATE`,[ctx.tenant_id,ctx.workspace_id,app_id,entity.name])).rows[0];
        const collection_id=previous?.collection_id||`col_${hash(`${appOwner}:${app_id}:${entity.name}`).slice(0,32)}`;
        collection_ref.collection_id=collection_id;
        await c.query(`INSERT INTO ${this.table('collections')}(tenant_id,workspace_id,collection_id,owner_actor_id,type_pin) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,[...refValues(collection_ref),appOwner,contract.type_pin]);
        if(ctx.actor_id===appOwner)await c.query(`INSERT INTO ${this.table('grants')} VALUES($1,$2,$3,$4,'owner') ON CONFLICT DO NOTHING`,[...refValues(collection_ref),ctx.actor_id]);
        else if(!previous){
          await c.query(`INSERT INTO ${this.table('grants')} VALUES($1,$2,$3,$4,'writer') ON CONFLICT(tenant_id,workspace_id,collection_id,actor_id) DO UPDATE SET role=CASE WHEN role='owner' THEN 'owner' ELSE 'writer' END`,[...refValues(collection_ref),ctx.actor_id]);
        }
        const collection=await this.authorize(c,ctx,collection_ref,true,'UPDATE');
        if(collection.owner_actor_id!==appOwner)throw unavailable();
        if(previous&&!same(previous.type_pin,contract.type_pin)){
          const rows=(await c.query(`SELECT document,version FROM ${this.table('resources')} WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3 FOR UPDATE`,refValues(collection_ref))).rows;
          for(const row of rows){
            const resource=row.document, oldState=resource.state||{}, oldValues=oldState.values||{}, retained=clone(oldState.retained_values||{}), migrated={},retainedSequence={value:Number(oldState.retained_sequence)||0};
            const nextFields=new Map(entity.fields.map(field=>[field.name,field]));
            for(const oldField of previous.contract.entity.fields){
              if(!Object.hasOwn(oldValues,oldField.name))continue;
              const nextField=nextFields.get(oldField.name);
              let compatible=false;
              if(nextField)try{validateGeneratedAppData(contract,{[oldField.name]:oldValues[oldField.name]},{partial:true});compatible=true;}catch{}
              if(compatible)migrated[oldField.name]=oldValues[oldField.name];
              else retainGeneratedValue(retained,oldField,oldValues[oldField.name],retainedSequence);
            }
            for(const field of entity.fields){
              if(Object.hasOwn(migrated,field.name))continue;
              const variants=Object.entries(retained[field.name]||{});
              const candidates=variants.sort(([leftKey,left],[rightKey,right])=>(Number(right?.sequence)||0)-(Number(left?.sequence)||0)||(rightKey===generatedFieldShape(field)?1:0)-(leftKey===generatedFieldShape(field)?1:0)||rightKey.localeCompare(leftKey));
              for(const [,variant] of candidates){
                if(!variant||!Object.hasOwn(variant,'value'))continue;
                try{validateGeneratedAppData(contract,{[field.name]:variant.value},{partial:true});migrated[field.name]=variant.value;break;}catch{}
              }
            }
            resource.type=contract.type_pin;resource.record_version=Number(row.version)+1;resource.observed_at=this.now();resource.state={...oldState,values:migrated,retained_values:retained,retained_sequence:retainedSequence.value,updated_at:resource.observed_at};
            await c.query(`UPDATE ${this.table('resources')} SET document=$5,version=$6 WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3 AND resource_id=$4`,[...refValues(collection_ref),resource.ref.resource_id,resource,resource.record_version]);
            await c.query(`INSERT INTO ${this.table('resource_history')} VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,[...refValues(collection_ref),resource.ref.resource_id,resource.record_version,resource,resource.observed_at]);
            await c.query(`UPDATE ${this.table('collections')} SET version=version+1 WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3`,refValues(collection_ref));
          }
          await c.query(`UPDATE ${this.table('collections')} SET type_pin=$4,version=version+1 WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3`,[...refValues(collection_ref),contract.type_pin]);
        }else if(!same(collection.type_pin,contract.type_pin))throw err('CAPABILITY_UNAVAILABLE','Collection type is incompatible with this app entity.',409);
        await c.query(`INSERT INTO ${this.table('generated_app_type_history')}(tenant_id,workspace_id,app_id,entity_name,type_sha256,contract) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,[ctx.tenant_id,ctx.workspace_id,app_id,entity.name,contract.type_pin.sha256,contract]);
        await c.query(`INSERT INTO ${this.table('generated_app_datasets')}(tenant_id,workspace_id,app_id,entity_name,collection_id,type_pin,contract) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(tenant_id,workspace_id,app_id,entity_name) DO UPDATE SET collection_id=excluded.collection_id,type_pin=excluded.type_pin,contract=excluded.contract`,[ctx.tenant_id,ctx.workspace_id,app_id,entity.name,collection_id,contract.type_pin,contract]);
        if(!previous&&legacy_records[entity.name]?.length){
          const existingCount=Number((await c.query(`SELECT count(*) FROM ${this.table('resources')} WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3`,refValues(collection_ref))).rows[0].count);
          if(!existingCount){
            const imported=new Set();
            for(const legacy of legacy_records[entity.name]){
              if(!legacy||typeof legacy!=='object'||Array.isArray(legacy)||typeof legacy.id!=='string'||!legacy.id||imported.has(legacy.id))throw err('INVALID_ARGUMENT','Legacy app record identifiers must be unique strings.');
              imported.add(legacy.id);
              const values=Object.fromEntries(entity.fields.filter(field=>Object.hasOwn(legacy,field.name)).map(field=>[field.name,legacy[field.name]]));
              validateGeneratedAppData(contract,values,{partial:true});
              const now=this.now(),resource_id=id('rsc'),recordVersion=Number.isSafeInteger(Number(legacy.version))&&Number(legacy.version)>0?Number(legacy.version):1;
              const resource={ref:{...collection_ref,resource_id},type:contract.type_pin,record_version:recordVersion,authority:'flow',source:null,observed_at:legacy.updatedAt||now,state:{record_id:legacy.id,values,archived:!!legacy.archived,created_at:legacy.createdAt||now,updated_at:legacy.updatedAt||now}};
              await c.query(`INSERT INTO ${this.table('resources')} VALUES($1,$2,$3,$4,$5,$6)`,[...refValues(collection_ref),resource_id,resource,recordVersion]);
              await c.query(`INSERT INTO ${this.table('resource_history')} VALUES($1,$2,$3,$4,$5,$6,$7)`,[...refValues(collection_ref),resource_id,recordVersion,resource,resource.observed_at]);
            }
            if(imported.size)await c.query(`UPDATE ${this.table('collections')} SET version=version+1 WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3`,refValues(collection_ref));
          }
        }
        datasets.push({entity:entity.name,collection_ref,type_pin:contract.type_pin});
      }
      return {app_id,revision_id,datasets};
    });
  }
  async grantGeneratedAppAccess(ctx,app_id,role) {
    assertContext(ctx);
    if(!['view','contribute'].includes(role))throw err('INVALID_ARGUMENT','Shared app access role is invalid.');
    return this.tx(async c=>{
      const app=(await c.query(`SELECT owner_actor_id FROM ${this.table('generated_apps')} WHERE tenant_id=$1 AND workspace_id=$2 AND app_id=$3`,[ctx.tenant_id,ctx.workspace_id,app_id])).rows[0];
      if(!app)throw unavailable();
      if(app.owner_actor_id===ctx.actor_id)return {role:'owner',app_id};
      await c.query(`INSERT INTO ${this.table('memberships')} VALUES($1,$2,$3) ON CONFLICT DO NOTHING`,[ctx.tenant_id,ctx.workspace_id,ctx.actor_id]);
      const appRole=role==='view'?'reader':'writer';
      await c.query(`INSERT INTO ${this.table('generated_app_memberships')} VALUES($1,$2,$3,$4,$5) ON CONFLICT(tenant_id,workspace_id,app_id,actor_id) DO UPDATE SET role=EXCLUDED.role`,[ctx.tenant_id,ctx.workspace_id,app_id,ctx.actor_id,appRole]);
      const datasets=(await c.query(`SELECT collection_id FROM ${this.table('generated_app_datasets')} WHERE tenant_id=$1 AND workspace_id=$2 AND app_id=$3`,[ctx.tenant_id,ctx.workspace_id,app_id])).rows;
      for(const {collection_id} of datasets){
        const ref={tenant_id:ctx.tenant_id,workspace_id:ctx.workspace_id,collection_id};
        const collection=(await c.query(`SELECT owner_actor_id FROM ${this.table('collections')} WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3`,refValues(ref))).rows[0];
        if(collection?.owner_actor_id!==app.owner_actor_id)throw unavailable();
        const grantRole=appRole;
        await c.query(`INSERT INTO ${this.table('grants')} AS current_grant VALUES($1,$2,$3,$4,$5) ON CONFLICT(tenant_id,workspace_id,collection_id,actor_id) DO UPDATE SET role=CASE WHEN current_grant.role='owner' THEN 'owner' ELSE EXCLUDED.role END`,[...refValues(ref),ctx.actor_id,grantRole]);
      }
      return {app_id,role};
    });
  }
  async revokeGeneratedAppAccess(ctx,app_id,actorId=null) {
    assertContext(ctx);
    return this.tx(async c=>{
      const app=(await c.query(`SELECT owner_actor_id FROM ${this.table('generated_apps')} WHERE tenant_id=$1 AND workspace_id=$2 AND app_id=$3`,[ctx.tenant_id,ctx.workspace_id,app_id])).rows[0];
      if(!app)return {revoked:0};
      if(actorId)await c.query(`DELETE FROM ${this.table('generated_app_memberships')} WHERE tenant_id=$1 AND workspace_id=$2 AND app_id=$3 AND actor_id=$4 AND actor_id<>$5`,[ctx.tenant_id,ctx.workspace_id,app_id,actorId,app.owner_actor_id]);
      else await c.query(`DELETE FROM ${this.table('generated_app_memberships')} WHERE tenant_id=$1 AND workspace_id=$2 AND app_id=$3 AND actor_id<>$4`,[ctx.tenant_id,ctx.workspace_id,app_id,app.owner_actor_id]);
      const datasets=(await c.query(`SELECT collection_id FROM ${this.table('generated_app_datasets')} WHERE tenant_id=$1 AND workspace_id=$2 AND app_id=$3`,[ctx.tenant_id,ctx.workspace_id,app_id])).rows;
      let revoked=0;
      for(const {collection_id} of datasets){
        const result=actorId
          ? await c.query(`DELETE FROM ${this.table('grants')} WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3 AND actor_id=$4 AND actor_id<>$5`,[ctx.tenant_id,ctx.workspace_id,collection_id,actorId,app.owner_actor_id])
          : await c.query(`DELETE FROM ${this.table('grants')} WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3 AND actor_id<>$4`,[ctx.tenant_id,ctx.workspace_id,collection_id,app.owner_actor_id]);
        revoked+=result.rowCount;
      }
      if(actorId){
        const remaining=(await c.query(`SELECT 1 FROM ${this.table('grants')} WHERE tenant_id=$1 AND workspace_id=$2 AND actor_id=$3 LIMIT 1`,[ctx.tenant_id,ctx.workspace_id,actorId])).rows[0];
        if(!remaining)await c.query(`DELETE FROM ${this.table('memberships')} WHERE tenant_id=$1 AND workspace_id=$2 AND actor_id=$3`,[ctx.tenant_id,ctx.workspace_id,actorId]);
      } else {
        await c.query(`DELETE FROM ${this.table('memberships')} m WHERE m.tenant_id=$1 AND m.workspace_id=$2 AND m.actor_id<>$3 AND NOT EXISTS (SELECT 1 FROM ${this.table('grants')} g WHERE g.tenant_id=m.tenant_id AND g.workspace_id=m.workspace_id AND g.actor_id=m.actor_id)`,[ctx.tenant_id,ctx.workspace_id,app.owner_actor_id]);
      }
      return {revoked};
    });
  }
  async generatedAppData(ctx,app_id,revision_id) {
    assertContext(ctx);
    return this.tx(async c=>{
      const app=(await c.query(`SELECT owner_actor_id,revision_id,document FROM ${this.table('generated_apps')} WHERE tenant_id=$1 AND workspace_id=$2 AND app_id=$3`,[ctx.tenant_id,ctx.workspace_id,app_id])).rows[0];
      if(!app)throw unavailable();
      if(revision_id&&revision_id!==app.revision_id)throw err('VERSION_CONFLICT','App data contract changed; reload the current app.',409);
      const activeEntities=new Set(app.document.entities.map(entity=>entity.name));
      const datasets=(await c.query(`SELECT entity_name,collection_id,type_pin,contract FROM ${this.table('generated_app_datasets')} WHERE tenant_id=$1 AND workspace_id=$2 AND app_id=$3`,[ctx.tenant_id,ctx.workspace_id,app_id])).rows.filter(dataset=>activeEntities.has(dataset.entity_name));
      const viewModel={reports:{},reportInfo:{}};
      for(const dataset of datasets){
        const collection_ref={tenant_id:ctx.tenant_id,workspace_id:ctx.workspace_id,collection_id:dataset.collection_id};await this.authorize(c,ctx,collection_ref);
        const rows=(await c.query(`SELECT document FROM ${this.table('resources')} WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3 ORDER BY document->'state'->>'created_at' DESC,resource_id DESC LIMIT 5000`,refValues(collection_ref))).rows.map(row=>row.document).filter(item=>!item.state.archived).map(appRecordFromResource);
        viewModel[dataset.entity_name]=rows;
      }
      for(const binding of app.document.bindings)if(binding.query&&viewModel[binding.entity]){
        const entity=app.document.entities.find(item=>item.name===binding.entity);const result=executeReportQuery(viewModel[binding.entity],binding.query,entity);
        viewModel.reports[binding.resultKey]=result.rows;const {rows,...metadata}=result;viewModel.reportInfo[binding.resultKey]=metadata;
      }
      return {app_id,revision_id:app.revision_id,viewModel};
    });
  }
  async generatedAppAction(ctx,app_id,body) {
    assertContext(ctx);
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>!['revision_id','event','values','invocation_id'].includes(key))||typeof body.revision_id!=='string'||typeof body.event!=='string'||!body.values||typeof body.values!=='object'||Array.isArray(body.values))throw err('INVALID_ARGUMENT','Generated app action request is invalid.');
    const fingerprint=hash({app_id,...body});
    return this.tx(async c=>{
      const app=(await c.query(`SELECT owner_actor_id,revision_id,document FROM ${this.table('generated_apps')} WHERE tenant_id=$1 AND workspace_id=$2 AND app_id=$3 FOR SHARE`,[ctx.tenant_id,ctx.workspace_id,app_id])).rows[0];
      if(!app)throw unavailable();if(body.revision_id!==app.revision_id)throw err('VERSION_CONFLICT','This action came from an older app revision.',409);
      const binding=app.document.bindings.find(item=>item.event===body.event);if(!binding||!APP_OPERATIONS.has(binding.operation)||!same(binding.operation_pin,generatedOperation(binding.operation)))throw err('CAPABILITY_UNAVAILABLE','The generated app operation is unavailable.',403);
      const entity=app.document.entities.find(item=>item.name===binding.entity);if(!entity)throw unavailable();
      const dataset=(await c.query(`SELECT collection_id,type_pin,contract FROM ${this.table('generated_app_datasets')} WHERE tenant_id=$1 AND workspace_id=$2 AND app_id=$3 AND entity_name=$4`,[ctx.tenant_id,ctx.workspace_id,app_id,entity.name])).rows[0];if(!dataset)throw unavailable();
      const collection_ref={tenant_id:ctx.tenant_id,workspace_id:ctx.workspace_id,collection_id:dataset.collection_id};
      const mutating=['create','update','archive'].includes(binding.operation);await this.authorize(c,ctx,collection_ref,mutating,mutating?'UPDATE':'SHARE');
      const contract=dataset.contract,values=structuredClone(body.values),idField=binding.idField||'id';
      const fields=new Set(entity.fields.map(field=>field.name));let allowed;
      if(binding.operation==='list')allowed=new Set([...(binding.filterFields||entity.fields.map(field=>field.name)),'_query']);
      else if(binding.operation==='get')allowed=new Set([idField]);
      else if(binding.operation==='create')allowed=fields;
      else if(binding.operation==='update')allowed=new Set([...fields,idField,'expectedVersion']);
      else if(binding.operation==='archive')allowed=new Set([idField,'expectedVersion']);
      else allowed=new Set([...(binding.filterFields?.length?binding.filterFields:entity.fields.map(field=>field.name)),'_query',...(binding.query?['_reportOffset']:[])]);
      if(Object.keys(values).some(key=>!allowed.has(key)))throw err('INVALID_ARGUMENT','Action input contains an undeclared field.');
      if(['get','update','archive'].includes(binding.operation)&&(typeof values[idField]!=='string'||!values[idField].trim()))throw err('INVALID_ARGUMENT','A record must be selected for this operation.');
      let requestKey=null,operation=generatedOperation(binding.operation),oldInvocation=null;
      if(mutating){
        if(typeof body.invocation_id!=='string'||!/^invoke_[A-Za-z0-9_-]{8,64}$/.test(body.invocation_id))throw err('INVALID_ARGUMENT','A valid invocation ID is required for app writes.');
        requestKey=`app_${hash(`${ctx.actor_id}:${app_id}:${body.invocation_id}`).slice(0,32)}`;
        await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${ctx.tenant_id}:${ctx.actor_id}:${requestKey}`]);
        oldInvocation=(await c.query(`SELECT fingerprint,result FROM ${this.table('invocations')} WHERE tenant_id=$1 AND actor_id=$2 AND request_key=$3`,[ctx.tenant_id,ctx.actor_id,requestKey])).rows[0];
        if(oldInvocation){if(oldInvocation.fingerprint!==fingerprint)throw err('IDEMPOTENCY_CONFLICT','This app action ID was reused for different input.',409);return {...oldInvocation.result,replayed:true};}
      }
      const records=(await c.query(`SELECT document,version FROM ${this.table('resources')} WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3 ORDER BY document->'state'->>'created_at' DESC,resource_id DESC LIMIT 5001${mutating?' FOR UPDATE':''}`,refValues(collection_ref))).rows;
      if(records.length>5000)throw err('RESOURCE_LIMIT','Generated app collections are limited to 5,000 records.',413);
      let result=null,changedResource=null,noChange=false;
      let reportMetadata=null,reportRows=null;
      const outputRows=records.map(row=>appRecordFromResource(row.document));
      if(binding.operation==='list')result=filterGeneratedRows(outputRows.filter(item=>!item.archived),binding,values,entity);
      else if(binding.operation==='get'){result=outputRows.find(item=>item.id===values[idField])||null;if(!result)throw unavailable();}
      else if(binding.operation==='report'||binding.operation==='export'){
        const filtered=filterGeneratedRows(outputRows.filter(item=>!item.archived),binding,values,entity);
        if(binding.query){const query={...binding.query,offset:values._reportOffset===undefined||values._reportOffset===''?binding.query.offset:Number(values._reportOffset)};const report=executeReportQuery(filtered,query,entity);result=report.rows;reportRows=report.rows;const {rows,...metadata}=report;reportMetadata=metadata;}
        else result=filtered;
        if(binding.operation==='export'){const columns=(binding.query?reportFields(binding.query,entity):entity.fields).map(field=>field.name);result={filename:`${entity.name}-report.csv`,csv:[columns.map(csvCell).join(','),...result.map(row=>columns.map(field=>csvCell(row[field])).join(','))].join('\r\n')};}
      }else if(binding.operation==='create'){
        validateGeneratedAppData(contract,values);
        const now=this.now(),recordId=id('rec');changedResource={ref:{...collection_ref,resource_id:id('rsc')},type:dataset.type_pin,record_version:1,authority:'flow',source:null,observed_at:now,state:{record_id:recordId,values,archived:false,created_at:now,updated_at:now}};
        result=appRecordFromResource(changedResource);
      }else{
        const recordId=values[idField],row=records.find(item=>appRecordFromResource(item.document).id===recordId);if(!row)throw unavailable();
        if(typeof values.expectedVersion!=='number'||!Number.isSafeInteger(values.expectedVersion)||values.expectedVersion<1||Number(row.version)!==values.expectedVersion)throw err('VERSION_CONFLICT','This app record changed; refresh before retrying.',409);
        changedResource=row.document;
        if(binding.operation==='update'){
          const patch=Object.fromEntries(Object.entries(values).filter(([key])=>fields.has(key)));
          validateGeneratedAppData(contract,patch,{partial:true});
          const merged={...changedResource.state.values,...patch};validateGeneratedAppData(contract,merged,{partial:true});
          noChange=canonicalStringify(merged)===canonicalStringify(changedResource.state.values);
          if(!noChange)changedResource.state={...changedResource.state,values:merged,updated_at:this.now()};
          result=appRecordFromResource({...changedResource,record_version:Number(row.version)+(noChange?0:1)});
        }else{
          noChange=!!changedResource.state.archived;changedResource.state={...changedResource.state,archived:true,updated_at:this.now()};result={archived:true,id:recordId,version:Number(row.version)+(noChange?0:1)};
        }
        if(!noChange){changedResource.record_version=Number(row.version)+1;changedResource.observed_at=this.now();}
      }
      if(mutating){
        const invocationId=body.invocation_id,now=this.now(),stepId=null;
        if(!noChange){
          await c.query(`INSERT INTO ${this.table('resources')} VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(tenant_id,workspace_id,collection_id,resource_id) DO UPDATE SET document=excluded.document,version=excluded.version`,[...refValues(changedResource.ref),changedResource.ref.resource_id,changedResource,changedResource.record_version]);
          await c.query(`INSERT INTO ${this.table('resource_history')} VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,[...refValues(changedResource.ref),changedResource.ref.resource_id,changedResource.record_version,changedResource,now]);
          await c.query(`UPDATE ${this.table('collections')} SET version=version+1 WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3`,refValues(collection_ref));
        }
        const receipt={invocation_id:invocationId,request_key:requestKey,operation,target:changedResource?.ref||collection_ref,instance_id:`app_${hash(app_id).slice(0,32)}`,run_id:null,step_id:stepId,status:'succeeded',outcome:noChange?'no_change':'changed',resource_version:changedResource?.record_version||null,recorded_at:now};
        const viewModel=await this.generatedAppViewModel(c,ctx,app);
        const response={result,viewModel,receipt,replayed:false};
        await c.query(`INSERT INTO ${this.table('invocations')}(tenant_id,actor_id,request_key,invocation_id,workspace_id,collection_id,fingerprint,protected_input,result) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[ctx.tenant_id,ctx.actor_id,requestKey,invocationId,ctx.workspace_id,collection_ref.collection_id,fingerprint,{app_id,event:body.event,operation,values},response]);
        if(!noChange){const event={id:id('evt'),kind:'resource.changed',ref:changedResource.ref,version:changedResource.record_version,invocation_id:invocationId};await c.query(`INSERT INTO ${this.table('outbox')}(event_id,tenant_id,workspace_id,collection_id,resource_id,resource_version,invocation_id,payload) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[event.id,...refValues(changedResource.ref),changedResource.ref.resource_id,changedResource.record_version,invocationId,event]);}
        if(binding.operation==='archive')result={...result,archived:true};
        response.result=result;return response;
      }
      const viewModel=await this.generatedAppViewModel(c,ctx,app);
      if(binding.operation==='list'&&binding.entity)viewModel[binding.entity]=result;
      if(binding.operation==='get'&&binding.entity)viewModel.selectedItems={...(viewModel.selectedItems||{}),[binding.entity]:result};
      if(binding.query&&binding.resultKey){
        viewModel.reports[binding.resultKey]=reportRows||result;
        if(reportMetadata)viewModel.reportInfo[binding.resultKey]=reportMetadata;
      }
      return {result,viewModel,replayed:false};
    });
  }
  async generatedAppViewModel(c,ctx,app) {
    const activeEntities=new Set(app.document.entities.map(entity=>entity.name));
    const datasets=(await c.query(`SELECT entity_name,collection_id FROM ${this.table('generated_app_datasets')} WHERE tenant_id=$1 AND workspace_id=$2 AND app_id=$3`,[ctx.tenant_id,ctx.workspace_id,app.document.app_id])).rows.filter(dataset=>activeEntities.has(dataset.entity_name));
    const viewModel={reports:{},reportInfo:{}};
    for(const dataset of datasets){
      const collection_ref={tenant_id:ctx.tenant_id,workspace_id:ctx.workspace_id,collection_id:dataset.collection_id};await this.authorize(c,ctx,collection_ref);
      const rows=(await c.query(`SELECT document FROM ${this.table('resources')} WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3 ORDER BY document->'state'->>'created_at' DESC,resource_id DESC LIMIT 5000`,refValues(collection_ref))).rows.map(row=>row.document).filter(item=>!item.state.archived).map(appRecordFromResource);
      viewModel[dataset.entity_name]=rows;
    }
    for(const binding of app.document.bindings)if(binding.query&&viewModel[binding.entity]){
      const entity=app.document.entities.find(item=>item.name===binding.entity),report=executeReportQuery(viewModel[binding.entity],binding.query,entity);
      viewModel.reports[binding.resultKey]=report.rows;const {rows,...metadata}=report;viewModel.reportInfo[binding.resultKey]=metadata;
    }
    return viewModel;
  }
  async deleteGeneratedApp(ctx,app_id) {
    assertContext(ctx);
    return this.tx(async c=>{
      const app=(await c.query(`SELECT owner_actor_id FROM ${this.table('generated_apps')} WHERE tenant_id=$1 AND workspace_id=$2 AND app_id=$3 FOR UPDATE`,[ctx.tenant_id,ctx.workspace_id,app_id])).rows[0];if(!app)throw unavailable();if(app.owner_actor_id!==ctx.actor_id)throw unavailable();
      const datasets=(await c.query(`SELECT collection_id FROM ${this.table('generated_app_datasets')} WHERE tenant_id=$1 AND workspace_id=$2 AND app_id=$3`,[ctx.tenant_id,ctx.workspace_id,app_id])).rows;
      await c.query(`DELETE FROM ${this.table('generated_app_datasets')} WHERE tenant_id=$1 AND workspace_id=$2 AND app_id=$3`,[ctx.tenant_id,ctx.workspace_id,app_id]);
      for(const {collection_id} of datasets){
        const ref={tenant_id:ctx.tenant_id,workspace_id:ctx.workspace_id,collection_id};await this.authorize(c,ctx,ref,true,'UPDATE');
        await c.query(`DELETE FROM ${this.table('relationships')} WHERE tenant_id=$1 AND workspace_id=$2 AND (from_collection=$3 OR to_collection=$3)`,[ctx.tenant_id,ctx.workspace_id,collection_id]);
        await c.query(`DELETE FROM ${this.table('assertions')} WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3`,[ctx.tenant_id,ctx.workspace_id,collection_id]);
        await c.query(`DELETE FROM ${this.table('imports')} WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3`,[ctx.tenant_id,ctx.workspace_id,collection_id]);
        await c.query(`DELETE FROM ${this.table('resource_history')} WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3`,[ctx.tenant_id,ctx.workspace_id,collection_id]);
        await c.query(`DELETE FROM ${this.table('outbox')} WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3`,[ctx.tenant_id,ctx.workspace_id,collection_id]);
        await c.query(`DELETE FROM ${this.table('invocations')} WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3`,[ctx.tenant_id,ctx.workspace_id,collection_id]);
        await c.query(`DELETE FROM ${this.table('resources')} WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3`,[ctx.tenant_id,ctx.workspace_id,collection_id]);
        await c.query(`DELETE FROM ${this.table('grants')} WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3`,[ctx.tenant_id,ctx.workspace_id,collection_id]);
        await c.query(`DELETE FROM ${this.table('collections')} WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3`,[ctx.tenant_id,ctx.workspace_id,collection_id]);
      }
      await c.query(`DELETE FROM ${this.table('generated_apps')} WHERE tenant_id=$1 AND workspace_id=$2 AND app_id=$3`,[ctx.tenant_id,ctx.workspace_id,app_id]);return {deleted:true,app_id};
    });
  }
  async generatedAppRows(ctx,app_id,entityName,{includeArchived=false}={}) {
    assertContext(ctx);
    return this.tx(async c=>{
      const dataset=(await c.query(`SELECT collection_id FROM ${this.table('generated_app_datasets')} WHERE tenant_id=$1 AND workspace_id=$2 AND app_id=$3 AND entity_name=$4`,[ctx.tenant_id,ctx.workspace_id,app_id,entityName])).rows[0];if(!dataset)throw unavailable();
      const collection_ref={tenant_id:ctx.tenant_id,workspace_id:ctx.workspace_id,collection_id:dataset.collection_id};await this.authorize(c,ctx,collection_ref);
      return (await c.query(`SELECT document FROM ${this.table('resources')} WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3 ORDER BY document->'state'->>'created_at' DESC,resource_id DESC LIMIT 5000`,refValues(collection_ref))).rows.map(row=>row.document).filter(item=>includeArchived||!item.state.archived).map(appRecordFromResource);
    });
  }
  async grant(ctx,{collection_ref,actor_id,role='reader'}) {
    if(!/^usr_[A-Za-z0-9_-]{8,64}$/.test(actor_id||'')||!['reader','writer'].includes(role)||actor_id===ctx?.actor_id)throw err('INVALID_ARGUMENT','Invalid grant.');
    return this.tx(async c=>{const collection=await this.authorize(c,ctx,collection_ref,true,'UPDATE');if(collection.owner_actor_id!==ctx.actor_id)throw unavailable();await c.query(`INSERT INTO ${this.table('memberships')} VALUES($1,$2,$3) ON CONFLICT DO NOTHING`,[ctx.tenant_id,ctx.workspace_id,actor_id]);await c.query(`INSERT INTO ${this.table('grants')} VALUES($1,$2,$3,$4,$5) ON CONFLICT(tenant_id,workspace_id,collection_id,actor_id) DO UPDATE SET role=excluded.role`,[...refValues(collection_ref),actor_id,role]);return {granted:true};});
  }
  async revoke(ctx,{collection_ref,actor_id}) { return this.tx(async c=>{const collection=await this.authorize(c,ctx,collection_ref,true,'UPDATE');if(collection.owner_actor_id!==ctx.actor_id||actor_id===ctx.actor_id)throw unavailable();await c.query(`DELETE FROM ${this.table('grants')} WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3 AND actor_id=$4`,[...refValues(collection_ref),actor_id]);return {revoked:true};}); }
  async uninstall(ctx,instanceId) {assertContext(ctx);const result=await this.pool.query(`UPDATE ${this.table('instances')} SET document=jsonb_set(document,'{lifecycle}','"uninstalled"') WHERE tenant_id=$1 AND workspace_id=$2 AND instance_id=$3 AND owner_actor_id=$4 RETURNING document`,[ctx.tenant_id,ctx.workspace_id,instanceId,ctx.actor_id]);if(!result.rows.length)throw unavailable();return result.rows[0].document;}
  async reinstall(ctx,instanceId) {assertContext(ctx);const result=await this.pool.query(`UPDATE ${this.table('instances')} SET document=jsonb_set(document,'{lifecycle}','"installed"') WHERE tenant_id=$1 AND workspace_id=$2 AND instance_id=$3 AND owner_actor_id=$4 RETURNING document`,[ctx.tenant_id,ctx.workspace_id,instanceId,ctx.actor_id]);if(!result.rows.length)throw unavailable();return result.rows[0].document;}

  async createRun(ctx, { objective, instance_id, run_id }) {
    assertContext(ctx);
    if(typeof objective!=='string'||!objective.trim()||objective.length>2000)throw err('INVALID_ARGUMENT','A bounded objective is required.');
    if(run_id!==undefined&&!/^run_[a-f0-9]{32}$/.test(run_id))throw err('INVALID_ARGUMENT','Invalid host run ID.');
    return this.tx(async c=>{
      if(run_id){
        await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`${ctx.actor_id}:${run_id}`]);
        const previous=(await c.query(`SELECT document,checkpoint,collection_id FROM ${this.table('runs')} WHERE tenant_id=$1 AND workspace_id=$2 AND run_id=$3 AND actor_id=$4`,[ctx.tenant_id,ctx.workspace_id,run_id,ctx.actor_id])).rows[0];
        if(previous){await this.authorize(c,ctx,{tenant_id:ctx.tenant_id,workspace_id:ctx.workspace_id,collection_id:previous.collection_id});if(previous.document.objective!==objective)throw err('IDEMPOTENCY_CONFLICT','Run objective changed.',409);return {...previous.document,checkpoint:previous.checkpoint};}
      }
      const binding=(await c.query(`SELECT document FROM ${this.table('instances')} WHERE tenant_id=$1 AND workspace_id=$2 AND instance_id=$3`,[ctx.tenant_id,ctx.workspace_id,instance_id])).rows[0]?.document;
      if(!binding||binding.lifecycle!=='installed')throw unavailable();
      const dataset=binding.datasets.find(d=>d.alias==='commitments');if(!dataset)throw unavailable();
      if(!dataset.requested_operations.some(operation=>same(operation,OPERATION_PINS.list)))throw err('CAPABILITY_UNAVAILABLE','The applet cannot read this collection.',403);
      await this.authorize(c,ctx,dataset.collection);
      const rows=(await c.query(`SELECT document->'ref' AS ref FROM ${this.table('resources')} WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3 ORDER BY resource_id LIMIT 64`,refValues(dataset.collection))).rows;
      const now=this.now(),runId=run_id||id('run'),stepId=id('stp'),invocationId=id('inv');
      const receipt={invocation_id:invocationId,operation:OPERATION_PINS.list,target:dataset.collection,instance_id,run_id:runId,step_id:stepId,status:'succeeded',outcome:'read',recorded_at:now};
      const run={id:runId,scope:{tenant_id:ctx.tenant_id,workspace_id:ctx.workspace_id},owner_actor_id:ctx.actor_id,record_version:1,objective,status:'waiting',resource_refs:rows.map(r=>r.ref),steps:[{id:stepId,operation:OPERATION_PINS.list,status:'succeeded',depends_on:[],invocation_id:invocationId}],updated_at:now};
      validateContract('execution-run',run);
      await c.query(`INSERT INTO ${this.table('invocations')}(tenant_id,actor_id,request_key,invocation_id,workspace_id,collection_id,fingerprint,protected_input,result) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[ctx.tenant_id,ctx.actor_id,`read_${runId}`,invocationId,ctx.workspace_id,dataset.collection.collection_id,hash(receipt),{operation:OPERATION_PINS.list,target:dataset.collection},{receipt,resource_refs:run.resource_refs,completeness:rows.length===64?'partial':'complete'}]);
      await c.query(`INSERT INTO ${this.table('runs')}(tenant_id,workspace_id,run_id,actor_id,document,collection_id) VALUES($1,$2,$3,$4,$5,$6)`,[ctx.tenant_id,ctx.workspace_id,runId,ctx.actor_id,run,dataset.collection.collection_id]);
      return {...run,checkpoint:{}};
    });
  }
  async getRun(ctx,runId) {
    assertContext(ctx);
    return this.tx(async c=>{const row=(await c.query(`SELECT document,checkpoint,collection_id FROM ${this.table('runs')} WHERE tenant_id=$1 AND workspace_id=$2 AND run_id=$3 AND actor_id=$4`,[ctx.tenant_id,ctx.workspace_id,runId,ctx.actor_id])).rows[0];if(!row||!row.collection_id)throw unavailable();await this.authorize(c,ctx,{tenant_id:ctx.tenant_id,workspace_id:ctx.workspace_id,collection_id:row.collection_id});for(const ref of row.document.resource_refs)await this.authorize(c,ctx,ref);return {...row.document,checkpoint:row.checkpoint};});
  }
  async listRunMessages(ctx,runId) {
    if(typeof runId!=='string'||!/^run_[A-Za-z0-9_-]{8,64}$/.test(runId))throw err('INVALID_ARGUMENT','A valid task ID is required.');
    return this.tx(async c=>{
      const row=(await c.query(`SELECT document,collection_id FROM ${this.table('runs')} WHERE tenant_id=$1 AND workspace_id=$2 AND run_id=$3 AND actor_id=$4 FOR SHARE`,[ctx.tenant_id,ctx.workspace_id,runId,ctx.actor_id])).rows[0];
      if(!row?.collection_id)throw unavailable();
      await this.authorize(c,ctx,{tenant_id:ctx.tenant_id,workspace_id:ctx.workspace_id,collection_id:row.collection_id});for(const ref of row.document.resource_refs)await this.authorize(c,ctx,ref);
      const result=await c.query(`SELECT message_id,role,author_id,content,created_at FROM ${this.table('run_messages')} WHERE tenant_id=$1 AND workspace_id=$2 AND run_id=$3 ORDER BY sequence`,[ctx.tenant_id,ctx.workspace_id,runId]);
      return result.rows.map(item=>({message_id:item.message_id,role:item.role,author_id:item.author_id,content:item.content,created_at:new Date(item.created_at).toISOString()}));
    });
  }
  async appendRunMessages(ctx,runId,messages) {
    if(typeof runId!=='string'||!/^run_[A-Za-z0-9_-]{8,64}$/.test(runId))throw err('INVALID_ARGUMENT','A valid task ID is required.');
    if(!Array.isArray(messages)||messages.length<1||messages.length>10)throw err('INVALID_ARGUMENT','Add between 1 and 10 task messages.');
    const ids=new Set();
    for(const message of messages){
      if(!message||typeof message!=='object'||Array.isArray(message)||Object.keys(message).some(key=>!['message_id','role','content'].includes(key))||typeof message.message_id!=='string'||!/^msg_[A-Za-z0-9_-]{8,64}$/.test(message.message_id)||ids.has(message.message_id)||!['user','assistant'].includes(message.role)||typeof message.content!=='string'||!message.content.trim()||message.content.length>4000)throw err('INVALID_ARGUMENT','Task messages must have a unique ID, supported author, and bounded text.');
      ids.add(message.message_id);
    }
    return this.tx(async c=>{
      const row=(await c.query(`SELECT document,collection_id FROM ${this.table('runs')} WHERE tenant_id=$1 AND workspace_id=$2 AND run_id=$3 AND actor_id=$4 FOR UPDATE`,[ctx.tenant_id,ctx.workspace_id,runId,ctx.actor_id])).rows[0];
      if(!row?.collection_id)throw unavailable();
      await this.authorize(c,ctx,{tenant_id:ctx.tenant_id,workspace_id:ctx.workspace_id,collection_id:row.collection_id});for(const ref of row.document.resource_refs)await this.authorize(c,ctx,ref);
      for(const message of messages){
        const inserted=await c.query(`INSERT INTO ${this.table('run_messages')} AS existing(tenant_id,workspace_id,run_id,message_id,role,author_id,content) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(tenant_id,workspace_id,run_id,message_id) DO UPDATE SET message_id=excluded.message_id WHERE existing.role=excluded.role AND existing.author_id IS NOT DISTINCT FROM excluded.author_id AND existing.content=excluded.content RETURNING message_id`,[ctx.tenant_id,ctx.workspace_id,runId,message.message_id,message.role,message.role==='user'?ctx.actor_id:null,message.content.trim()]);
        if(!inserted.rows.length)throw err('IDEMPOTENCY_CONFLICT','A task message ID was already used for different content.',409);
      }
      const result=await c.query(`SELECT message_id,role,author_id,content,created_at FROM ${this.table('run_messages')} WHERE tenant_id=$1 AND workspace_id=$2 AND run_id=$3 ORDER BY sequence`,[ctx.tenant_id,ctx.workspace_id,runId]);
      return result.rows.map(item=>({message_id:item.message_id,role:item.role,author_id:item.author_id,content:item.content,created_at:new Date(item.created_at).toISOString()}));
    });
  }
  async runs(ctx) {
    assertContext(ctx);const rows=(await this.pool.query(`SELECT run_id FROM ${this.table('runs')} WHERE tenant_id=$1 AND workspace_id=$2 AND actor_id=$3 ORDER BY document->>'updated_at' DESC LIMIT 50`,[ctx.tenant_id,ctx.workspace_id,ctx.actor_id])).rows;
    const result=[];for(const row of rows){try{result.push(await this.getRun(ctx,row.run_id));}catch(error){if(error.code!=='NOT_AVAILABLE')throw error;}}return result;
  }
  async runInstanceId(ctx,runId) {
    const run=await this.getRun(ctx,runId);
    const invocation=run.steps.find(step=>same(step.operation,OPERATION_PINS.list))?.invocation_id;
    const receipt=invocation?(await this.pool.query(`SELECT result->'receipt' AS receipt FROM ${this.table('invocations')} WHERE tenant_id=$1 AND workspace_id=$2 AND actor_id=$3 AND invocation_id=$4`,[ctx.tenant_id,ctx.workspace_id,ctx.actor_id,invocation])).rows[0]?.receipt:null;
    if(!receipt||receipt.run_id!==runId||typeof receipt.instance_id!=='string')throw unavailable();
    return receipt.instance_id;
  }
  async checkpointRun(ctx,runId,checkpoint,{expected_version}={}) {
    if(!checkpoint||typeof checkpoint!=='object'||Array.isArray(checkpoint)||Object.keys(checkpoint).some(k=>!['view','sections','focus','surface','grammar_digest','instance_id'].includes(k))||Buffer.byteLength(JSON.stringify(checkpoint))>128*1024)throw err('INVALID_ARGUMENT','Invalid execution checkpoint.');
    if(checkpoint.view!==undefined&&!['today','weekly-review','custom'].includes(checkpoint.view)||checkpoint.sections!==undefined&&(!Array.isArray(checkpoint.sections)||checkpoint.sections.length>8||new Set(checkpoint.sections).size!==checkpoint.sections.length||checkpoint.sections.some(s=>!['metrics','commitments','calendar','completed'].includes(s)))||checkpoint.focus!==undefined&&!['open','completed','all'].includes(checkpoint.focus))throw err('INVALID_ARGUMENT','Invalid execution checkpoint fields.');
    if(checkpoint.view==='custom') {
      const surface=checkpoint.surface;
      if(!surface||typeof surface!=='object'||Array.isArray(surface)||Object.keys(surface).some(k=>!['title','intent'].includes(k))||typeof surface.title!=='string'||!surface.title.trim()||surface.title.length>80||typeof surface.intent!=='string'||!surface.intent.trim()||Buffer.byteLength(surface.intent)>8192||!/^app_[A-Za-z0-9_-]{8,64}$/.test(checkpoint.instance_id||'')||!/^[a-f0-9]{64}$/.test(checkpoint.grammar_digest||'')||checkpoint.surface_document!==undefined)throw err('INVALID_ARGUMENT','Invalid custom execution checkpoint.');
      if(checkpoint.instance_id!==await this.runInstanceId(ctx,runId))throw err('CAPABILITY_UNAVAILABLE','Checkpoint installation does not match this run.',409);
    } else if(['surface','grammar_digest','instance_id'].some(key=>checkpoint[key]!==undefined))throw err('INVALID_ARGUMENT','Surface fields require a custom checkpoint.');
    const previous=await this.getRun(ctx,runId);
    if(expected_version!==undefined&&previous.record_version!==expected_version)throw err('VERSION_CONFLICT','Execution changed.',409);
    const document=(({checkpoint,...run})=>run)(previous);document.record_version++;document.updated_at=this.now();
    const result=await this.pool.query(`UPDATE ${this.table('runs')} SET document=$5,version=$6,checkpoint=$7 WHERE tenant_id=$1 AND workspace_id=$2 AND run_id=$3 AND actor_id=$4 AND version=$8 RETURNING document,checkpoint`,[ctx.tenant_id,ctx.workspace_id,runId,ctx.actor_id,document,document.record_version,clone(checkpoint),previous.record_version]);
    if(!result.rows.length)throw err('VERSION_CONFLICT','Execution changed.',409);return {...result.rows[0].document,checkpoint:result.rows[0].checkpoint};
  }
  async saveRun(ctx,document,{expected_version}={}) {
    validateContract('execution-run',document);assertContext(ctx);
    if(document.scope.tenant_id!==ctx.tenant_id||document.scope.workspace_id!==ctx.workspace_id||document.owner_actor_id!==ctx.actor_id)throw unavailable();
    const ids=new Set(document.steps.map(s=>s.id));if(ids.size!==document.steps.length)throw err('INVALID_ARGUMENT','Execution step IDs must be unique.');
    const graph=new Map(document.steps.map(s=>[s.id,s.depends_on]));const visit=(key,stack=new Set())=>{if(stack.has(key))throw err('INVALID_ARGUMENT','Execution dependencies contain a cycle.');if(!graph.has(key))throw err('INVALID_ARGUMENT','Execution dependency is missing.');const next=new Set(stack).add(key);for(const dep of graph.get(key))visit(dep,next);};for(const key of ids)visit(key);
    return this.tx(async c=>{
      const prior=(await c.query(`SELECT document FROM ${this.table('runs')} WHERE tenant_id=$1 AND workspace_id=$2 AND run_id=$3 AND actor_id=$4 FOR UPDATE`,[ctx.tenant_id,ctx.workspace_id,document.id,ctx.actor_id])).rows[0]?.document;
      if(!prior)throw unavailable();if(expected_version!==prior.record_version||document.record_version!==prior.record_version+1)throw err('VERSION_CONFLICT','Execution changed.',409);
      const allowed={pending:['running','cancelled'],running:['running','waiting','succeeded','failed','cancelled'],waiting:['waiting','running','succeeded','failed','cancelled']};if(!allowed[prior.status]?.includes(document.status))throw err('PRECONDITION_FAILED','Invalid execution transition.',409);
      for(const ref of document.resource_refs)await this.authorize(c,ctx,ref);
      for(const step of document.steps){assertOperationPin(step.operation);if(['running','outcome_unknown','succeeded'].includes(step.status)&&!step.invocation_id)throw err('PRECONDITION_FAILED','Execution step requires a receipt reference.',409);if(step.status==='succeeded'){const result=(await c.query(`SELECT result FROM ${this.table('invocations')} WHERE invocation_id=$1 AND tenant_id=$2 AND actor_id=$3`,[step.invocation_id,ctx.tenant_id,ctx.actor_id])).rows[0]?.result?.receipt;if(!result||result.status!=='succeeded'||result.run_id!==document.id||result.step_id!==step.id||!same(result.operation,step.operation))throw err('PRECONDITION_FAILED','Execution success requires a matching confirmed receipt.',409);}}
      if(document.status==='succeeded'&&document.steps.some(s=>s.status!=='succeeded')||['failed','cancelled'].includes(document.status)&&document.steps.some(s=>!['succeeded','failed','cancelled'].includes(s.status)))throw err('PRECONDITION_FAILED','Execution still has unresolved steps.',409);
      await c.query(`UPDATE ${this.table('runs')} SET document=$4,version=$5 WHERE tenant_id=$1 AND workspace_id=$2 AND run_id=$3`,[ctx.tenant_id,ctx.workspace_id,document.id,document,document.record_version]);return document;
    });
  }
  async installPackage(ctx,compiled,{collection_ref,instance_id}={}) {
    const verified=compileAppletPackage(compiled.source);
    if(verified.pin.id.startsWith('flow.')&&!Object.values(BUILTIN_APPLETS).some(b=>same(b.pin,verified.pin)))throw err('CAPABILITY_UNAVAILABLE','Reserved publisher namespace is not available.',403);
    if(!same(verified.pin,compiled.pin))throw err('INVALID_ARGUMENT','Compiled applet digest does not match its source.');
    return this.tx(async c=>{
      const collection=await this.authorize(c,ctx,collection_ref,true,'UPDATE');
      if(collection.owner_actor_id!==ctx.actor_id)throw unavailable();
      const requirement=verified.manifest.bindings.find(b=>b.alias==='commitments');
      if(!requirement||!same(requirement.resource_type,collection.type_pin))throw err('CAPABILITY_UNAVAILABLE','Applet type requirement is incompatible.',409);
      const existing=(await c.query(`SELECT digest FROM ${this.table('packages')} WHERE tenant_id=$1 AND workspace_id=$2 AND artifact_id=$3 AND version=$4`,[ctx.tenant_id,ctx.workspace_id,verified.pin.id,verified.pin.version])).rows[0];
      if(existing&&existing.digest!==verified.pin.sha256)throw err('VERSION_CONFLICT','Published applet version has different content.',409);
      await c.query(`INSERT INTO ${this.table('packages')} VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,[ctx.tenant_id,ctx.workspace_id,verified.pin.id,verified.pin.version,verified.pin.sha256,verified]);
      if(instance_id){const current=(await c.query(`SELECT document,owner_actor_id FROM ${this.table('instances')} WHERE tenant_id=$1 AND workspace_id=$2 AND instance_id=$3 FOR UPDATE`,[ctx.tenant_id,ctx.workspace_id,instance_id])).rows[0];if(!current||current.owner_actor_id!==ctx.actor_id)throw unavailable();}
      const binding={instance_id:instance_id||id('app'),scope:{tenant_id:ctx.tenant_id,workspace_id:ctx.workspace_id},applet:verified.pin,datasets:[{alias:'commitments',collection:collection_ref,resource_type:TYPE_PINS.commitment,requested_operations:requirement.operations}],lifecycle:'installed'};validateContract('applet-binding',binding);
      await c.query(`INSERT INTO ${this.table('instances')} VALUES($1,$2,$3,$4,$5) ON CONFLICT(tenant_id,workspace_id,instance_id) DO UPDATE SET document=excluded.document`,[ctx.tenant_id,ctx.workspace_id,binding.instance_id,ctx.actor_id,binding]);return binding;
    });
  }
  async packageForInstance(ctx,instanceId) {
    const instances=await this.instances(ctx),instance=instances.find(i=>i.instance_id===instanceId);if(!instance)throw unavailable();
    const builtin=Object.values(BUILTIN_APPLETS).find(a=>same(a.pin,instance.applet));if(builtin)return clone(builtin);
    const row=(await this.pool.query(`SELECT document FROM ${this.table('packages')} WHERE tenant_id=$1 AND workspace_id=$2 AND artifact_id=$3 AND version=$4 AND digest=$5`,[ctx.tenant_id,ctx.workspace_id,instance.applet.id,instance.applet.version,instance.applet.sha256])).rows[0];if(!row)throw unavailable();return row.document;
  }
  async changes(ctx,{collection_ref,after=null,limit=100}) {
    if(!Number.isInteger(limit)||limit<1||limit>100||after!==null&&!Number.isFinite(Date.parse(after)))throw err('INVALID_ARGUMENT','Invalid change query.');
    return this.tx(async c=>{await this.authorize(c,ctx,collection_ref);return (await c.query(`SELECT payload FROM ${this.table('outbox')} WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3 AND ($4::timestamptz IS NULL OR created_at>$4) ORDER BY created_at,event_id LIMIT $5`,[...refValues(collection_ref),after,limit])).rows.map(r=>r.payload);});
  }
  async context(ctx,{collection_ref,status='open',limit=100}={}) {
    const result=await this.list(ctx,{collection_ref,status,limit});
    return {scope:{tenant_id:ctx.tenant_id,workspace_id:ctx.workspace_id},items:result.items.map(resource=>({resource,source:'flow',resource_version:resource.record_version,observed_at:resource.observed_at,selection_reason:'authorized current commitment',assertion_status:'authoritative'})),completeness:result.completeness,next_cursor:result.next_cursor,observed_at:result.observed_at};
  }
  async putCalendar(ctx,result) {
    validateContract('calendar-result',result);assertContext(ctx);
    return this.tx(async c=>{
      const workspace=(await c.query(`SELECT owner_actor_id FROM ${this.table('workspaces')} WHERE tenant_id=$1 AND workspace_id=$2`,[ctx.tenant_id,ctx.workspace_id])).rows[0];if(workspace?.owner_actor_id!==ctx.actor_id)throw unavailable();
      for(const item of result.items){inScope(ctx,item.ref);assertTypePin(item.type);if(!same(item.type,TYPE_PINS.calendar)||item.source.account_binding_id!==result.source_binding_id||item.source.container_id!==result.coverage.container_id)throw err('INVALID_ARGUMENT','Calendar source scope mismatch.');}
      const collections=[...new Set(result.items.map(i=>i.ref.collection_id))];
      for(const collection of collections){await c.query(`INSERT INTO ${this.table('collections')}(tenant_id,workspace_id,collection_id,owner_actor_id,type_pin) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,[ctx.tenant_id,ctx.workspace_id,collection,ctx.actor_id,TYPE_PINS.calendar]);await c.query(`INSERT INTO ${this.table('grants')} VALUES($1,$2,$3,$4,'owner') ON CONFLICT DO NOTHING`,[ctx.tenant_id,ctx.workspace_id,collection,ctx.actor_id]);const registered=await this.authorize(c,ctx,{tenant_id:ctx.tenant_id,workspace_id:ctx.workspace_id,collection_id:collection},true,'UPDATE');if(!same(registered.type_pin,TYPE_PINS.calendar)||registered.owner_actor_id!==ctx.actor_id)throw err('INVALID_ARGUMENT','Calendar collection has incompatible ownership or type.');}
      for(const input of result.items){const item=clone(input);const previous=(await c.query(`SELECT document,version FROM ${this.table('resources')} WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3 AND resource_id=$4 FOR UPDATE`,[...refValues(item.ref),item.ref.resource_id])).rows[0];if(previous){if(!same(previous.document.source,item.source))throw err('INVALID_ARGUMENT','Source identity collision.');item.record_version=Number(previous.version)+(same(previous.document.state,item.state)?0:1);}
        await c.query(`INSERT INTO ${this.table('resources')} VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(tenant_id,workspace_id,collection_id,resource_id) DO UPDATE SET document=excluded.document,version=excluded.version`,[...refValues(item.ref),item.ref.resource_id,item,item.record_version]);}
      return result;
    });
  }
  async link(ctx,relationship) {
    validateContract('relationship',relationship);assertRelationshipPin(relationship.type);inScope(ctx,relationship.from);inScope(ctx,relationship.to);
    if(relationship.provenance.actor_ref!==ctx.actor_id)throw unavailable();
    return this.tx(async c=>{await this.authorize(c,ctx,relationship.from,true,'UPDATE');await this.authorize(c,ctx,relationship.to);
      const from=(await c.query(`SELECT document FROM ${this.table('resources')} WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3 AND resource_id=$4`,[...refValues(relationship.from),relationship.from.resource_id])).rows[0]?.document;
      const to=(await c.query(`SELECT document FROM ${this.table('resources')} WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3 AND resource_id=$4`,[...refValues(relationship.to),relationship.to.resource_id])).rows[0]?.document;
      if(!from||!to||!same(from.type,TYPE_PINS.commitment)||!same(to.type,TYPE_PINS.calendar))throw err('INVALID_ARGUMENT','Relationship endpoint type is invalid.');
      const prior=(await c.query(`SELECT document FROM ${this.table('relationships')} WHERE tenant_id=$1 AND workspace_id=$2 AND relationship_id=$3`,[ctx.tenant_id,ctx.workspace_id,relationship.id])).rows[0]?.document;if(prior&&(!same(prior.from,relationship.from)||!same(prior.to,relationship.to)))throw err('IDEMPOTENCY_CONFLICT','Relationship ID belongs to different endpoints.',409);const saved=await c.query(`INSERT INTO ${this.table('relationships')} AS stored VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(tenant_id,workspace_id,from_collection,from_resource,to_collection,to_resource) DO UPDATE SET document=stored.document RETURNING document`,[ctx.tenant_id,ctx.workspace_id,relationship.id,relationship.from.collection_id,relationship.from.resource_id,relationship.to.collection_id,relationship.to.resource_id,relationship]);return saved.rows[0].document;});
  }
  async relationships(ctx,ref) {
    return this.tx(async c=>{await this.authorize(c,ctx,ref);const rows=(await c.query(`SELECT document FROM ${this.table('relationships')} WHERE tenant_id=$1 AND workspace_id=$2 AND from_collection=$3 AND from_resource=$4`,[...refValues(ref),ref.resource_id])).rows;const items=[];for(const row of rows){try{await this.authorize(c,ctx,row.document.to);items.push(row.document);}catch(error){if(error.code!=='NOT_AVAILABLE')throw error;}}return items;});
  }
  async importLegacy(ctx,{source_id,records,collection_ref,fail_after=null}) {
    if(typeof source_id!=='string'||source_id.length>256||!source_id||!Array.isArray(records)||records.length>25000)throw err('INVALID_ARGUMENT','Invalid legacy import.');
    const ids=new Set();for(const r of records){if(!r||typeof r.id!=='string'||ids.has(r.id))throw err('INVALID_ARGUMENT','Legacy IDs must be unique.');ids.add(r.id);validateContract('commitment',r.state);validDue(r.state.due);}
    return this.tx(async c=>{const collection=await this.authorize(c,ctx,collection_ref,true,'UPDATE');if(collection.owner_actor_id!==ctx.actor_id||!same(collection.type_pin,TYPE_PINS.commitment))throw unavailable();const mappings=[];let changed=0;
      for(const record of records){const prior=(await c.query(`SELECT collection_id,resource_id FROM ${this.table('imports')} WHERE tenant_id=$1 AND workspace_id=$2 AND source_id=$3 AND legacy_id=$4`,[ctx.tenant_id,ctx.workspace_id,source_id,record.id])).rows[0];if(prior){if(prior.collection_id!==collection_ref.collection_id)throw err('IDEMPOTENCY_CONFLICT','Legacy source was already imported into another collection.',409);mappings.push({legacy_id:record.id,ref:{...collection_ref,resource_id:prior.resource_id}});continue;}
        const resource={ref:{...collection_ref,resource_id:id('rsc')},type:TYPE_PINS.commitment,record_version:1,authority:'flow',source:null,observed_at:this.now(),state:record.state};validateContract('resource',resource);
        await c.query(`INSERT INTO ${this.table('resources')} VALUES($1,$2,$3,$4,$5,1)`,[...refValues(resource.ref),resource.ref.resource_id,resource]);await c.query(`INSERT INTO ${this.table('resource_history')} VALUES($1,$2,$3,$4,1,$5,$6)`,[...refValues(resource.ref),resource.ref.resource_id,resource,resource.observed_at]);await c.query(`INSERT INTO ${this.table('imports')} VALUES($1,$2,$3,$4,$5,$6)`,[ctx.tenant_id,ctx.workspace_id,source_id,record.id,collection_ref.collection_id,resource.ref.resource_id]);mappings.push({legacy_id:record.id,ref:resource.ref});changed++;
        if(fail_after!==null&&changed>=fail_after)throw err('IMPORT_INTERRUPTED','Injected import interruption.',500);
      }
      if(changed)await c.query(`UPDATE ${this.table('collections')} SET version=version+1 WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3`,refValues(collection_ref));return {mappings,imported:changed};});
  }

  async putEvidence(ctx,{evidence_id=id('evi'),content}) {
    assertContext(ctx);
    if(!/^evi_[A-Za-z0-9_-]{8,64}$/.test(evidence_id)||typeof content!=='string'||!content.trim()||content.length>8192)throw err('INVALID_ARGUMENT','Invalid evidence.');
    const result=await this.pool.query(`INSERT INTO ${this.table('evidence')}(tenant_id,workspace_id,evidence_id,owner_actor_id,content) SELECT $1,$2,$3,$4,$5 WHERE EXISTS(SELECT 1 FROM ${this.table('memberships')} WHERE tenant_id=$1 AND workspace_id=$2 AND actor_id=$4) ON CONFLICT DO NOTHING RETURNING evidence_id`,[ctx.tenant_id,ctx.workspace_id,evidence_id,ctx.actor_id,content]);
    if(!result.rows.length)throw unavailable();return {evidence_id,recorded_at:this.now()};
  }
  async putAssertion(ctx,{assertion_id=id('ast'),resource_ref,evidence_id,value,valid_from,valid_to=null}) {
    if(!/^ast_[A-Za-z0-9_-]{8,64}$/.test(assertion_id)||!Number.isFinite(Date.parse(valid_from))||valid_to!==null&&(!Number.isFinite(Date.parse(valid_to))||Date.parse(valid_to)<=Date.parse(valid_from))||Buffer.byteLength(canonicalStringify(value))>8192)throw err('INVALID_ARGUMENT','Invalid temporal assertion.');
    return this.tx(async c=>{
      await this.authorize(c,ctx,resource_ref,true,'UPDATE');
      const evidence=(await c.query(`SELECT owner_actor_id,deleted_at FROM ${this.table('evidence')} WHERE tenant_id=$1 AND workspace_id=$2 AND evidence_id=$3 FOR SHARE`,[ctx.tenant_id,ctx.workspace_id,evidence_id])).rows[0];if(!evidence||evidence.owner_actor_id!==ctx.actor_id||evidence.deleted_at)throw unavailable();
      const prior=(await c.query(`SELECT * FROM ${this.table('assertions')} WHERE tenant_id=$1 AND workspace_id=$2 AND assertion_id=$3 AND recorded_to IS NULL FOR UPDATE`,[ctx.tenant_id,ctx.workspace_id,assertion_id])).rows[0];
      if(prior&&(prior.collection_id!==resource_ref.collection_id||prior.resource_id!==resource_ref.resource_id))throw err('IDEMPOTENCY_CONFLICT','Assertion identity belongs to another resource.',409);
      const at=new Date(Math.max(Date.parse(this.now()),prior?Date.parse(prior.recorded_from)+1:0)).toISOString();
      if(prior)await c.query(`UPDATE ${this.table('assertions')} SET recorded_to=$4 WHERE tenant_id=$1 AND workspace_id=$2 AND assertion_id=$3 AND recorded_to IS NULL`,[ctx.tenant_id,ctx.workspace_id,assertion_id,at]);
      await c.query(`INSERT INTO ${this.table('assertions')} VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NULL)`,[ctx.tenant_id,ctx.workspace_id,assertion_id,resource_ref.collection_id,resource_ref.resource_id,evidence_id,value,valid_from,valid_to,at]);return {assertion_id,recorded_at:at,valid_from,valid_to};
    });
  }
  async assertionHistory(ctx,{resource_ref,valid_at,recorded_at=this.now()}) {
    if(!Number.isFinite(Date.parse(valid_at))||!Number.isFinite(Date.parse(recorded_at)))throw err('INVALID_ARGUMENT','Historical query timestamps are invalid.');
    return this.tx(async c=>{await this.authorize(c,ctx,resource_ref);return (await c.query(`SELECT a.assertion_id,a.value,a.valid_from,a.valid_to,a.recorded_from,a.recorded_to,a.evidence_id FROM ${this.table('assertions')} a JOIN ${this.table('evidence')} e USING(tenant_id,workspace_id,evidence_id) WHERE a.tenant_id=$1 AND a.workspace_id=$2 AND a.collection_id=$3 AND a.resource_id=$4 AND a.valid_from<=$5 AND (a.valid_to IS NULL OR a.valid_to>$5) AND a.recorded_from<=$6 AND (a.recorded_to IS NULL OR a.recorded_to>$6) AND e.deleted_at IS NULL AND e.owner_actor_id=$7 ORDER BY a.assertion_id`,[...refValues(resource_ref),resource_ref.resource_id,valid_at,recorded_at,ctx.actor_id])).rows;});
  }
  async deleteEvidence(ctx,evidenceId) {
    assertContext(ctx);const result=await this.pool.query(`UPDATE ${this.table('evidence')} SET content=NULL,deleted_at=$5 WHERE tenant_id=$1 AND workspace_id=$2 AND evidence_id=$3 AND owner_actor_id=$4 RETURNING evidence_id`,[ctx.tenant_id,ctx.workspace_id,evidenceId,ctx.actor_id,this.now()]);if(!result.rows.length)throw unavailable();return {deleted:true};
  }
  async resourceHistory(ctx,ref) {
    return this.tx(async c=>{await this.authorize(c,ctx,ref);return (await c.query(`SELECT document,recorded_at FROM ${this.table('resource_history')} WHERE tenant_id=$1 AND workspace_id=$2 AND collection_id=$3 AND resource_id=$4 ORDER BY version`,[...refValues(ref),ref.resource_id])).rows;});
  }
}
