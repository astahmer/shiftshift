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

echo "[install] installing to /Applications/shiftshift.app"
rm -rf /Applications/shiftshift.app
cp -R build/stable-macos-arm64/shiftshift.app /Applications/shiftshift.app

echo "[install] launching…"
open /Applications/shiftshift.app
sleep 4

HEALTH=$(curl -s -m 3 http://127.0.0.1:47474/health || true)
echo "[install] health: $HEALTH"
echo ""
echo "NEXT STEPS:"
echo "  1. System Settings → Privacy & Security → Accessibility"
echo "  2. '+' → /Applications/shiftshift.app"
echo "  3. curl -s http://127.0.0.1:47474/health → accessibilityGranted:true"
