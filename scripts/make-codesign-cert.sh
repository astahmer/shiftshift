#!/usr/bin/env bash
# One-time setup: create a self-signed codesigning certificate and import it
# into the login keychain so every build is signed with a STABLE identity.
#
# Why: ad-hoc signatures change on every rebuild, so macOS treats each build
# as a different app — Accessibility/TCC grants keep getting dropped and
# shiftshift never sticks in the Privacy list. With a stable identity, grants
# survive rebuilds.
set -euo pipefail
cd "$(dirname "$0")"

CN="shiftshift-codesign"
DAYS=3650
PW="shiftshift"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

if security find-identity -v -p codesigning | grep -q "$CN"; then
	echo "[cert] identity '$CN' already exists — nothing to do"
	exit 0
fi

echo "[cert] generating self-signed codesigning certificate ('$CN', $DAYS days)…"
openssl req -newkey rsa:2048 -nodes \
	-keyout "$TMP/key.pem" -x509 -days "$DAYS" \
	-subj "/CN=$CN" \
	-addext "keyUsage=digitalSignature" \
	-addext "extendedKeyUsage=1.3.6.1.5.5.7.3.3" \
	-out "$TMP/cert.pem" 2>/dev/null

openssl pkcs12 -export -out "$TMP/identity.p12" \
	-inkey "$TMP/key.pem" -in "$TMP/cert.pem" \
	-passout pass:"$PW" 2>/dev/null

echo "[cert] importing into login keychain…"
security import "$TMP/identity.p12" \
	-k "$HOME/Library/Keychains/login.keychain-db" \
	-P "$PW" -T /usr/bin/codesign

echo "[cert] marking certificate trusted for code signing…"
security add-trusted-cert -r trustRoot \
	-k "$HOME/Library/Keychains/login.keychain-db" \
	"$TMP/cert.pem"

# Allow codesign to use the key without a per-build GUI prompt.
security set-key-partition-list -S apple-tool:,apple: \
	-k "" "$HOME/Library/Keychains/login.keychain-db" >/dev/null 2>&1 || true

if security find-identity -v -p codesigning | grep -q "$CN"; then
	echo "[cert] done — builds will now be signed as '$CN'"
	echo "[cert] NOTE: re-grant Accessibility once more if you added the old build;"
	echo "[cert]       this grant will persist across future rebuilds."
else
	echo "[cert] ERROR: import failed — check keychain prompts"
	exit 1
fi
