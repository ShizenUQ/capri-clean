#!/data/data/com.termux/files/usr/bin/sh
# Unpack the Capri art pack into the app and push it.
# Usage: sh add-art.sh /path/to/capri-1.0.0.tar.gz
set -e
PACK="${1:?usage: sh add-art.sh capri-1.0.0.tar.gz}"
DEST=app/src/main/assets/capri-pack
mkdir -p "$DEST"
tar -xzf "$PACK" -C "$DEST"
[ -f "$DEST/assets/capri/sprites/v1/runtime-sprite-set.json" ] || {
  echo "runtime-sprite-set.json not found under $DEST/assets/capri/sprites/v1/."
  echo "Check how the archive unpacked and tell me its folder layout."; exit 1; }
git add -A
git commit -m "Add Capri art pack"
git push
echo "Pushed. The Actions build now includes Capri."
