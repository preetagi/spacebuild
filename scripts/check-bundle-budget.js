#!/usr/bin/env node
/**
 * Bundle budget gate for Space Mango Web (V41-04).
 *
 * Reads apps/space-mango-web/dist/index.html, collects:
 *   - entry <script type="module" src="/assets/*.js">
 *   - <link rel="modulepreload" href="/assets/*.js">
 *   - SpaceDesk-*.js (the authenticated Desk route chunk)
 *
 * Verifies:
 *   1. 0 KB of lazy-only chunks (vendor-recharts, vendor-tiptap, vendor-tanstack,
 *      TaskWorkspace, AppGallery, LivingDocCard, chart, table, custom-widget,
 *      CommandPalette, SettingsPage, PopoutCardPage) in initial Desk JS.
 *   2. Exact gzipped byte total <= 220 KiB (225,280 bytes).
 */

import fs from "node:fs"
import path from "node:path"
import zlib from "node:zlib"
import { fileURLToPath } from "node:url"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, "..")
const distDir = path.join(rootDir, "apps", "space-mango-web", "dist")
const assetsDir = path.join(distDir, "assets")
const indexHtmlPath = path.join(distDir, "index.html")

const BUDGET_BYTES = 220 * 1024 // 225,280 bytes

const FORBIDDEN_INITIAL_PREFIXES = [
  "vendor-recharts",
  "vendor-tiptap",
  "vendor-tanstack",
  "TaskWorkspace",
  "AppGallery",
  "LivingDocCard",
  "RowDetailDrawer",
  "chart",
  "table",
  "custom-widget",
  "CommandPalette",
  "SettingsPage",
  "PopoutCardPage",
]

function fail(message) {
  console.error(`\n[bundle-budget] FAIL: ${message}`)
  process.exit(1)
}

if (!fs.existsSync(indexHtmlPath)) {
  fail(`Missing ${indexHtmlPath}. Run "npm --prefix apps/space-mango-web run build" first.`)
}

const indexHtml = fs.readFileSync(indexHtmlPath, "utf8")
const assetFiles = fs.existsSync(assetsDir) ? fs.readdirSync(assetsDir) : []

const scriptMatches = [...indexHtml.matchAll(/<script[^>]+type=["']module["'][^>]+src=["']\/assets\/([^"']+\.js)["'][^>]*>/gi)]
  .map((m) => m[1])
const preloadMatches = [...indexHtml.matchAll(/<link[^>]+rel=["']modulepreload["'][^>]+href=["']\/assets\/([^"']+\.js)["'][^>]*>/gi)]
  .map((m) => m[1])

const spaceDeskChunk = assetFiles.find((file) => /^SpaceDesk-[^/]+\.js$/.test(file))
if (!spaceDeskChunk) {
  fail(`Could not find SpaceDesk-*.js in ${assetsDir}`)
}

const seedChunks = [...new Set([...scriptMatches, ...preloadMatches, spaceDeskChunk])]
if (seedChunks.length === 0) {
  fail("No initial JS chunks found in dist/index.html.")
}

// BFS-walk all static ESM imports (excluding dynamic import("..."))
const STATIC_ESM_IMPORT_RE = /\bimport\s*(?:[^"';()]+\s*from\s*)?["']\.\/([^"']+\.js)["']/g
const visited = new Set()
const queue = [...seedChunks]
const initialChunks = []
const violations = []

while (queue.length > 0) {
  const chunk = queue.shift()
  if (visited.has(chunk)) continue
  visited.add(chunk)
  initialChunks.push(chunk)

  for (const prefix of FORBIDDEN_INITIAL_PREFIXES) {
    if (chunk.startsWith(`${prefix}-`) || chunk === `${prefix}.js`) {
      violations.push(`Forbidden lazy chunk "${chunk}" found in initial Desk static ESM closure`)
    }
  }

  const chunkPath = path.join(assetsDir, chunk)
  if (!fs.existsSync(chunkPath)) {
    fail(`Referenced chunk does not exist: ${chunkPath}`)
  }
  const content = fs.readFileSync(chunkPath, "utf8")
  for (const match of content.matchAll(STATIC_ESM_IMPORT_RE)) {
    const imported = match[1]
    if (!visited.has(imported)) {
      queue.push(imported)
    }
  }
}

if (violations.length > 0) {
  fail(violations.join("\n  - "))
}

function measureChunk(file) {
  const buf = fs.readFileSync(path.join(assetsDir, file))
  const gzipBytes = zlib.gzipSync(buf).length
  return { file, rawBytes: buf.length, gzipBytes }
}

const rows = initialChunks.map(measureChunk)
const totalRaw = rows.reduce((sum, r) => sum + r.rawBytes, 0)
const totalGzip = rows.reduce((sum, r) => sum + r.gzipBytes, 0)

function fmtKb(bytes) {
  return `${(bytes / 1024).toFixed(2)} KB`
}

console.log("\n=== Space Mango Initial Authenticated Desk JS Budget ===")
console.log(
  `${"Chunk".padEnd(36)} ${"Raw".padStart(12)} ${"Gzip".padStart(12)} ${"Share".padStart(8)}`,
)
console.log("-".repeat(72))
for (const row of rows) {
  const share = `${((row.gzipBytes / BUDGET_BYTES) * 100).toFixed(1)}%`
  console.log(
    `${row.file.padEnd(36)} ${fmtKb(row.rawBytes).padStart(12)} ${fmtKb(row.gzipBytes).padStart(12)} ${share.padStart(8)}`,
  )
}
console.log("-".repeat(72))
console.log(
  `${"TOTAL (initial Desk JS)".padEnd(36)} ${fmtKb(totalRaw).padStart(12)} ${fmtKb(totalGzip).padStart(12)} ${`${((totalGzip / BUDGET_BYTES) * 100).toFixed(1)}%`.padStart(8)}`,
)
console.log(`Budget: ${fmtKb(BUDGET_BYTES)} (${BUDGET_BYTES.toLocaleString()} bytes) gzip`)

// Also report lazy vendor chunks for visibility
const lazyVendors = assetFiles
  .filter((f) => /^(vendor-recharts|vendor-tiptap|vendor-tanstack|TaskWorkspace|AppGallery|v3-desk)-.+\.js$/.test(f))
  .map(measureChunk)
if (lazyVendors.length > 0) {
  console.log("\nLazy / Deferred Chunks (0 KB on initial index.html):")
  for (const row of lazyVendors) {
    console.log(`  - ${row.file.padEnd(34)} ${fmtKb(row.rawBytes).padStart(10)} raw | ${fmtKb(row.gzipBytes).padStart(10)} gzip`)
  }
}

if (totalGzip > BUDGET_BYTES) {
  fail(
    `Initial Desk JS is ${fmtKb(totalGzip)} (${totalGzip.toLocaleString()} bytes) gzip, exceeding budget of ${fmtKb(BUDGET_BYTES)} (${BUDGET_BYTES.toLocaleString()} bytes).`,
  )
}

console.log(`\n[bundle-budget] PASS: ${fmtKb(totalGzip)} <= ${fmtKb(BUDGET_BYTES)} gzip (0 KB recharts/tiptap/tanstack in initial Desk JS).\n`)
