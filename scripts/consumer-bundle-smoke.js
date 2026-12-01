import assert from 'node:assert/strict';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { build, version } from 'esbuild';

const variants = {
  core: [],
  general: ['general'],
  business: ['business'],
  both: ['general', 'business']
};
const kitExports = {
  general: 'GENERAL_APP_KIT',
  business: 'BUSINESS_APP_KIT'
};

function importLines(kits) {
  return kits.map((kit) => `import { ${kitExports[kit]} } from 'zero-dom-virtual-layout/kits/${kit}';`).join('\n');
}

function usageExpression(kits) {
  return `[InterfaceRuntime${kits.map((kit) => `, ${kitExports[kit]}`).join('')}]`;
}

function registeredKitFiles(metadata) {
  const matches = new Set();
  for (const path of Object.keys(metadata.inputs)) {
    for (const kit of Object.keys(kitExports)) {
      if (path.endsWith(`/kits/${kit}.js`) || path === `dist/kits/${kit}.js`) matches.add(kit);
    }
  }
  return [...matches].sort();
}

function measure(contents) {
  return {
    minifiedBytes: contents.byteLength,
    gzipBytes: gzipSync(contents, { level: 9 }).byteLength,
    brotliBytes: brotliCompressSync(contents).byteLength
  };
}

async function bundle(variant, kind, kits) {
  const source = kind === 'main'
    ? `import { InterfaceRuntime } from 'zero-dom-virtual-layout';\n${importLines(kits)}\nglobalThis.__fluidBundleFixture = ${usageExpression(kits)};`
    : `import { installLayoutWorker } from 'zero-dom-virtual-layout/worker';\n${importLines(kits)}\ninstallLayoutWorker(globalThis, [${kits.map((kit) => kitExports[kit]).join(', ')}]);`;
  const result = await build({
    stdin: { contents: source, resolveDir: process.cwd(), sourcefile: `${variant}-${kind}.js`, loader: 'js' },
    bundle: true,
    minify: true,
    treeShaking: true,
    platform: 'browser',
    target: 'es2022',
    format: 'esm',
    write: false,
    metafile: true,
    legalComments: 'none',
    sourcemap: false
  });
  const registered = registeredKitFiles(result.metafile).sort();
  assert.deepEqual(registered, kits.slice().sort(), `${variant} ${kind} bundle must contain only its registered kit modules`);
  assert.ok(Object.keys(result.metafile.inputs).some((path) => path.endsWith('/engine/font-metrics.js') || path === 'dist/engine/font-metrics.js'), `${variant} ${kind} bundle must preserve the font measurement initializer`);
  const externalImports = Object.values(result.metafile.outputs).flatMap((output) => output.imports.filter((item) => item.external).map((item) => item.path));
  assert.deepEqual(externalImports, [], `${variant} ${kind} bundle must include its runtime dependencies`);
  const output = result.outputFiles[0];
  assert.ok(output, `${variant} ${kind} did not emit JavaScript`);
  return {
    ...measure(output.contents),
    inputModuleCount: Object.keys(result.metafile.inputs).length,
    registeredKits: registered
  };
}

const report = {
  bundler: `esbuild ${version}`,
  target: 'browser ES2022, ESM, bundled and minified, runtime dependencies included',
  variants: {}
};

for (const [variant, kits] of Object.entries(variants)) {
  const main = await bundle(variant, 'main', kits);
  const worker = await bundle(variant, 'worker', kits);
  assert.deepEqual(main.registeredKits, worker.registeredKits, `${variant} main and Worker kit imports must match`);
  report.variants[variant] = { main, worker };
}

console.log(JSON.stringify(report, null, 2));
