import test from 'node:test';
import assert from 'node:assert/strict';
import { createPostgresCollaborationStore } from '../resources/postgres-collaboration-store.js';
import { workspaceOwnerId } from '../resources/workspace-owner.js';

function cloneState(state) {
  return Object.fromEntries(Object.entries(state).map(([key, value]) => [key, structuredClone(value)]));
}

class FakePool {
  state = { apps: [], members: [], scopes: [], invites: [], messages: [] };
  sequence = 0;
  deletedApps = new Set();
  async connect() {
    let working;
    return {
      query: async (sql, values = []) => {
        if (/^BEGIN/i.test(sql)) { working = cloneState(this.state); return { rows: [], rowCount: null }; }
        if (/^COMMIT/i.test(sql)) { this.state = working; working = null; return { rows: [], rowCount: null }; }
        if (/^ROLLBACK/i.test(sql)) { working = null; return { rows: [], rowCount: null }; }
        return this.run(sql, values, working || this.state);
      },
      release() {},
    };
  }
  async query(sql, values = []) { return this.run(sql, values, this.state); }
  run(sql, p, s) {
    const q = sql.replace(/\s+/g, ' ').trim().toLowerCase();
    const result = (rows = [], rowCount = rows.length) => ({ rows: structuredClone(rows), rowCount });
    const app = (owner, applet) => s.apps.find(row => row.owner_id === owner && row.applet_id === applet);
    const member = (owner, applet, id) => s.members.find(row => row.owner_id === owner && row.applet_id === applet && row.member_id === id);
    if (q.startsWith('insert into public.workspace_shared_applets')) {
      if (!app(p[0],p[1])) s.apps.push({ owner_id:p[0],applet_id:p[1],created_at:p[2] });
      return result([],1);
    }
    if (q.startsWith('insert into public.workspace_applet_members') && q.includes("'owner'")) {
      if (!member(p[0],p[1],p[0])) s.members.push({ owner_id:p[0],applet_id:p[1],member_id:p[0],member_name:p[2],member_email:p[3],role:'owner',joined_at:p[4] });
      return result([],1);
    }
    if (q.startsWith('select s.applet_id,s.owner_id,m.role')) {
      const m = s.members.find(row => row.applet_id===p[0] && row.member_id===p[1]);
      const a = m && app(m.owner_id,p[0]);
      return result(m ? [{ applet_id:p[0],owner_id:a.owner_id,role:m.role }] : []);
    }
    if (q.startsWith('insert into public.workspace_applet_invites')) {
      const isOwner = member(p[2],p[3],p[2])?.role === 'owner';
      if (isOwner) s.invites.push({ invite_id:p[0],token_hash:p[1],owner_id:p[2],applet_id:p[3],email:p[4],role:p[5],expires_at:p[6],accepted_by:null,created_at:p[7] });
      return result([], isOwner ? 1 : 0);
    }
    if (q.startsWith('select * from public.workspace_applet_invites where token_hash')) return result(s.invites.filter(row => row.token_hash===p[0]).slice(0,1));
    if (q.startsWith('select * from public.workspace_applet_invites where invite_id')) return result(s.invites.filter(row => row.invite_id===p[0]).slice(0,1));
    if (q.startsWith('select 1 from "ws_') && q.includes('".applets where id=$1')) return result(!this.deletedApps.has(p[0])&&s.apps.some(row=>row.applet_id===p[0])?[{ '?column?':1 }]:[]);
    if (q.startsWith('update public.workspace_applet_invites set accepted_by')) {
      const row=s.invites.find(row=>row.invite_id===p[1]&&row.accepted_by==null); if(row)row.accepted_by=p[0]; return result([],row?1:0);
    }
    if (q.startsWith('insert into public.workspace_applet_members') && !q.includes("'owner'")) {
      if (!member(p[0],p[1],p[2])) s.members.push({ owner_id:p[0],applet_id:p[1],member_id:p[2],member_name:p[3],member_email:p[4],role:p[5],joined_at:p[6] });
      return result([],1);
    }
    if (q.startsWith('select member_id,member_name as name')) return result(s.members.filter(r=>r.applet_id===p[0]&&r.owner_id===p[1]).map(r=>({member_id:r.member_id,name:r.member_name,email:r.member_email,role:r.role,joinedAt:r.joined_at})));
    if (q.startsWith('select invite_id as id,email,role')) return result(s.invites.filter(r=>r.applet_id===p[0]&&r.owner_id===p[1]&&!r.accepted_by&&Date.parse(r.expires_at)>Date.now()).map(r=>({id:r.invite_id,email:r.email,role:r.role,expiresAt:r.expires_at})));
    if (q.startsWith('insert into public.workspace_shared_applet_messages')) {
      const exists=s.messages.some(r=>r.owner_id===p[0]&&r.applet_id===p[1]&&r.message_id===p[2]);
      if(!exists)s.messages.push({owner_id:p[0],applet_id:p[1],message_id:p[2],author_id:p[3],author_name:p[4],content:p[5],created_at:p[6],sequence:++this.sequence});
      return result([],exists?0:1);
    }
    if (q.startsWith('select message_id,content,author_id,author_name,created_at from public.workspace_shared_applet_messages where')) return result(s.messages.filter(r=>r.owner_id===p[0]&&r.applet_id===p[1]&&r.message_id===p[2]).slice(0,1));
    if (q.startsWith('select message_id,content,author_id,author_name,created_at from (')) return result(s.messages.filter(r=>r.owner_id===p[1]&&r.applet_id===p[0]).sort((a,b)=>a.sequence-b.sequence).slice(-500));
    if (q.startsWith('select s.applet_id,s.owner_id,s.created_at')) {
      const a=app(p[1],p[0]),m=a&&member(p[1],p[0],p[1]);return result(a&&m?.role==='owner'?[{...a}]:[]);
    }
    if (q.startsWith('select 1 from public.workspace_applet_members')) return result(member(p[1],p[0],p[1])?.role==='owner'?[{ '?column?':1 }]:[]);
    if (q.startsWith('select member_id from public.workspace_applet_members')) return result(s.members.filter(row => row.applet_id===p[0]&&row.owner_id===p[1]&&row.role!=='owner').map(row=>({member_id:row.member_id})));
    if (q.startsWith('delete from public.workspace_shared_applets')) {
      const before=s.apps.length;
      s.apps=s.apps.filter(row=>row.applet_id!==p[0]||row.owner_id!==p[1]);
      if(s.apps.length===before)return result([],0);
      s.members=s.members.filter(row=>row.applet_id!==p[0]||row.owner_id!==p[1]);
      s.scopes=s.scopes.filter(row=>row.applet_id!==p[0]||row.owner_id!==p[1]);
      s.invites=s.invites.filter(row=>row.applet_id!==p[0]||row.owner_id!==p[1]);
      s.messages=s.messages.filter(row=>row.applet_id!==p[0]||row.owner_id!==p[1]);
      return result([],1);
    }
    throw new Error(`Unhandled fake SQL: ${sql}`);
  }
}

