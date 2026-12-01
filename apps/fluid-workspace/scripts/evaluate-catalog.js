import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';

const MAX_CORPUS_BYTES = 5 * 1024 * 1024;
const MAX_CASES = 1_000;
const MAX_QUERY_CHARS = 4_000;
const REQUEST_TIMEOUT_MS = 10_000;

function parseArguments(args) {
  const options = { url: 'http://127.0.0.1:8766' };
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--input' || arg === '--url') {
      const value = args[++index];
      if (!value || value.startsWith('--')) throw new Error(`${arg} requires a value.`);
      options[arg.slice(2)] = value;
    } else if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

function readCorpus(text) {
  const cases = [];
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    let value;
    try { value = JSON.parse(line); }
    catch { throw new Error(`Invalid JSON on corpus line ${index + 1}.`); }
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Corpus line ${index + 1} must be a JSON object.`);
    if (typeof value.query !== 'string' || !value.query.trim() || value.query.length > MAX_QUERY_CHARS) {
      throw new Error(`Corpus line ${index + 1} must have a non-empty query of at most ${MAX_QUERY_CHARS} characters.`);
    }
    if (!(value.expectedFlowId === null || (typeof value.expectedFlowId === 'string' && value.expectedFlowId.length > 0))) {
      throw new Error(`Corpus line ${index + 1} must set expectedFlowId to a flow ID or null when the catalog should abstain.`);
    }
    cases.push({ line: index + 1, query: value.query.trim(), expectedFlowId: value.expectedFlowId });
    if (cases.length > MAX_CASES) throw new Error(`Corpus exceeds the ${MAX_CASES}-case limit.`);
  }
  if (!cases.length) throw new Error('The corpus has no non-empty JSONL cases.');
  return cases;
}

function assertLocalWorkspaceUrl(value) {
  let url;
  try { url = new URL(value); }
  catch { throw new Error('--url must be a valid local workspace URL.'); }
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.username || url.password) {
    throw new Error('Catalog evaluation is restricted to an unauthenticated HTTP loopback workspace.');
  }
  return url;
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    console.log('Usage: npm run evaluate:catalog -- --input ./catalog-eval.jsonl [--url http://127.0.0.1:8766]');
    console.log('Each JSONL row must contain { "query": "...", "expectedFlowId": "..." | null }.');
    return;
  }
  if (!options.input) throw new Error('Provide --input with a JSONL corpus file.');
  const workspaceUrl = assertLocalWorkspaceUrl(options.url);
  const corpusPath = resolve(options.input);
  const corpusFile = await stat(corpusPath);
  if (corpusFile.size > MAX_CORPUS_BYTES) throw new Error(`Corpus exceeds the ${MAX_CORPUS_BYTES}-byte limit.`);
  const corpusText = await readFile(corpusPath, 'utf8');
  if (Buffer.byteLength(corpusText, 'utf8') > MAX_CORPUS_BYTES) throw new Error(`Corpus exceeds the ${MAX_CORPUS_BYTES}-byte limit.`);
  const cases = readCorpus(corpusText);
  const results = [];

  for (const item of cases) {
    const endpoint = new URL('/api/catalog/search', workspaceUrl);
    endpoint.searchParams.set('query', item.query);
    let response;
    try { response = await fetch(endpoint, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }); }
    catch (error) { throw new Error(`Catalog request failed for corpus line ${item.line}: ${error.message}`); }
    let value;
    try { value = await response.json(); }
    catch { throw new Error(`Catalog returned invalid JSON for corpus line ${item.line} (HTTP ${response.status}).`); }
    if (!response.ok || !value || !Array.isArray(value.candidates)) {
      throw new Error(`Catalog request failed for corpus line ${item.line} (HTTP ${response.status}): ${value?.error || 'unexpected response shape'}`);
    }
    const recommended = value.recommended && typeof value.recommended.flowId === 'string' ? value.recommended.flowId : null;
    const candidateIds = value.candidates.map((candidate) => candidate?.flowId).filter((id) => typeof id === 'string');
    results.push({
      line: item.line,
      query: item.query,
      expectedFlowId: item.expectedFlowId,
      recommendedFlowId: recommended,
      recommendedScore: Number.isFinite(value.recommended?.score) ? value.recommended.score : null,
      candidateFlowIds: candidateIds,
      top1Correct: item.expectedFlowId !== null && recommended === item.expectedFlowId,
      expectedInCandidates: item.expectedFlowId !== null && candidateIds.includes(item.expectedFlowId)
    });
  }

  const positives = results.filter((result) => result.expectedFlowId !== null);
  const abstentionCases = results.filter((result) => result.expectedFlowId === null);
  const recommendations = results.filter((result) => result.recommendedFlowId !== null);
  const correctTop1 = positives.filter((result) => result.top1Correct).length;
  const correctAbstentions = abstentionCases.filter((result) => result.recommendedFlowId === null).length;
  const expectedInCandidates = positives.filter((result) => result.expectedInCandidates).length;
  const ratio = (numerator, denominator) => denominator ? Number((numerator / denominator).toFixed(4)) : null;
  const summary = {
    cases: results.length,
    positiveCases: positives.length,
    expectedAbstentions: abstentionCases.length,
    recommendations: recommendations.length,
    top1Precision: ratio(correctTop1, recommendations.length),
    top1Recall: ratio(correctTop1, positives.length),
    candidateRecall: ratio(expectedInCandidates, positives.length),
    coverage: ratio(recommendations.length, results.length),
    abstentionAccuracy: ratio(correctAbstentions, abstentionCases.length),
    falseRecommendationRate: ratio(abstentionCases.length - correctAbstentions, abstentionCases.length),
    exactAccuracy: ratio(correctTop1 + correctAbstentions, results.length)
  };

  console.log(JSON.stringify({ workspace: workspaceUrl.origin, corpus: corpusPath, summary, results }, null, 2));
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
