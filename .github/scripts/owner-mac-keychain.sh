#!/usr/bin/env bash
# Gives a release job on the owner's Mac the keychain setup a GitHub macOS runner already has
# (docs/operations/03_release.md#no-macos-runner):
# - a keychain search list and a default keychain. The runner's account never opens a session,
#   so it has no login keychain, and `security cms` (provisioning profile) needs a default one.
#   Under the job's HOME, `security list-keychains -s` and `default-keychain -s` silently do
#   nothing until $HOME/Library/Preferences exists, so the CLI's signing keychain and
#   electron-builder's never reached the search list either;
# - Apple's Developer ID G2 intermediate, without which `security find-identity -v`, which the
#   CLI step and electron-builder use, finds no valid Developer ID Application identity.
# Runs after "Isolate home": the keychain lives in RUNNER_TEMP, its search list in the job's HOME,
# and "Clean the owner's Mac" deletes it with the others.
set -euo pipefail

if [[ "$HOME" != "${RUNNER_TEMP:?}"/* ]]; then
  echo "::error::HOME is not under RUNNER_TEMP: refusing to change the account's keychains."
  exit 1
fi
mkdir -p "$HOME/Library/Preferences"

keychain="$RUNNER_TEMP/yunoo-default.keychain-db"
password="$(openssl rand -hex 16)"
security create-keychain -p "$password" "$keychain"
security set-keychain-settings -lut 21600 "$keychain"
security unlock-keychain -p "$password" "$keychain"
security list-keychains -d user -s "$keychain"
security default-keychain -d user -s "$keychain"
if [[ "$(security default-keychain -d user)" != *"/$(basename "$keychain")\""* ]]; then
  echo "::error::The job's default keychain did not change."
  exit 1
fi

ca="$RUNNER_TEMP/DeveloperIDG2CA.cer"
curl -fsSL --retry 3 -o "$ca" https://www.apple.com/certificateauthority/DeveloperIDG2CA.cer
echo "f16cd3c54c7f83cea4bf1a3e6a0819c8aaa8e4a1528fd144715f350643d2df3a  $ca" | shasum -a 256 -c -
security import "$ca" -k "$keychain"
rm -f "$ca"
