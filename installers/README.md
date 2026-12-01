# Space Mango — Local & Mobile App Installation Guide

Space Mango cleanly separates its **public website** (`/` and `/manifesto`) from the **installed Space Mango App** (`/?view=apps` and `/app`).

When installed on macOS, Windows, iOS, or Android, Space Mango always opens directly into your Workspace (never the marketing website).

---

## 1. Mobile Install (iOS & Android)

### iPhone & iPad (Safari)
1. Open your Space Mango workspace URL (`/?view=apps`) in Safari.
2. Tap the **Share** button (`↑`).
3. Tap **Add to Home Screen** and confirm.
4. Launch **Space Mango** from your Home Screen — it opens in full-screen standalone mode directly into your Spaces.

### Android (Chrome / Edge)
1. Open your Space Mango workspace URL (`/?view=apps`) in Chrome or Edge.
2. Tap **Install App** inside the workspace top bar (or open the browser menu `⋮` → **Install app**).
3. Launch **Space Mango** from your app drawer or home screen.

---

## 2. macOS Local Desktop Install

### Option A — Standalone Local App (`~/Applications/Space Mango.app`)
Requires **Node.js 20+**. Runs the workspace locally in `SPACE_MANGO_APP_ONLY=1` mode (skipping the public website) and opens an app-only window:

```bash
chmod +x installers/macos/install-space-mango.command
./installers/macos/install-space-mango.command
```

You can then launch **Space Mango** from Spotlight or `~/Applications/Space Mango.app`.

### Option B — Browser Desktop App
- **Safari (macOS Sonoma+):** Open `/?view=apps`, then choose **File → Add to Dock**.
- **Chrome / Edge:** Click **Install App** in the workspace bar or the install icon in the address bar.

---

## 3. Windows Local Desktop Install

### Option A — Standalone Local Windows Installer
Requires **Node.js 20+**. Double-click `installers\windows\Install-Space-Mango.cmd` or run in PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File .\installers\windows\install-space-mango.ps1
```

This builds the workspace locally, runs the server in `SPACE_MANGO_APP_ONLY=1` mode on `http://127.0.0.1:3000`, and adds **Space Mango** shortcuts to your Desktop and Start Menu.

### Option B — Browser Desktop App (Edge / Chrome)
Open `/?view=apps`, click **Install App** in the workspace bar (or the address bar install icon), and pin Space Mango to your Windows Taskbar.

---

## Architecture Separation: Website vs. Installed App

| Surface | Entry URL | Behavior |
|---|---|---|
| **Public Marketing Website** | `/` and `/manifesto` | Public landing page & manifesto (`manifesto/index.html` has no app manifest) |
| **Installed Mobile / Desktop PWA** | `/?view=apps` (`manifest.id: "/app"`) | Opens directly into Space Mango Workspace; standalone mode automatically skips marketing routes |
| **Local Desktop Install (`SPACE_MANGO_APP_ONLY=1`)** | `http://127.0.0.1:3000/?view=apps` | Server redirects `/` to `/?view=apps` automatically so desktop users stay in the app |
