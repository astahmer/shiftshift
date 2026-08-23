#!/usr/bin/env bash
# End-to-end smoke test: builds the app, verifies the Retina plist patch,
# boots the real binary, and probes the /health endpoint (store, FFI, OAuth-
# free boot path). No GUI interaction required.
set -euo pipefail
cd "$(dirname "$0")/.."

PLISTBUDDY=/usr/libexec/PlistBuddy
APP=build/dev-macos-arm64/shiftshift-dev.app
PLIST="$APP/Contents/Info.plist"
PORT=${SHIFTSHIFT_HEALTH_PORT:-47474}
FAIL=0

say()  { printf '\033[1;34m[e2e]\033[0m %s\n' "$1"; }
pass() { printf '\033[1;32m[PASS]\033[0m %s\n' "$1"; }
fail() { printf '\033[1;31m[FAIL]\033[0m %s\n' "$1"; FAIL=1; }

say "typecheck"
if hutch pm exec tsc --noEmit; then pass "typecheck"; else fail "typecheck"; fi

say "unit tests"
if hutch test src >/tmp/ss-unit.log 2>&1; then
	pass "unit tests ($(grep -c '^(pass)' /tmp/ss-unit.log || echo '?') passing)"
else
	tail -20 /tmp/ss-unit.log; fail "unit tests"
fi

say "build + launch"
pkill -f shiftshift-dev 2>/dev/null || true
hutch electrobun dev > /tmp/ss-e2e-app.log 2>&1 &
APP_PID=$!
trap 'kill $APP_PID 2>/dev/null; pkill -f shiftshift-dev 2>/dev/null || true' EXIT
sleep 6

say "plist patch (Retina crispness)"
bun scripts/patch-macos-plist.ts >/dev/null
if [ "$($PLISTBUDDY -c 'Print :NSHighResolutionCapable' "$PLIST" 2>/dev/null)" = "true" ]; then
	pass "NSHighResolutionCapable=true"
else
	fail "Info.plist missing NSHighResolutionCapable — UI will be blurry on Retina"
fi

say "runtime health (:${PORT}/health)"
HEALTH=""
for i in $(seq 1 15); do
	HEALTH=$(curl -sf "http://127.0.0.1:${PORT}/health" 2>/dev/null) && break
	sleep 1
done
if [ -z "$HEALTH" ]; then
	fail "no /health response — app crashed or endpoint unreachable"
	echo "--- app log:"; tail -30 /tmp/ss-e2e-app.log
	exit 1
fi
pass "app booted: $HEALTH"

say "no runtime exceptions in log"
if grep -qi "uncaught exception\|reactive cycle" /tmp/ss-e2e-app.log; then
	grep -i "uncaught exception\|reactive cycle" /tmp/ss-e2e-app.log | head -5
	fail "runtime exceptions found"
else
	pass "clean boot log"
fi

say "visual e2e (drives the real UI via /test hooks)"
if bun scripts/visual-e2e.ts; then
	pass "visual e2e"
else
	fail "visual e2e"
fi

say "accessibility state visible for diagnosis"
python3 -c "
import json,sys
h = json.loads('''$HEALTH''')
print(f\"accessibilityGranted={h['accessibilityGranted']} captures={h['captures']}\")
sys.exit(0)
"

exit $FAIL
