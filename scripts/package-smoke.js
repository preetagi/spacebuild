import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { brotliCompressSync, gzipSync } from 'node:zlib';

const root = process.cwd();
const packageJson = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
const packed = JSON.parse(execFileSync('npm', ['pack', '--dry-run', '--ignore-scripts', '--json', '--cache', '/tmp/agent-interface-sdk-npm-cache'], { cwd: root, encoding: 'utf8' }))[0];
const paths = packed.files.map((file) => file.path);
const forbidden = paths.filter((path) => /(?:^|\/)(?:yoga|yoga-layout)(?:\/|\.|$)|\.map$/.test(path));
if (forbidden.length) throw new Error(`Published package includes stale or debug artifacts: ${forbidden.join(', ')}`);
for (const target of Object.values(packageJson.exports)) {
  const entry = typeof target === 'string' ? target : target.import;
  if (entry && !(await import(pathToFileURL(resolve(root, entry)).href))) throw new Error(`Cannot import package entry '${entry}'.`);
}
function emittedJavaScript(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);
    return entry.isDirectory() ? emittedJavaScript(path) : entry.isFile() && path.endsWith('.js') ? [path] : [];
  });
}

function resolvePackageImport(specifier) {
  if (specifier.startsWith('node:')) return null;
  const parts = specifier.split('/');
  const packageName = specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
  const subpath = parts.slice(specifier.startsWith('@') ? 2 : 1).join('/');
  const packageRoot = resolve(root, 'node_modules', packageName);
  const packageJsonPath = resolve(packageRoot, 'package.json');
  if (!existsSync(packageJsonPath)) return null;
  const metadata = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
  const exportKey = subpath ? `./${subpath}` : '.';
  const exportValue = metadata.exports?.[exportKey];
  const target = typeof exportValue === 'string'
    ? exportValue
    : exportValue?.import || exportValue?.default || exportValue?.node || metadata.module || metadata.main;
  if (!target) return null;
  const path = resolve(packageRoot, target);
  return existsSync(path) ? path : null;
}

function dependencyClosure(entry, includeExternal = false) {
  const seen = new Set();
  const visit = (path) => {
    if (seen.has(path)) return;
    seen.add(path);
    const source = readFileSync(path, 'utf8');
    for (const match of source.matchAll(/(?:from\s*|import\s*)['"]([^'"]+)['"]/g)) {
      const specifier = match[1];
      if (/^\.\.?\//.test(specifier)) visit(resolve(path.slice(0, path.lastIndexOf('/')), specifier));
      else if (includeExternal) {
        const target = resolvePackageImport(specifier);
        if (target) visit(target);
      }
    }
  };
  visit(resolve(root, entry));
  return [...seen].sort();
}

function sizeReport(pathsToMeasure) {
  const source = Buffer.concat(pathsToMeasure.map((path) => readFileSync(path)));
  return {
    sourceBytes: source.byteLength,
    gzipBytes: gzipSync(source, { level: 9 }).byteLength,
    brotliBytes: brotliCompressSync(source).byteLength
  };
}

const allJavaScript = emittedJavaScript(resolve(root, 'dist'));
const coreFiles = dependencyClosure('dist/index.js');
const coreWithDependencies = dependencyClosure('dist/index.js', true);
const generalKitFiles = dependencyClosure('dist/kits/general.js');
const generalKitWithDependencies = dependencyClosure('dist/kits/general.js', true);
const businessKitFiles = dependencyClosure('dist/kits/business.js');
const businessKitWithDependencies = dependencyClosure('dist/kits/business.js', true);
const bothKitFiles = [...new Set([...generalKitFiles, ...businessKitFiles])].sort();
const bothKitsWithDependencies = [...new Set([...generalKitWithDependencies, ...businessKitWithDependencies])].sort();
const kitImplementationsInCore = coreFiles.filter((path) => /\/kits\/(?:general|business)\.js$/.test(path)).map((path) => path.replace(`${root}/`, ''));
const coreSize = sizeReport(coreFiles);
const packageCodeSize = sizeReport(allJavaScript);
const report = {
  tarballBytes: packed.size,
  unpackedBytes: packed.unpackedSize,
  fileCount: packed.files.length,
  externalRuntimeDependencies: packageJson.dependencies,
  coreDependencyClosure: { moduleCount: coreFiles.length, ...coreSize },
  coreAndExternalDependencyClosure: { moduleCount: coreWithDependencies.length, ...sizeReport(coreWithDependencies) },
  optionalKitDependencyClosures: {
    general: { localModuleCount: generalKitFiles.length, ...sizeReport(generalKitFiles), totalWithExternal: { moduleCount: generalKitWithDependencies.length, ...sizeReport(generalKitWithDependencies) } },
    business: { localModuleCount: businessKitFiles.length, ...sizeReport(businessKitFiles), totalWithExternal: { moduleCount: businessKitWithDependencies.length, ...sizeReport(businessKitWithDependencies) } },
    both: { localModuleCount: bothKitFiles.length, ...sizeReport(bothKitFiles), totalWithExternal: { moduleCount: bothKitsWithDependencies.length, ...sizeReport(bothKitsWithDependencies) } }
  },
  completePackageJavaScript: { moduleCount: allJavaScript.length, ...packageCodeSize },
  kitImplementationsInCore,
  kitsFullyTreeSplit: kitImplementationsInCore.length === 0
};
console.log(JSON.stringify(report, null, 2));
