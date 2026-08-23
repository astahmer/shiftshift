#!/usr/bin/env bash
# One-time setup for reliable Accessibility grants:
#   1. reset stale TCC entries for our bundle id (old signatures never match)
#   2. install the stable build to /Applications/shiftshift.app (permanent path)
#
# After this: add "/Applications/shiftshift.app" in System Settings →
# Privacy → Accessibility ONCE. Future rebuilds: re-run this script and the
# grant survives (same path + bundle id).
set -euo pipefail
cd "$(dirname "$0")/.."

# NOTE: only reset with --reset — unconditional resets wipe a WORKING grant
# every time the script is re-run (that looked like "selection never works").
if [[ "${1:-}" == "--reset" ]]; then
	echo "[install] resetting Accessibility entries for dev.shiftshift.app"
	tccutil reset Accessibility dev.shiftshift.app 2>/dev/null || true
fi

echo "[install] building stable…"
hutch electrobun build --env=stable 2>&1 | grep -E "complete|error" || true

echo "[install] patching (Retina plist + signature)…"
bun scripts/patch-macos-plist.ts

# ~/Applications: user-writable, so reinstalls never hit App Management walls
INSTALL_DIR="$HOME/Applications/shiftshift.app"

echo "[install] installing to $INSTALL_DIR"
rm -rf "$INSTALL_DIR"
cp -R build/stable-macos-arm64/shiftshift.app "$INSTALL_DIR"

# Boot once so the bundle lays down its runtime scratch (.cottontail-tmp),
# then quit, clean + RE-SIGN, and relaunch into a properly sealed state.
# (Signing before first boot is pointless — the first run breaks the seal,
# which silently kills Accessibility/TCC matching.)
echo "[install] first boot (scratch creation)…"
open "$INSTALL_DIR"
sleep 5
pkill -9 -f "shiftshift.app" || true
sleep 3
pkill -9 -f cottontail || true
sleep 1

echo "[install] cleaning scratch + signing installed app…"
# the patcher only scans build/, so handle /Applications directly here
rm -rf "$INSTALL_DIR/Contents/MacOS/.cottontail-tmp"
codesign --force --deep --sign shiftshift-codesign \
	--requirements '=designated => certificate leaf = H"c205f2311a8d9c337988775387c0be3f2d7cb1d4"' \
	"$INSTALL_DIR"

if ! codesign --verify --strict "$INSTALL_DIR" >/dev/null 2>&1; then
	codesign --verify --strict --verbose=2 "$INSTALL_DIR"
	echo "[install] ERROR: signature invalid after signing"
	exit 1
fi
echo "[install] seal verified"

echo "[install] launching…"
open "$INSTALL_DIR"

echo "[install] waiting for health endpoint…"
HEALTH=""
for i in $(seq 1 30); do
	HEALTH=$(curl -s -m 2 http://127.0.0.1:47474/health 2>/dev/null) && break
	sleep 1
done
echo "[install] health: ${HEALTH:-UNREACHABLE}"

echo "[install] installing shift CLI → ~/.local/bin/shift"
mkdir -p "$HOME/.local/bin"
cp scripts/shift-cli.sh "$HOME/.local/bin/shift"
chmod +x "$HOME/.local/bin/shift"

# Register as login item so the app is ALWAYS resident — cold start then
# happens invisibly at login instead of on your first double-shift.
echo "[install] adding login item (runs at login, hidden)…"
osascript -e 'tell application "System Events" to make login item at end with properties {path:"/Applications/shiftshift.app", hidden:true}' >/dev/null 2>&1 || 	echo "[install] NOTE: login item registration needs Automation consent for System Events"
echo ""
echo "NEXT STEPS:"
echo "  1. System Settings → Privacy & Security → Accessibility"
	echo "  2. '+' → ~/Applications/shiftshift.app"
echo "  3. curl -s http://127.0.0.1:47474/health → accessibilityGranted:true"
