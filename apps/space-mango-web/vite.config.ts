import { resolve } from "node:path"
import type { ClientRequest, IncomingMessage } from "node:http"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin, type PluginOption } from "vite"
import { VitePWA } from "vite-plugin-pwa"

const spaceDocumentEntry = resolve(import.meta.dirname, "../../packages/space-spec/dist/space-document.js")

const LAZY_WRAPPERS = [
  {
    virtualId: "\0lazy-row-detail-drawer",
    entry: resolve(import.meta.dirname, "./src/features/v3-desk/RowDetailDrawer.tsx"),
    exportName: "RowDetailDrawer",
    matchSource: (source: string) => source.endsWith("/RowDetailDrawer") || source.endsWith("/RowDetailDrawer.tsx"),
    openGuard: "props && props.open",
  },
  {
    virtualId: "\0lazy-share-sheet",
    entry: resolve(import.meta.dirname, "./src/features/v3-desk/desk/ShareSheet.tsx"),
    exportName: "ShareSheet",
    matchSource: (source: string) => source.endsWith("/ShareSheet") || source.endsWith("/ShareSheet.tsx"),
    openGuard: "true",
  },
  {
    virtualId: "\0lazy-desk-modals",
    entry: resolve(import.meta.dirname, "./src/features/v3-desk/desk/DeskModals.tsx"),
    exportName: "DeskModals",
    matchSource: (source: string) => source.endsWith("/DeskModals") || source.endsWith("/DeskModals.tsx"),
    openGuard: "props && (props.cardTransferModal || props.directAddCard || props.addCardModalOpen)",
  },
  {
    virtualId: "\0lazy-shortcut-help-modal",
    entry: resolve(import.meta.dirname, "./src/features/v3-desk/desk/ShortcutHelpModal.tsx"),
    exportName: "ShortcutHelpModal",
    matchSource: (source: string) => source.endsWith("/ShortcutHelpModal") || source.endsWith("/ShortcutHelpModal.tsx"),
    openGuard: "props && props.open",
  },
  {
    virtualId: "\0lazy-nebula-message-blocks",
    entry: resolve(import.meta.dirname, "./src/features/v3-desk/NebulaMessageBlocks.tsx"),
    exportName: "NebulaMessageBlocks",
    matchSource: (source: string) => source.endsWith("/NebulaMessageBlocks") || source.endsWith("/NebulaMessageBlocks.tsx"),
    openGuard: "true",
  },
  {
    virtualId: "\0lazy-home-pins-tray",
    entry: resolve(import.meta.dirname, "./src/features/v3-desk/HomePinsTray.tsx"),
    exportName: "HomePinsTray",
    matchSource: (source: string) => source.endsWith("/HomePinsTray") || source.endsWith("/HomePinsTray.tsx"),
    openGuard: "true",
  },
] as const

const LAZY_WRAPPER_BY_ID = new Map<string, (typeof LAZY_WRAPPERS)[number]>(
  LAZY_WRAPPERS.map((w) => [w.virtualId, w]),
)

function spaceMangoBundleDietPlugin(): Plugin {
  return {
    name: "space-mango-bundle-diet",
    enforce: "pre",
    resolveId(source, importer) {
      if (source === "@space-mango/spec" && importer) {
        const normalizedImporter = importer.replace(/\\/g, "/")
        if (
          normalizedImporter.includes("/src/features/v3-desk/") &&
          !normalizedImporter.includes("/LivingDocCard.tsx") &&
          !normalizedImporter.includes("/blocks/living-doc/") &&
          !normalizedImporter.includes("/blocks/form/") &&
          !normalizedImporter.includes("/PopoutCardPage.tsx") &&
          !normalizedImporter.includes("/RowDetailDrawer.tsx")
        ) {
          return spaceDocumentEntry
        }
      }
      if (LAZY_WRAPPER_BY_ID.has(source)) {
        return source
      }
      if (importer && !LAZY_WRAPPER_BY_ID.has(importer) && !source.includes("?actual")) {
        const normalizedImporter = importer.replace(/\\/g, "/")
        if (normalizedImporter.includes("/src/features/v3-desk/")) {
          const wrapper = LAZY_WRAPPERS.find((w) => w.matchSource(source))
          if (wrapper) return wrapper.virtualId
        }
      }
      return null
    },
    load(id) {
      const wrapper = LAZY_WRAPPER_BY_ID.get(id)
      if (wrapper) {
        return [
          'import { createElement, lazy, Suspense } from "react";',
          `const LazyComponent = lazy(() => import(${JSON.stringify(`${wrapper.entry}?actual`)}).then((m) => ({ default: m.${wrapper.exportName} })));`,
          `export function ${wrapper.exportName}(props) {`,
          `  if (!(${wrapper.openGuard})) return null;`,
          "  return createElement(Suspense, { fallback: null }, createElement(LazyComponent, props));",
          "}",
        ].join("\n")
      }
      return null
    },
  }
}

