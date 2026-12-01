#!/usr/bin/env node
/**
 * V41-19 Synthetic Persona Provisioner
 *
 * Idempotently creates/resets 4 isolated synthetic Supabase Auth test accounts
 * (*@test.spacemango.local) and obtains short-lived session JWTs for multi-persona
 * simulation. Never hardcodes secrets and never writes credentials into the repo.
 *
 * Usage:
 *   node scripts/provision-persona-accounts.mjs --out=/tmp/spacemango-personas.json
 *   node scripts/provision-persona-accounts.mjs --cleanup
 *   node scripts/provision-persona-accounts.mjs --dry-run
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const DEFAULT_OUT_PATH = '/tmp/spacemango-personas.json';

export const PERSONA_DEFINITIONS = [
  {
    key: 'maya',
    email: 'maya.planner@test.spacemango.local',
    fullName: 'Maya Planner',
    roleLabel: 'Solo Consumer',
  },
  {
    key: 'arjun',
    email: 'arjun.friend@test.spacemango.local',
    fullName: 'Arjun Friend',
    roleLabel: 'Friend/Family Co-Editor',
  },
  {
    key: 'priya',
    email: 'priya.owner@test.spacemango.local',
    fullName: 'Priya Owner',
    roleLabel: 'SMB Owner',
  },
  {
    key: 'ravi',
    email: 'ravi.staff@test.spacemango.local',
    fullName: 'Ravi Staff',
    roleLabel: 'Employee Member + RBAC Probe',
  },
];

function printHelp() {
  console.log(`V41-19 Synthetic Persona Provisioner

Options:
  --out=<path>   Output JSON path for session JWTs (default: ${DEFAULT_OUT_PATH})
                 Must be outside the repository directory.
  --cleanup      Delete the 4 synthetic accounts and their test spaces
  --dry-run      Validate arguments and print planned actions without network calls
  --help, -h     Show this help message

Required Environment Variables (except --dry-run / --help):
  SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL / VITE_SUPABASE_URL / FLUID_SUPABASE_URL)
  SUPABASE_SERVICE_ROLE_KEY
  SUPABASE_ANON_KEY (or VITE_SUPABASE_ANON_KEY / NEXT_PUBLIC_SUPABASE_ANON_KEY / FLUID_SUPABASE_PUBLISHABLE_KEY) [required for sign-in, not --cleanup]
`);
}

function parseArgs(argv) {
  const opts = {
    out: DEFAULT_OUT_PATH,
    cleanup: false,
    dryRun: false,
    help: false,
  };
  for (const arg of argv) {
    if (arg === '--cleanup') opts.cleanup = true;
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg.startsWith('--out=')) opts.out = arg.slice('--out='.length);
    else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function assertSafeOutPath(outPath) {
  const resolvedOut = path.resolve(outPath);
  const repoRoot = path.resolve(process.cwd());
  if (resolvedOut === repoRoot || resolvedOut.startsWith(`${repoRoot}${path.sep}`)) {
    throw new Error(
      `Refusing to write persona credentials inside repository (${resolvedOut}). Use a path outside the repo such as /tmp/spacemango-personas.json.`
    );
  }
  return resolvedOut;
}

function resolveEnv(env = process.env) {
  const supabaseUrl = String(
    env.SUPABASE_URL ||
      env.NEXT_PUBLIC_SUPABASE_URL ||
      env.VITE_SUPABASE_URL ||
      env.FLUID_SUPABASE_URL ||
      ''
  )
    .trim()
    .replace(/\/$/, '');
  const serviceRoleKey = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const anonKey = String(
    env.SUPABASE_ANON_KEY ||
      env.VITE_SUPABASE_ANON_KEY ||
      env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      env.FLUID_SUPABASE_PUBLISHABLE_KEY ||
      ''
  ).trim();
  return { supabaseUrl, serviceRoleKey, anonKey };
}

function generateEphemeralPassword() {
  return `Sm!${crypto.randomBytes(20).toString('base64url')}9aZ`;
}

async function supabaseRequest(url, { method = 'GET', headers = {}, body } = {}) {
  const res = await fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { ok: res.ok, status: res.status, json, text };
}

async function listAllAdminUsers(supabaseUrl, serviceRoleKey) {
  const users = [];
  for (let page = 1; page <= 20; page += 1) {
    const res = await supabaseRequest(
      `${supabaseUrl}/auth/v1/admin/users?page=${page}&per_page=100`,
      {
        method: 'GET',
        headers: {
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
        },
      }
    );
    if (!res.ok) {
      throw new Error(`Failed to list Supabase admin users (${res.status}): ${res.text}`);
    }
    const batch = Array.isArray(res.json?.users) ? res.json.users : [];
    users.push(...batch);
    if (batch.length < 100) break;
  }
  return users;
}

async function upsertAndSignInPersona({ supabaseUrl, serviceRoleKey, anonKey }, persona, existingUsers) {
  const password = generateEphemeralPassword();
  const existing = existingUsers.find(
    (u) => String(u.email || '').toLowerCase() === persona.email.toLowerCase()
  );

  let userId = existing?.id || null;
  const userMetadata = {
    full_name: persona.fullName,
    persona_key: persona.key,
    persona_role: persona.roleLabel,
    synthetic: true,
  };

  if (existing) {
    const updateRes = await supabaseRequest(`${supabaseUrl}/auth/v1/admin/users/${existing.id}`, {
      method: 'PUT',
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
      },
      body: {
        password,
        email_confirm: true,
        user_metadata: userMetadata,
      },
    });
    if (!updateRes.ok) {
      throw new Error(`Failed to reset persona ${persona.email} (${updateRes.status}): ${updateRes.text}`);
    }
    userId = updateRes.json?.id || updateRes.json?.user?.id || existing.id;
  } else {
    const createRes = await supabaseRequest(`${supabaseUrl}/auth/v1/admin/users`, {
      method: 'POST',
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
      },
      body: {
        email: persona.email,
        password,
        email_confirm: true,
        user_metadata: userMetadata,
      },
    });
    if (!createRes.ok) {
      throw new Error(`Failed to create persona ${persona.email} (${createRes.status}): ${createRes.text}`);
    }
    userId = createRes.json?.id || createRes.json?.user?.id;
  }

  const signInRes = await supabaseRequest(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: {
      apikey: anonKey,
    },
    body: {
      email: persona.email,
      password,
    },
  });
  if (!signInRes.ok || !signInRes.json?.access_token) {
    throw new Error(`Failed to sign in persona ${persona.email} (${signInRes.status}): ${signInRes.text}`);
  }

  return {
    key: persona.key,
    userId: signInRes.json?.user?.id || userId,
    email: persona.email,
    fullName: persona.fullName,
    roleLabel: persona.roleLabel,
    accessToken: signInRes.json.access_token,
    refreshToken: signInRes.json.refresh_token || null,
    expiresAt: signInRes.json.expires_at || null,
    action: existing ? 'reset' : 'created',
  };
}

async function cleanupSyntheticPersonas({ supabaseUrl, serviceRoleKey }) {
  const existingUsers = await listAllAdminUsers(supabaseUrl, serviceRoleKey);
  const targetEmails = new Set(PERSONA_DEFINITIONS.map((p) => p.email.toLowerCase()));
  const matchedUsers = existingUsers.filter((u) => targetEmails.has(String(u.email || '').toLowerCase()));

  const deletedSpaces = [];
  if (matchedUsers.length > 0) {
    const ownerIds = matchedUsers.map((u) => u.id).filter(Boolean);
    const idList = `(${ownerIds.join(',')})`;
    const adminHeaders = {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
    };

    const spacesRes = await supabaseRequest(
      `${supabaseUrl}/rest/v1/spaces?created_by=in.${idList}`,
      {
        method: 'DELETE',
        headers: { ...adminHeaders, Prefer: 'return=representation' },
      }
    );
    if (!spacesRes.ok) {
      throw new Error(`Failed to delete synthetic spaces (${spacesRes.status}): ${spacesRes.text}`);
    }
    if (Array.isArray(spacesRes.json)) {
      for (const sp of spacesRes.json) {
        deletedSpaces.push(sp.id || sp.space_id || 'unknown');
      }
    }

    const tenantsRes = await supabaseRequest(
      `${supabaseUrl}/rest/v1/tenants?owner_user_id=in.${idList}`,
      {
        method: 'DELETE',
        headers: adminHeaders,
      }
    );
    if (!tenantsRes.ok) {
      throw new Error(`Failed to delete synthetic tenants (${tenantsRes.status}): ${tenantsRes.text}`);
    }

    for (const table of ['home_pins', 'user_daily_ai_spend', 'product_events']) {
      const tableRes = await supabaseRequest(
        `${supabaseUrl}/rest/v1/${table}?user_id=in.${idList}`,
        {
          method: 'DELETE',
          headers: adminHeaders,
        }
      );
      if (!tableRes.ok) {
        throw new Error(`Failed to delete synthetic ${table} (${tableRes.status}): ${tableRes.text}`);
      }
    }
  }

  const deletedUsers = [];
  for (const user of matchedUsers) {
    const delRes = await supabaseRequest(`${supabaseUrl}/auth/v1/admin/users/${user.id}`, {
      method: 'DELETE',
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
      },
    });
    if (!delRes.ok) {
      throw new Error(`Failed to delete synthetic user ${user.email} (${delRes.status}): ${delRes.text}`);
    }
    deletedUsers.push({ id: user.id, email: user.email });
  }

  return { deletedUsers, deletedSpaces };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const safeOut = assertSafeOutPath(opts.out);

  if (opts.dryRun) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          mode: opts.cleanup ? 'cleanup' : 'provision',
          outPath: safeOut,
          personas: PERSONA_DEFINITIONS.map((p) => ({
            key: p.key,
            email: p.email,
            fullName: p.fullName,
            roleLabel: p.roleLabel,
          })),
        },
        null,
        2
      )
    );
    return;
  }

  const { supabaseUrl, serviceRoleKey, anonKey } = resolveEnv(process.env);
  if (!supabaseUrl) {
    throw new Error('Missing SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL / VITE_SUPABASE_URL / FLUID_SUPABASE_URL).');
  }
  if (!serviceRoleKey) {
    throw new Error('Missing SUPABASE_SERVICE_ROLE_KEY.');
  }

  if (opts.cleanup) {
    const result = await cleanupSyntheticPersonas({ supabaseUrl, serviceRoleKey });
    try {
      await fs.unlink(safeOut);
    } catch {
      // Ignore missing output file during cleanup
    }
    console.log(JSON.stringify({ ok: true, mode: 'cleanup', ...result }, null, 2));
    return;
  }

  if (!anonKey) {
    throw new Error(
      'Missing SUPABASE_ANON_KEY (or VITE_SUPABASE_ANON_KEY / NEXT_PUBLIC_SUPABASE_ANON_KEY / FLUID_SUPABASE_PUBLISHABLE_KEY).'
    );
  }

  const existingUsers = await listAllAdminUsers(supabaseUrl, serviceRoleKey);
  const personas = {};
  for (const def of PERSONA_DEFINITIONS) {
    personas[def.key] = await upsertAndSignInPersona(
      { supabaseUrl, serviceRoleKey, anonKey },
      def,
      existingUsers
    );
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    supabaseUrl,
    personas,
  };
  await fs.mkdir(path.dirname(safeOut), { recursive: true });
  await fs.writeFile(safeOut, JSON.stringify(payload, null, 2), { mode: 0o600 });

  console.log(
    JSON.stringify(
      {
        ok: true,
        mode: 'provision',
        outPath: safeOut,
        personas: Object.values(personas).map((p) => ({
          key: p.key,
          userId: p.userId,
          email: p.email,
          action: p.action,
        })),
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(`[provision-persona-accounts] ERROR: ${err.message}`);
  process.exitCode = 1;
});
