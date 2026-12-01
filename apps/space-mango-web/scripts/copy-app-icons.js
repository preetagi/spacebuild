import { cp, mkdir } from "node:fs/promises"
import { resolve } from "node:path"

const appIconsSource = resolve(import.meta.dirname, "../../fluid-workspace/public/assets/app-icons")
const agentIconsSource = resolve(import.meta.dirname, "../design-libraries/space-mango-exact-icons")

const publicAppIconsDest = resolve(import.meta.dirname, "../public/assets/app-icons")
const publicAgentIconsDest = resolve(import.meta.dirname, "../public/assets/agent-icons")

const distAppIconsDest = resolve(import.meta.dirname, "../dist/assets/app-icons")
const distAgentIconsDest = resolve(import.meta.dirname, "../dist/assets/agent-icons")

// Ensure public dirs exist and copy
await mkdir(publicAppIconsDest, { recursive: true })
await cp(appIconsSource, publicAppIconsDest, { recursive: true, force: true })

await mkdir(publicAgentIconsDest, { recursive: true })
await cp(agentIconsSource, publicAgentIconsDest, { recursive: true, force: true })

// Also copy to dist if dist exists (e.g. during post-build)
await mkdir(distAppIconsDest, { recursive: true })
await cp(appIconsSource, distAppIconsDest, { recursive: true, force: true })

await mkdir(distAgentIconsDest, { recursive: true })
await cp(agentIconsSource, distAgentIconsDest, { recursive: true, force: true })

console.log("Copied app-icons and agent-icons to public/ and dist/")