test('Postgres collaboration store keeps owner and invite permissions and verified-email acceptance', async () => {
  const pool = new FakePool(), store = createPostgresCollaborationStore(pool);
  const owner = { issuer:'https://identity.test/auth/v1', subject:'owner-1', email:'owner@example.test', email_verified:true, name:'Owner' };
  const invitee = { ...owner, subject:'member-2', email:'member@example.test', name:'Member' };
  await store.ensureOwner('app_test_1', owner);
  assert.equal((await store.member('app_test_1', owner)).role, 'owner');
  const invite = await store.invite('app_test_1', owner, invitee.email, 'contribute');
  assert.equal((await store.info('app_test_1', owner)).invites.length, 1);
  await assert.rejects(store.accept(invite.token, { ...invitee, email_verified:false }), /verified email/);
  await assert.rejects(store.accept(invite.token, { ...invitee, email:'wrong@example.test' }), /verified email/);
  assert.equal((await store.accept(invite.token, invitee)).role, 'contribute');
  assert.equal((await store.member('app_test_1', invitee)).role, 'contribute');
  assert.equal((await store.info('app_test_1', invitee)).members.length, 2);
  await assert.rejects(store.invite('app_test_1', invitee, 'third@example.test', 'view'), /Only the app owner/);
  assert.equal(await store.owner('app_test_1', owner).then(Boolean), true);
});

