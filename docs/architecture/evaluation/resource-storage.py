#!/usr/bin/env python3
"""Disposable native PostgreSQL proof. No workspace database, credentials, or runtime imports."""
import concurrent.futures, hashlib, json, os, pathlib, platform, re, shutil, statistics, subprocess, tempfile, time
from datetime import datetime,timezone
ROOT=pathlib.Path(__file__).resolve().parents[3]
BIN=pathlib.Path(os.environ.get('FLUID_EVAL_PG_BIN','/opt/homebrew/opt/postgresql@14/bin'))
TMP=pathlib.Path(tempfile.mkdtemp(prefix='flow-storage-',dir='/private/tmp'))
SOCKET=TMP/'s';SOCKET.mkdir(mode=0o700)
DATA=TMP/'db';PORT='55479'
env={**os.environ,'PGHOST':str(SOCKET),'PGPORT':PORT,'PGDATABASE':'postgres','PGUSER':os.environ.get('USER','postgres')}
results=[];timings=[]
def run(tool,*args,**kw):
 return subprocess.run([str(BIN/tool),*map(str,args)],env=env,text=True,capture_output=True,check=True,**kw)
def sql(query):return run('psql','-X','-q','-A','-t','-v','ON_ERROR_STOP=1','-c',query).stdout.strip()
def check(name,query,expected):
 actual=sql(query);results.append({'case':name,'passed':actual==expected,'expected':expected,'actual':actual});assert actual==expected,(name,actual,expected)
def rejection(name,query):
 try:sql(query)
 except subprocess.CalledProcessError as e:results.append({'case':name,'passed':True,'sqlstate_hint':e.stderr.splitlines()[0]});return
 raise AssertionError(name+' unexpectedly succeeded')
def bench(label,query,repeat):
 text='\\timing on\n'+'\n'.join(query+';' for _ in range(105))+'\n'
 out=run('psql','-X','-q','-A','-t','-v','ON_ERROR_STOP=1',input=text).stdout
 values=[float(v) for v in re.findall(r'Time: ([0-9.]+) ms',out)][5:]
 assert len(values)==100,(label,len(values))
 timings.append({'operation':label,'repeat':repeat,'samples':len(values),'p50_ms':statistics.median(values),'p95_ms':sorted(values)[94],'min_ms':min(values),'max_ms':max(values)})
