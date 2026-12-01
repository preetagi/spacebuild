import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';

const STATE_TTL_MS = 10 * 60_000;

function hashState(state) {
  return createHash('sha256').update(state).digest('hex');
}

function providerKey(providerId = 'google') {
  if (typeof providerId !== 'string' || !/^[a-z0-9-]{1,64}$/.test(providerId)) throw new TypeError('Invalid connector provider ID.');
  return providerId;
}

function seal(key, value, purpose) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(purpose));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map(part => part.toString('base64url')).join('.');
}

function unseal(key, value, purpose) {
  const [ivText, tagText, ciphertextText, extra] = String(value || '').split('.');
  if (!ivText || !tagText || !ciphertextText || extra !== undefined) throw new Error('Stored Google OAuth data is malformed.');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivText, 'base64url'));
  decipher.setAAD(Buffer.from(purpose));
  decipher.setAuthTag(Buffer.from(tagText, 'base64url'));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(ciphertextText, 'base64url')), decipher.final()]).toString('utf8'));
}

/**
 * Durable, actor-scoped Google OAuth state and tokens for hosted instances.
 * The OAuth client secret is server-only and is used as HKDF input so no new
 * encryption setting is required. Rotating the Google client secret requires
 * reconnecting Google, as expected for connector credentials.
 */
export function createGoogleOAuthStore(pool, { clientSecret, clock = () => Date.now() } = {}) {
  if (!pool || typeof pool.query !== 'function') throw new TypeError('A Postgres pool is required.');
  if (typeof clientSecret !== 'string' || clientSecret.length < 16) throw new TypeError('Google OAuth client secret is required for encrypted connector storage.');
  const key = Buffer.from(hkdfSync('sha256', Buffer.from(clientSecret), Buffer.from('space-mango-google-oauth-v1'), Buffer.from('connector-state-and-token-encryption'), 32));

  return Object.freeze({
    async savePending({ state, actorId, principal, verifier, expiresAt, providerId = 'google' }) {
      if (typeof state !== 'string' || state.length < 32 || !/^[a-f0-9]{64}$/.test(actorId) || !principal?.issuer || !principal?.subject || typeof verifier !== 'string') {
        throw new TypeError('Google OAuth pending state is incomplete.');
      }
      providerId = providerKey(providerId);
      const stateHash = hashState(state);
      const expiry = Math.min(Number(expiresAt) || clock() + STATE_TTL_MS, clock() + STATE_TTL_MS);
      const payload = seal(key, { principal, verifier, expiresAt: expiry }, `state:${providerId}:${stateHash}:${actorId}`);
      await pool.query(`INSERT INTO workspace_private.connector_oauth_states(provider_id, state_hash, actor_id, payload_enc, expires_at)
        VALUES ($1, $2, $3, $4, $5) ON CONFLICT (state_hash) DO UPDATE
        SET provider_id = EXCLUDED.provider_id, actor_id = EXCLUDED.actor_id, payload_enc = EXCLUDED.payload_enc, expires_at = EXCLUDED.expires_at`,
      [providerId, stateHash, actorId, payload, expiry]);
      await pool.query('DELETE FROM workspace_private.connector_oauth_states WHERE expires_at <= $1', [clock()]);
    },

    async consumePending(state, providerId = 'google') {
      if (typeof state !== 'string' || state.length > 256) return null;
      providerId = providerKey(providerId);
      const stateHash = hashState(state);
      const { rows = [] } = await pool.query(`DELETE FROM workspace_private.connector_oauth_states
        WHERE state_hash = $1 AND provider_id = $2 AND expires_at > $3 RETURNING actor_id, provider_id, payload_enc, expires_at`, [stateHash, providerId, clock()]);
      const row = rows[0];
      if (!row) return null;
      const payload = unseal(key, row.payload_enc, `state:${providerId}:${stateHash}:${row.actor_id}`);
      if (payload.expiresAt !== Number(row.expires_at) || payload.expiresAt <= clock()) return null;
      return { actorId: row.actor_id, providerId: row.provider_id, ...payload };
    },

    async getTokens(actorId, providerId = 'google') {
      if (!/^[a-f0-9]{64}$/.test(actorId)) throw new TypeError('Invalid connector account key.');
      providerId = providerKey(providerId);
      const { rows = [] } = await pool.query('SELECT payload_enc FROM workspace_private.connector_tokens WHERE actor_id = $1 AND provider_id = $2', [actorId, providerId]);
      if (!rows[0]) return null;
      let tokens;
      try { tokens = unseal(key, rows[0].payload_enc, `token:${providerId}:${actorId}`); }
      catch (cause) { throw Object.assign(new Error('Google connector credentials could not be decrypted.'), { code: 'OAUTH_STORAGE_KEY_INVALID', cause }); }
      if (!tokens || typeof tokens.accessToken !== 'string' || tokens.refreshToken !== null && typeof tokens.refreshToken !== 'string' || !Number.isFinite(tokens.expiresAt) || !Array.isArray(tokens.scopes)) {
        throw new Error('Stored Google connector credentials are invalid. Reconnect Google.');
      }
      return tokens;
    },

    async saveTokens(actorId, tokens, providerId = 'google') {
      if (!/^[a-f0-9]{64}$/.test(actorId)) throw new TypeError('Invalid connector account key.');
      providerId = providerKey(providerId);
      if (!tokens?.accessToken) {
        await pool.query('DELETE FROM workspace_private.connector_tokens WHERE actor_id = $1 AND provider_id = $2', [actorId, providerId]);
        return;
      }
      const payload = seal(key, tokens, `token:${providerId}:${actorId}`);
      await pool.query(`INSERT INTO workspace_private.connector_tokens(provider_id, actor_id, payload_enc, updated_at)
        VALUES ($1, $2, $3, $4) ON CONFLICT (provider_id, actor_id) DO UPDATE
        SET payload_enc = EXCLUDED.payload_enc, updated_at = EXCLUDED.updated_at`, [providerId, actorId, payload, clock()]);
    },

    async deleteTokens(actorId, providerId = 'google') {
      if (!/^[a-f0-9]{64}$/.test(actorId)) throw new TypeError('Invalid connector account key.');
      providerId = providerKey(providerId);
      await pool.query('DELETE FROM workspace_private.connector_tokens WHERE actor_id = $1 AND provider_id = $2', [actorId, providerId]);
    },
  });
}

