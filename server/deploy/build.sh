#!/usr/bin/env bash
# Build the server locally into server/release/, ready to upload to /var/www/dnd-campaign.
# Usage: deploy/build.sh        (run from anywhere)
#
# The folder holds the compiled app, migrations, guides and production node_modules. No source, no .env.
# node_modules are installed here, not on the server. Native packages (argon2) are platform
# specific, so the target is set explicitly; defaults suit a standard DigitalOcean Ubuntu droplet.
# Override with TARGET_OS / TARGET_CPU / TARGET_LIBC if needed (check on the server: uname -m).
# SKIP_TESTS=1 skips the tests (they need the local database: docker compose up -d).
set -euo pipefail

SERVER_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$SERVER_DIR/release"
TARGET_OS="${TARGET_OS:-linux}"
TARGET_CPU="${TARGET_CPU:-x64}"
TARGET_LIBC="${TARGET_LIBC:-glibc}"

cd "$SERVER_DIR"
echo "==> Checking and building"
npm ci --silent
npm run --silent typecheck
if [ "${SKIP_TESTS:-0}" != "1" ]; then
  echo "==> Running tests"
  npm test --silent
fi
rm -rf dist
npm run --silent build

echo "==> Assembling $OUT for $TARGET_OS/$TARGET_CPU/$TARGET_LIBC"
rm -rf "$OUT"
mkdir "$OUT" "$OUT/bin"
cp -r dist migrations guides package.json package-lock.json "$OUT/"
cp deploy/run-with-env.cjs "$OUT/bin/"
( cd "$OUT" && npm ci --omit=dev --ignore-scripts --silent --os="$TARGET_OS" --cpu="$TARGET_CPU" --libc="$TARGET_LIBC" && rm package-lock.json )

echo "==> Done: $OUT ($(du -sh "$OUT" | cut -f1)). Upload its contents to /var/www/dnd-campaign"