started=time.monotonic()
try:
 run('initdb','-D',DATA,'--no-locale','--encoding=UTF8','--auth-local=trust','--auth-host=reject')
 run('pg_ctl','-D',DATA,'-l',TMP/'postgres.log','-o',f"-k {SOCKET} -p {PORT} -h ''",'-w','start')
 check('durability_fsync','SHOW fsync','on')
 fixture=pathlib.Path(__file__).with_suffix('.sql').read_text();sql(fixture)
 check('exact_scoped_count',"SELECT count(*) FROM resources WHERE collection_id='shared_items'",'100000')
 rejection('cross_scope_fk',"INSERT INTO resources VALUES('other','private','shared_items','bad',1,'{}')")
 check('exact_type_pin',"SELECT count(*) FROM collections WHERE type_id='flow.core/commitment' AND type_version='2.0.0'",'0')
 check('one_hop_relationship',"SELECT to_id FROM relationships WHERE from_id='r1'",'r2')
 check('local_operation',"SELECT complete('alice','key1','r1',1,'f1')",'success:2')
 check('replay_before_precondition',"SELECT complete('alice','key1','r1',1,'f1')",'replay:2')
 check('changed_replay',"SELECT complete('alice','key1','r1',1,'changed')",'idempotency_conflict')
 check('atomic_receipt_outbox',"SELECT (SELECT version FROM resources WHERE id='r1')||':'||(SELECT count(*) FROM receipts WHERE resource_id='r1')||':'||(SELECT count(*) FROM outbox WHERE resource_id='r1')",'2:1:1')
 for workers in [1,5,20]:
  rid='r'+str(10+workers)
  with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
   outs=list(pool.map(lambda i:sql(f"SELECT complete('alice','race{workers}_{i}','{rid}',1,'race_{i}')"),range(workers)))
  passed=outs.count('success:2')==1 and outs.count('version_conflict')==workers-1
  results.append({'case':f'concurrent_CAS_{workers}','passed':passed,'outcomes':outs});assert passed
 check('RLS_private_denial',"SET ROLE flow_eval_reader; SET flow.actor='bob'; SELECT count(*) FROM resources WHERE id='private_r'",'0')
 check('RLS_shared_access',"SET ROLE flow_eval_reader; SET flow.actor='bob'; SELECT count(*) FROM resources WHERE id='r1'",'1')
 sql("DELETE FROM grants WHERE actor_id='bob'")
 check('revoked_RLS_access',"SET ROLE flow_eval_reader; SET flow.actor='bob'; SELECT count(*) FROM resources",'0')
 sql("DELETE FROM grants WHERE actor_id='alice' AND collection_id='shared_items'")
 check('replay_rechecks_authority',"SELECT complete('alice','key1','r1',1,'f1')",'denied')
 sql("INSERT INTO grants VALUES('shared_items','alice',true)")
 check('temporal_before_correction',"SELECT value FROM assertions WHERE id='a1' AND valid_during @> '2026-01-15'::timestamptz AND recorded_during @> '2026-02-01'::timestamptz",'Old')
 check('temporal_after_correction',"SELECT value FROM assertions WHERE id='a1' AND valid_during @> '2026-01-15'::timestamptz AND recorded_during @> '2026-04-01'::timestamptz",'Corrected')
 sql("BEGIN; UPDATE evidence SET deleted=true WHERE id='e1'; UPDATE derived SET content=NULL WHERE evidence_id='e1'; COMMIT")
 check('derived_invalidation',"SELECT count(*) FROM derived WHERE content IS NOT NULL",'0')
 for repeat in range(1,4):
  bench('exact_read_100k',"SELECT version FROM resources WHERE id='r99999' AND collection_id='shared_items'",repeat)
  bench('authorized_list_100k',"SELECT r.id FROM resources r JOIN grants g ON g.collection_id=r.collection_id WHERE g.actor_id='alice' AND r.collection_id='shared_items' AND r.state->>'status'='open' ORDER BY r.id LIMIT 100",repeat)
  bench('relationship_expansion',"SELECT r.id FROM relationships e JOIN resources r ON r.id=e.to_id WHERE e.from_id='r1'",repeat)
  bench('temporal_query',"SELECT value FROM assertions WHERE id='a1' AND valid_during @> '2026-01-15'::timestamptz AND recorded_during @> '2026-04-01'::timestamptz",repeat)
 dump=TMP/'backup.sql';run('pg_dump','-f',dump)
 run('createdb','restored');run('psql','-d','restored','-X','-v','ON_ERROR_STOP=1','-f',dump)
 restored=run('psql','-d','restored','-X','-A','-t','-c',"SELECT version FROM resources WHERE id='r1'").stdout.strip()
 results.append({'case':'backup_restore','passed':restored=='2'});assert restored=='2'
 run('pg_ctl','-D',DATA,'-m','immediate','-w','stop')
 run('pg_ctl','-D',DATA,'-l',TMP/'postgres.log','-o',f"-k {SOCKET} -p {PORT} -h ''",'-w','start')
 check('crash_reopen_receipt',"SELECT complete('alice','key1','r1',1,'f1')",'replay:2')
 config=sql("SELECT json_build_object('version',version(),'fsync',current_setting('fsync'),'synchronous_commit',current_setting('synchronous_commit'),'full_page_writes',current_setting('full_page_writes'),'shared_buffers',current_setting('shared_buffers'))")
 report={'recorded_at':datetime.now(timezone.utc).isoformat(),'candidate':'native PostgreSQL','configuration':json.loads(config),'platform':platform.platform(),'machine':platform.machine(),'fixture_sha256':hashlib.sha256(fixture.encode()).hexdigest(),'fixture_resources':100002,'connection':'private unix socket; host TCP disabled; temporary trust-local cluster directory only','elapsed_seconds':round(time.monotonic()-started,2),'cases':results,'timings':timings,'limitations':['One native PostgreSQL 14.17 candidate available; not a multi-vendor superiority benchmark.','100k tier timed for reads/traversal/history, not every planned size and mixed concurrency throughput.','Concurrency correctness tested at 1/5/20 clients; sustained mixed worker latency remains runtime evaluation work.','Host/session/package/calendar/legacy-import W cases remain separate runtime acceptance work.','No semantic embeddings or real Google/model calls.','PostgreSQL 14.17 availability is not a supported production version recommendation.','RLS tested under restricted role; cluster-owner test statements remain privileged.','Derived invalidation is explicit SQL, not an automatic dependency engine.','Backup restored to another database in the same cluster, not an independently provisioned deployment.']}
 target=ROOT/'docs/strategy/evidence/resource-storage-postgresql.json';target.write_text(json.dumps(report,indent=2)+'\n')
 print(json.dumps({'evidence':str(target.relative_to(ROOT)),'passed':len(results),'timing_sets':len(timings)}))
finally:
 try:run('pg_ctl','-D',DATA,'-m','fast','-w','stop')
 except Exception:pass
 shutil.rmtree(TMP)
