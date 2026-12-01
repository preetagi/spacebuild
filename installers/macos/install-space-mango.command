#!/usr/bin/env bash
set -euo pipefail

# Space Mango — Standalone macOS Local App Installer
# Installs a dedicated ~/Applications/Space Mango.app launcher that runs Space Mango
# locally in app-only mode (bypassing the public marketing website).

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
APP_NAME="Space Mango.app"
APP_DIR="${HOME}/Applications/${APP_NAME}"
PORT="${SPACE_MANGO_PORT:-3000}"

echo "==> Space Mango Local macOS Installer"
echo "    Workspace: ${REPO_ROOT}"

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js 20+ is required. Install it from https://nodejs.org/ or 'brew install node'."
  exit 1
fi

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "${NODE_MAJOR}" -lt 20 ]; then
  echo "Error: Node.js 20+ is required (found $(node -v))."
  exit 1
fi

echo "==> Installing dependencies and building Space Mango..."
cd "${REPO_ROOT}"
npm install
npm run build

echo "==> Creating ${APP_DIR}..."
mkdir -p "${APP_DIR}/Contents/MacOS" "${APP_DIR}/Contents/Resources"

cat > "${APP_DIR}/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key>
  <string>launch-space-mango</string>
  <key>CFBundleIdentifier</key>
  <string>app.spacemango.local</string>
  <key>CFBundleName</key>
  <string>Space Mango</string>
  <key>CFBundleDisplayName</key>
  <string>Space Mango</string>
  <key>CFBundleVersion</key>
  <string>1.0.0</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
</dict>
</plist>
EOF

cat > "${APP_DIR}/Contents/MacOS/launch-space-mango" <<EOF
#!/usr/bin/env bash
set -euo pipefail
export PATH="/opt/homebrew/bin:/usr/local/bin:\${PATH}"
REPO_ROOT="${REPO_ROOT}"
PORT="${PORT}"
APP_URL="http://127.0.0.1:\${PORT}/?view=apps"
LOG_FILE="\${HOME}/Library/Logs/space-mango-local.log"

if ! curl -fsS "http://127.0.0.1:\${PORT}/api/health" >/dev/null 2>&1; then
  cd "\${REPO_ROOT}"
  HOST=127.0.0.1 PORT="\${PORT}" SPACE_MANGO_APP_ONLY=1 nohup node apps/fluid-workspace/server.js >"\${LOG_FILE}" 2>&1 &
  for _ in \$(seq 1 40); do
    if curl -fsS "http://127.0.0.1:\${PORT}/api/health" >/dev/null 2>&1; then
      break
    fi
    sleep 0.25
  done
fi

if [ -d "/Applications/Google Chrome.app" ]; then
  open -na "Google Chrome" --args --app="\${APP_URL}"
elif [ -d "/Applications/Microsoft Edge.app" ]; then
  open -na "Microsoft Edge" --args --app="\${APP_URL}"
else
  open "\${APP_URL}"
fi
EOF

chmod +x "${APP_DIR}/Contents/MacOS/launch-space-mango"

if [ -f "${REPO_ROOT}/apps/space-mango-web/public/pwa-512x512.png" ]; then
  cp "${REPO_ROOT}/apps/space-mango-web/public/pwa-512x512.png" "${APP_DIR}/Contents/Resources/AppIcon.png"
fi

echo "==> Done! Launch 'Space Mango' from ~/Applications/${APP_NAME}."
echo "    The local app opens directly into /?view=apps (separated from the public website)."
