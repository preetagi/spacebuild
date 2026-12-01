const byId = (id) => document.getElementById(id);
const dialog = byId('nebula-dialog');
const appSelect = byId('nebula-app-select');
const entitySelect = byId('nebula-entity-select');
const messages = byId('nebula-messages');
const prompt = byId('nebula-prompt');
const sendButton = byId('nebula-send');
let apps = [];
let grants = [];
let history = [];

async function api(path, options = {}) {
  const response = await fetch(path, {
    method: options.method || 'GET',
    headers: options.body === undefined ? {} : { 'content-type': 'application/json' },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    cache: 'no-store',
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status}).`);
  return body;
}

function addMessage(role, content, className = '') {
  const bubble = document.createElement('div');
  bubble.className = `nebula-message ${role}${className ? ` ${className}` : ''}`;
  bubble.textContent = content;
  messages.append(bubble);
  messages.scrollTop = messages.scrollHeight;
  return bubble;
}

function selectedApp() { return apps.find((app) => app.id === appSelect.value); }
function updateEntities() {
  const app = selectedApp();
  entitySelect.replaceChildren(new Option('Choose a collection', ''));
  for (const entity of app?.entities || []) entitySelect.add(new Option(entity, entity));
  const active = grants.filter((grant) => grant.appId === app?.id && Date.parse(grant.expiresAt) > Date.now());
  byId('nebula-access-note').textContent = active.length
    ? `Approved for ${active.map((grant) => grant.entity).join(', ')} until expiry. Reads are limited to the selected collection.`
    : 'Data stays private to your account. App reads require your approval.';
  byId('nebula-grant').disabled = !app || !entitySelect.value;
}

async function refreshAccess() {
  const [appResponse, consentResponse] = await Promise.all([api('/api/nebula/apps'), api('/api/nebula/consents')]);
  apps = appResponse.apps || [];
  grants = consentResponse.grants || [];
  const previous = appSelect.value;
  appSelect.replaceChildren(new Option('Choose an app', ''));
  for (const app of apps) appSelect.add(new Option(`${app.name}${app.role === 'view' ? ' · view only' : ''}`, app.id));
  if (apps.some((app) => app.id === previous)) appSelect.value = previous;
  updateEntities();
  renderGrantRevokers();
}

function renderGrantRevokers() {
  document.querySelectorAll('.nebula-grant-revoke').forEach((item) => item.remove());
  for (const grant of grants) {
    const app = apps.find((candidate) => candidate.id === grant.appId);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'nebula-grant-revoke';
    button.textContent = `Revoke ${app?.name || 'app'} · ${grant.entity}`;
    button.addEventListener('click', async () => {
      try {
        await api(`/api/nebula/consents/${encodeURIComponent(grant.id)}`, { method: 'DELETE' });
        await refreshAccess();
      } catch (error) { addMessage('assistant', error.message, 'error'); }
    });
    byId('nebula-access-note').after(button);
  }
}

async function openNebula() {
  dialog.showModal();
  try { await refreshAccess(); }
  catch (error) { addMessage('assistant', error.message, 'error'); }
  prompt.focus();
}

function showBridgeProposal(proposal) {
  if (!proposal?.id) return;
  const card = document.createElement('section');
  card.className = 'nebula-bridge-card';
  const title = document.createElement('strong');
  title.textContent = `Transfer ${proposal.sourceAppName} · ${proposal.sourceEntity} → ${proposal.targetAppName} · ${proposal.targetEntity}`;
  const mapping = document.createElement('p');
  mapping.textContent = (proposal.fieldMap || []).map((field) => `${field.sourceField} → ${field.targetField}`).join(' · ');
  const note = document.createElement('small');
  note.textContent = 'This will copy up to 100 active records. Source records will stay unchanged.';
  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.textContent = 'Confirm and copy data';
  confirm.addEventListener('click', async () => {
    confirm.disabled = true;
    try {
      const result = await api(`/api/nebula/bridges/${encodeURIComponent(proposal.id)}/confirm`, { method: 'POST', body: { confirm: true } });
      addMessage('assistant', `Transfer complete. Copied ${result.transfer.transferred} record${result.transfer.transferred === 1 ? '' : 's'}; source data was preserved.`);
      card.remove();
    } catch (error) {
      note.textContent = error.message;
      confirm.disabled = false;
    }
  });
  card.append(title, mapping, note, confirm);
  messages.append(card);
  messages.scrollTop = messages.scrollHeight;
}

async function sendMessage(text) {
  const message = text.trim();
  if (!message) return;
  const priorHistory = history.slice(-10);
  addMessage('user', message);
  history.push({ role: 'user', content: message });
  const pending = addMessage('assistant', 'Thinking…', 'pending');
  sendButton.disabled = true;
  try {
    const result = await api('/api/nebula/chat', { method: 'POST', body: { message, history: priorHistory } });
    pending.textContent = result.reply;
    pending.classList.remove('pending');
    history.push({ role: 'assistant', content: result.reply });
    for (const tool of result.toolResults || []) {
      if (tool.name === 'propose_data_bridge' && tool.result?.proposal) showBridgeProposal(tool.result.proposal);
      if (tool.name === 'read_app_data' && tool.result?.error) addMessage('assistant', 'I need your approval for that app collection. Choose the app and collection above, then allow a temporary read.', 'notice');
      if (tool.name === 'delegate_thinking_agent' && tool.result?.delegated === false) addMessage('assistant', tool.result.reason || 'Deeper analysis is not available right now.', 'notice');
    }
  } catch (error) {
    pending.textContent = error.message;
    pending.classList.add('error');
    pending.classList.remove('pending');
  } finally {
    sendButton.disabled = false;
    prompt.focus();
  }
}

byId('nebula-open').addEventListener('click', openNebula);
byId('nebula-close').addEventListener('click', () => dialog.close());
appSelect.addEventListener('change', updateEntities);
entitySelect.addEventListener('change', updateEntities);
byId('nebula-grant').addEventListener('click', async () => {
  const app = selectedApp();
  if (!app || !entitySelect.value) return;
  const button = byId('nebula-grant');
  button.disabled = true;
  try {
    await api('/api/nebula/consents', { method: 'POST', body: { appId: app.id, entity: entitySelect.value, allow: true } });
    await refreshAccess();
    addMessage('assistant', `Nebula may read ${app.name} · ${entitySelect.value} for 15 minutes. You can revoke access here.` , 'notice');
  } catch (error) { addMessage('assistant', error.message, 'error'); }
  finally { button.disabled = false; updateEntities(); }
});
byId('nebula-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const value = prompt.value;
  prompt.value = '';
  void sendMessage(value);
});
document.querySelectorAll('[data-nebula-prompt]').forEach((button) => button.addEventListener('click', () => sendMessage(button.dataset.nebulaPrompt)));
