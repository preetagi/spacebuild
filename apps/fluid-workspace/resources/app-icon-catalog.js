import manifest from '../public/assets/app-icons/manifest.json' with { type: 'json' };

const ICON_IDS = new Set(manifest.icons.map((icon) => icon.id));

export function isAppIconId(value) {
  return typeof value === 'string' && ICON_IDS.has(value);
}

export function selectAppIcon(input = '') {
  const text = String(input).toLocaleLowerCase();
  const rules = [
    ['fitness', /\b(fitness|workout|exercise|gym|running|cycling|swimming|yoga)\b/],
    ['travel', /\b(travel|trip|flight|vacation|booking|hotel|accommodation|hiking|camping)\b/],
    ['finance', /\b(finance|budget|invoice|payment|expense|accounting|money|billing)\b/],
    ['projects', /\b(project|task|kanban|workflow|planning|roadmap)\b/],
    ['crm', /\b(crm|customer|sales|lead|marketing|contacts)\b/],
    ['email', /\b(email|mail|inbox|messaging|communication|newsletter)\b/],
    ['learning', /\b(learn|learning|course|education|study|school|knowledge)\b/],
    ['cooking', /\b(cook|cooking|recipe|meal|food|grocery|nutrition|dining)\b/],
    ['home', /\b(home|house|clean|cleaning|laundry|repair|garden|family)\b/],
    ['analytics', /\b(analytics|dashboard|report|monitor|metric|data|research)\b/],
    ['ai-agent', /\b(ai|agent|assistant|automation|artificial intelligence)\b/],
    ['design', /\b(design|creative|art|photo|photography|gallery)\b/],
    ['meetings', /\b(meeting|calendar|schedule|event|appointment)\b/],
    ['notes', /\b(note|notes|document|writing|journal|knowledge base)\b/],
  ];
  return rules.find(([, pattern]) => pattern.test(text))?.[0] || 'dashboard';
}

export function appIconUrl(iconId) {
  if (!isAppIconId(iconId)) return null;
  return `/assets/app-icons/${iconId}.svg`;
}

export const APP_ICON_CATALOG = manifest.icons;