test('Postgres collaboration chat writes are attributed, idempotent, conflict-safe, and ordered', async () => {
  const pool = new FakePool(), store = createPostgresCollaborationStore(pool);
  const owner = { issuer:'https://identity.test/auth/v1', subject:'owner-1', email:'owner@example.test', email_verified:true, name:'Owner' };
  const invitee = { ...owner, subject:'member-2', email:'member@example.test', name:'Member' };
  await store.ensureOwner('app_test_2', owner);
  const invite = await store.invite('app_test_2', owner, invitee.email, 'view');
  await store.accept(invite.token, invitee);
  const message = { message_id:'msg_collab0001', content:'Please add a neighborhood field.' };
  const first = await store.appendMessage('app_test_2', invitee, message);
  const replay = await store.appendMessage('app_test_2', invitee, message);
  assert.deepEqual(replay, first);
  assert.equal(first.author_id, workspaceOwnerId(invitee));
  await assert.rejects(store.appendMessage('app_test_2', invitee, { ...message, content:'Changed' }), /different content/);
  await store.appendMessage('app_test_2', owner, { message_id:'msg_collab0002', content:'Sounds good.' });
  assert.deepEqual((await store.messages('app_test_2', owner)).map(row=>row.message_id), ['msg_collab0001','msg_collab0002']);
  assert.equal(await store.messages('app_test_2', { ...invitee, subject:'stranger' }), null);
});

test('Postgres collaboration store validates message bounds and reports absent app memberships', async () => {
  const store = createPostgresCollaborationStore(new FakePool());
  const user = { issuer:'https://identity.test/auth/v1', subject:'member-1', email:'member@example.test', email_verified:true };
  await assert.rejects(store.appendMessage('missing', user, { message_id:'msg_collab0003', content:'hi' }), /not shared/);
  await store.ensureOwner('app_test_3', user);
  await assert.rejects(store.appendMessage('app_test_3', user, { message_id:'msg_collab0004', content:' '.repeat(2) }), /1 to 4,000/);
  await assert.rejects(store.appendMessage('app_test_3', user, { message_id:'msg_collab0005', content:'x'.repeat(4001) }), /1 to 4,000/);
});

test('deleting an app clears its memberships, pending invites, and shared chat', async () => {
  const store = createPostgresCollaborationStore(new FakePool());
  const owner = { issuer:'https://identity.test/auth/v1', subject:'owner-delete', email:'owner@example.test', email_verified:true };
  const invitee = { ...owner, subject:'member-delete', email:'member@example.test' };
  await store.ensureOwner('app_delete_1', owner);
  const invite = await store.invite('app_delete_1', owner, invitee.email, 'contribute');
  await store.appendMessage('app_delete_1', owner, { message_id:'msg_delete0001', content:'Delete this app.' });
  await store.accept(invite.token, invitee);
  assert.equal(await store.deleteApp('app_delete_1', owner).then(rows=>rows.length), 1);
  assert.equal(await store.owner('app_delete_1', owner), null);
  assert.equal(await store.member('app_delete_1', invitee), null);
  assert.equal(await store.messages('app_delete_1', invitee), null);
  await assert.rejects(store.accept(invite.token, invitee), /invalid or expired/);
});

test('invite acceptance fails closed when the owner app has already been deleted', async () => {
  const pool = new FakePool(), store = createPostgresCollaborationStore(pool);
  const owner = { issuer:'https://identity.test/auth/v1', subject:'owner-stale', email:'owner@example.test', email_verified:true };
  const invitee = { ...owner, subject:'member-stale', email:'member@example.test' };
  await store.ensureOwner('app_stale_1', owner);
  const invite = await store.invite('app_stale_1', owner, invitee.email, 'view');
  pool.deletedApps.add('app_stale_1');
  await assert.rejects(store.accept(invite.token, invitee), /no longer available/);
});
