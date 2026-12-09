#!/data/data/com.termux/files/usr/bin/sh
# Create the GitHub repo for this project and push it. Run once, from the repo folder.
# Usage: sh setup-repo.sh [repo-name]
set -e
REPO="${1:-capricore-android}"
[ -d .git ] || git init -b main
git add -A
git commit -m "CapriCore Android: build 1 (main page)" || true
git branch -M main
if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
  gh repo create "$REPO" --private --source=. --remote=origin --push
else
  printf "GitHub username: "; read -r USERNAME
  echo "Create an empty PRIVATE repo named '$REPO' on github.com first, then press Enter."
  read -r _
  git remote remove origin 2>/dev/null || true
  git remote add origin "https://github.com/$USERNAME/$REPO.git"
  git push -u origin main
fi
echo "Pushed. Open the repo's Actions tab: the APK builds automatically."
