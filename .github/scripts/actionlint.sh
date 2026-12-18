#!/usr/bin/env bash
# Runs actionlint on .github/workflows from a pinned release. The archive is checked against the
# sha256 below before it runs, so a changed release cannot reach CI or a developer's machine.
# To bump: set VERSION and copy the four sums below from the release's actionlint_<VERSION>_checksums.txt.
set -euo pipefail

VERSION=1.7.12

case "$(uname -m)" in
  x86_64 | amd64) arch=amd64 ;;
  arm64 | aarch64) arch=arm64 ;;
  *) echo "actionlint: unsupported CPU $(uname -m)" >&2; exit 1 ;;
esac
platform="$(uname -s | tr '[:upper:]' '[:lower:]')_$arch"
case "$platform" in
  darwin_amd64) expected=5b44c3bc2255115c9b69e30efc0fecdf498fdb63c5d58e17084fd5f16324c644 ;;
  darwin_arm64) expected=aba9ced2dee8d27fecca3dc7feb1a7f9a52caefa1eb46f3271ea66b6e0e6953f ;;
  linux_amd64) expected=8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8 ;;
  linux_arm64) expected=325e971b6ba9bfa504672e29be93c24981eeb1c07576d730e9f7c8805afff0c6 ;;
  *) echo "actionlint: unsupported platform $platform" >&2; exit 1 ;;
esac

dir="${XDG_CACHE_HOME:-$HOME/.cache}/yunoo-actionlint/$VERSION-$platform"
bin="$dir/actionlint"
if [[ ! -x "$bin" ]]; then
  mkdir -p "$dir"
  archive="$dir/actionlint.tar.gz"
  curl -fsSL --retry 3 -o "$archive" \
    "https://github.com/rhysd/actionlint/releases/download/v$VERSION/actionlint_${VERSION}_$platform.tar.gz"
  actual="$( (sha256sum "$archive" 2>/dev/null || shasum -a 256 "$archive") | cut -d' ' -f1)"
  if [[ "$actual" != "$expected" ]]; then
    rm -f "$archive"
    echo "actionlint: checksum mismatch for $platform (got $actual)" >&2
    exit 1
  fi
  tar -xzf "$archive" -C "$dir" actionlint
  rm -f "$archive"
fi

# Run from the repository root so the paths in the report are the ones git shows.
cd "$(git rev-parse --show-toplevel)"
exec "$bin" -color "$@"
