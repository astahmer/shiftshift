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
	echo "[install] resetting Accessibility entries for dev.shiftshift.app AND cottontail"
	tccutil reset Accessibility dev.shiftshift.app 2>/dev/null || true
	# pre-identity-fix installs were recorded under the runtime's own id
	tccutil reset Accessibility cottontail 2>/dev/null || true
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

# Boot once so the launcher UNBUNDLES itself: it extracts the runtime into
# Contents/MacOS/, unpacks Resources/app, REPLACES Info.plist (wiping any
# keys we patched in) and deletes the tar.zst. Only AFTER that settles do
# we quit it and patch + sign — anything done earlier is thrown away by
# this first boot, which is exactly why previous installs silently lost
# their Accessibility identity.
# Kill any RESIDENT instance first — otherwise `open` just activates the
# old process (same bundle id) and the freshly-copied bundle never boots,
# so self-extraction never happens and we time out below.
pkill -9 -f "Applications/shiftshift.app" || true
sleep 1

echo "[install] first boot (self-extraction)…"
open "$INSTALL_DIR"
MACOS_DIR="$INSTALL_DIR/Contents/MacOS"
RES_DIR="$INSTALL_DIR/Contents/Resources"
extracted=false
for i in $(seq 1 120); do
	if [[ -x "$MACOS_DIR/cottontail" && -f "$RES_DIR/main.js" \
		&& ! -f "$RES_DIR"/*.tar.zst ]]; then
		extracted=true
		break
	fi
	sleep 1
done
if [[ "$extracted" != true ]]; then
	echo "[install] ERROR: first boot never finished self-extraction" \
		"(no MacOS/cottontail after 120s)"
	exit 1
fi
sleep 2 # let it settle
pkill -9 -f "shiftshift.app" || true
sleep 2
pkill -9 -f "MacOS/cottontail" || true
sleep 1

echo "[install] cleaning scratch + signing installed app…"
# Run the SAME patcher used for build/ (Retina plist, scheme, and the full
# identity-fixing sign sequence) against the INSTALLED copy. A plain
# `codesign --deep` here would leave the extracted cottontail runtime as
# identifier "cottontail-<hash>", which never matches the Accessibility
# grant recorded for dev.shiftshift.app — selection capture silently dead.
rm -rf "$MACOS_DIR/.cottontail-tmp"
bun scripts/patch-macos-plist.ts "$INSTALL_DIR"

if ! codesign --verify --strict "$INSTALL_DIR" >/dev/null 2>&1; then
	codesign --verify --strict --verbose=2 "$INSTALL_DIR"
	echo "[install] ERROR: signature invalid after signing"
	exit 1
fi
echo "[install] seal verified"

# sanity: the nested runtime MUST carry the bundle identity or TCC will
# evaluate AXIsProcessTrusted() against "cottontail-<hash>" and deny every
# grab. Guarded so a missing binary fails LOUDLY (set -e would otherwise
# exit silently inside the command substitution).
INNER_ID=$(codesign -dv "$MACOS_DIR/cottontail" 2>&1 | awk -F= '/^Identifier=/{print $2}') || true
if [[ -z "$INNER_ID" ]]; then
	echo "[install] ERROR: $MACOS_DIR/cottontail missing or unsigned"
	exit 1
fi
if [[ "$INNER_ID" != "dev.shiftshift.app" ]]; then
	echo "[install] ERROR: nested runtime identifier is '$INNER_ID' (expected dev.shiftshift.app)"
	exit 1
fi
echo "[install] runtime identity: $INNER_ID"

echo "[install] launching…"
open "$INSTALL_DIR"

# Remove the stale /Applications copy BEFORE the health gate: two bundles
# with the same id but different signatures confuse LaunchServices, Raycast,
# and TCC — and a grant made against the old signature never matches.
if [[ -d "/Applications/shiftshift.app" ]]; then
	echo "[install] removing stale /Applications/shiftshift.app…"
	rm -rf "/Applications/shiftshift.app" 2>/dev/null || \
		osascript -e 'tell application "Finder" to delete POSIX file "/Applications/shiftshift.app"' >/dev/null 2>&1 || \
		echo "[install] NOTE: could not remove /Applications/shiftshift.app (App Management) — delete it manually"
fi

# Post-boot integrity check: second boots must NOT rewrite the bundle
# (they skip extraction when version.json matches). If the seal broke
# again here, every future rebuild would need a fresh grant — fail loud.
sleep 4
if ! codesign --verify --strict "$INSTALL_DIR" >/dev/null 2>&1; then
	echo "[install] WARNING: seal invalidated by relaunch (bundle rewrote itself?)"
else
	echo "[install] seal intact after relaunch ✓"
fi

# Register as login item so the app is ALWAYS resident — cold start then
# happens invisibly at login instead of on your first double-shift.
# NOTE: must point at the SAME copy we installed (~/Applications) — a login
# item for a stale /Applications copy spawns a SECOND instance that competes
# for the TCC grant and the health port.
echo "[install] adding login item (runs at login, hidden)…"
osascript -e 'tell application "System Events" to delete login items whose path is "/Applications/shiftshift.app"' >/dev/null 2>&1 || true
osascript -e 'tell application "System Events" to make login item at end with properties {path:"'"$INSTALL_DIR"'", hidden:true}' >/dev/null 2>&1 || 	echo "[install] NOTE: login item registration needs Automation consent for System Events"

echo "[install] waiting for health endpoint…"
HEALTH=""
for i in $(seq 1 30); do
	HEALTH=$(curl -s -m 2 http://127.0.0.1:47474/health 2>/dev/null) && [[ -n "$HEALTH" ]] && break
	sleep 1
done
echo "[install] health: ${HEALTH:-UNREACHABLE}"
if echo "$HEALTH" | grep -q '"accessibilityGranted":false'; then
	echo "[install] WARNING: Accessibility not functional YET — one-time grant needed:"
	echo "  System Settings → Privacy & Security → Accessibility → '+' → ~/Applications/shiftshift.app"
	echo "  (the app re-checks live; curl http://127.0.0.1:47474/health to confirm)"
fi

echo "[install] installing shift CLI → ~/.local/bin/shift"
mkdir -p "$HOME/.local/bin"
cp scripts/shift-cli.sh "$HOME/.local/bin/shift"
chmod +x "$HOME/.local/bin/shift"
echo ""
echo "NEXT STEPS:"
echo "  1. System Settings → Privacy & Security → Accessibility"
	echo "  2. '+' → ~/Applications/shiftshift.app"
echo "  3. curl -s http://127.0.0.1:47474/health → accessibilityGranted:true"
