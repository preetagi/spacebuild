// Stable host defaults for an initial app when the model omits its optional theme.
// Explicitly requested appearance is left to the caller and always takes precedence.
export function selectAppTheme(subject = '') {
  const text = String(subject || '').toLocaleLowerCase();
  if (/\b(dark|night|midnight|black|dark mode)\b/.test(text)) return 'midnight';
  if (/\b(library|libraries|book|books|reading|lending|catalogue|catalog)\b/.test(text)) return 'linen';
  if (/\b(music|creative|art|design|studio|composition|song|audio)\b/.test(text)) return 'studio';
  if (/\b(health|wellness|symptom|medical|habit|log|tracker|utility|check[- ]?in|inventory|task|todo)\b/.test(text)) return 'mono';
  return 'mango';
}
