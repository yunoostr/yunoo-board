#!/usr/bin/env bash
# Fails unless the app-update.yml in each packaged app (.zip, .exe, .AppImage, .deb) says
# provider: github, the release feed. Needs unzip, 7z and dpkg-deb, as on ubuntu-24.04 runners.
set -euo pipefail

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
status=0
for file in "$@"; do
  file="$(realpath "$file")"
  rm -rf "${work:?}"/*
  case "$file" in
    *.zip) unzip -p "$file" '*/Contents/Resources/app-update.yml' > "$work/app-update.yml" ;;
    *.deb) dpkg-deb --fsys-tarfile "$file" | tar -xO --wildcards '*/resources/app-update.yml' > "$work/app-update.yml" ;;
    *.AppImage)
      chmod +x "$file"
      (cd "$work" && "$file" --appimage-extract resources/app-update.yml > /dev/null)
      mv "$work/squashfs-root/resources/app-update.yml" "$work/app-update.yml"
      ;;
    *.exe)
      7z e -r -y -o"$work" "$file" 'app-*.7z' > /dev/null
      7z e -r -so "$work"/app-*.7z app-update.yml > "$work/app-update.yml"
      ;;
    *)
      echo "::error::$file: not a packaged desktop app"
      exit 1
      ;;
  esac
  if grep -qx 'provider: github' "$work/app-update.yml"; then
    echo "$(basename "$file"): provider: github"
  else
    echo "::error::$(basename "$file") reads its updates from another feed than GitHub:"
    cat "$work/app-update.yml"
    status=1
  fi
done
exit "$status"