const hostOrigin = process.env.FLUID_WORKSPACE_ORIGIN || "http://127.0.0.1:8766"
const hostProxy = {
  target: hostOrigin,
  changeOrigin: true,
  configure(proxy: { on: (event: string, listener: (proxyRequest: ClientRequest, request: IncomingMessage) => void) => void }) {
    proxy.on("proxyReq", (proxyRequest, request) => {
      const origin = request.headers.origin
      if (!origin) return
      let sameOrigin = false
      try {
        const parsed = new URL(origin)
        sameOrigin = parsed.host === request.headers.host && ["127.0.0.1", "localhost"].includes(parsed.hostname)
      } catch { /* A malformed origin is left for the host to reject. */ }
      if (!sameOrigin) return
      // Browser requests are same-origin to Vite; mirror that origin at the loopback host.
      // The host keeps its same-origin and Sec-Fetch-Site checks enabled.
      proxyRequest.setHeader("origin", hostOrigin)
    })
  },
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    spaceMangoBundleDietPlugin(),
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: [
        "apple-touch-icon.png",
        "pwa-192x192.png",
        "pwa-512x512.png",
        "pwa-maskable-512x512.png",
        "brand/space-mango-orbit.png",
      ],
      manifest: {
        id: "/app",
        name: "Space Mango",
        short_name: "Space Mango",
        description: "Your own space for everything you want to do.",
        start_url: "/?view=apps",
        scope: "/",
        display: "standalone",
        orientation: "any",
        theme_color: "#faf7f0",
        background_color: "#faf7f0",
        categories: ["productivity", "utilities"],
        icons: [
          {
            src: "pwa-192x192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "pwa-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "pwa-maskable-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
        shortcuts: [
          {
            name: "Open Spaces",
            short_name: "Spaces",
            url: "/?view=apps",
            icons: [{ src: "pwa-192x192.png", sizes: "192x192", type: "image/png" }],
          },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,ico,png,svg,woff2,webp}"],
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//, /^\/auth\//, /^\/oauth\//, /^\/manifesto/],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: "CacheFirst",
            options: {
              cacheName: "google-fonts-cache",
              expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: "CacheFirst",
            options: {
              cacheName: "gstatic-fonts-cache",
              expiration: { maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
      devOptions: {
        enabled: true,
        type: "module",
      },
    }) as unknown as PluginOption,
    {
      name: "space-mango-separate-marketing-manifesto",
      enforce: "post",
      transformIndexHtml: {
        order: "post",
        handler(html, ctx) {
          if (ctx.filename?.replace(/\\/g, "/").endsWith("/manifesto/index.html")) {
            return html
              .replace(/<link\s+rel="manifest"[^>]*>/gi, "")
              .replace(/<script[^>]*registerSW\.js[^>]*><\/script>/gi, "")
          }
          return html
        },
      },
    } satisfies Plugin,
  ],
  build: {
    rollupOptions: {
      treeshake: {
        moduleSideEffects(id) {
          if (id.includes("packages/space-spec/dist/") || id.includes("node_modules/zod/")) {
            return false
          }
          return true
        },
      },
      input: {
        main: resolve(import.meta.dirname, "index.html"),
        manifesto: resolve(import.meta.dirname, "manifesto/index.html"),
      },
      output: {
        manualChunks(id) {
          if (id.includes("packages/space-spec/dist/block-registry.js") || id.includes("node_modules/zod/")) {
            return "vendor-zod"
          }
          if (!id.includes("node_modules")) return undefined
          if (
            id.includes("node_modules/react/") ||
            id.includes("node_modules/react-dom/") ||
            id.includes("node_modules/scheduler/") ||
            id.includes("node_modules/use-sync-external-store/") ||
            id.includes("node_modules/clsx/")
          ) {
            return "vendor-react"
          }
          if (id.includes("node_modules/@tiptap/") || id.includes("node_modules/prosemirror-")) {
            return "vendor-tiptap"
          }
          if (
            id.includes("node_modules/recharts/") ||
            id.includes("node_modules/d3-") ||
            id.includes("node_modules/victory-vendor/") ||
            id.includes("node_modules/react-smooth/")
          ) {
            return "vendor-recharts"
          }
          if (id.includes("node_modules/@tanstack/")) {
            return "vendor-tanstack"
          }
          if (id.includes("node_modules/firebase/") || id.includes("node_modules/@firebase/")) {
            return "vendor-firebase"
          }
          return undefined
        },
      },
    },
  },
  server: {
    host: "0.0.0.0",
    port: 3000,
    allowedHosts: true,
    proxy: Object.fromEntries(
      [
        "/api",
        "/assets/app-icons",
        "/auth",
        "/oauth",
        "/assistant",
        "/apps/fluid-workspace/public",
        "/dist",
        "/node_modules/layout-sans",
        "/node_modules/@chenglou/pretext",
      ].map((path) => [path, hostProxy]),
    ),
  },
  resolve: {
    alias: [
      { find: "@space-mango/spec/formula", replacement: resolve(import.meta.dirname, "../../packages/space-spec/dist/formula.js") },
      { find: "@space-mango/spec", replacement: resolve(import.meta.dirname, "../../packages/space-spec/dist/index.js") },
      { find: "zero-dom-virtual-layout/kits/general", replacement: resolve(import.meta.dirname, "../../dist/kits/general.js") },
      { find: "zero-dom-virtual-layout/kits/business", replacement: resolve(import.meta.dirname, "../../dist/kits/business.js") },
      { find: "zero-dom-virtual-layout", replacement: resolve(import.meta.dirname, "../../dist/index.js") },
      { find: "@firebase-config", replacement: resolve(import.meta.dirname, "../../firebase-applet-config.json") },
      { find: "@", replacement: resolve(import.meta.dirname, "./src") },
    ],
  },
})
