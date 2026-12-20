#!/usr/bin/env bash
# Lightweight secret scan of every tracked (and staged/untracked, non-ignored) text file.
# Fails when a file contains something that looks like a real credential. It is a safety net, not a
# replacement for a full scanner; rotate and purge history if anything real was ever committed.
#
#   scripts/check-secrets.sh            scan the working tree (what CI runs)
#   scripts/check-secrets.sh --staged   scan only staged files (usable as a pre-commit hook)
#
# Known placeholders (change-me, dev-only, example, <placeholder>, …) are ignored. To allow a deliberate
# false positive append `# secret-scan:allow` to the line.
set -uo pipefail
cd "$(dirname "$0")/.."

if [ "${1:-}" = "--staged" ]; then
  files=$(git diff --cached --name-only --diff-filter=ACMR)
else
  files=$(git ls-files --cached --others --exclude-standard)
fi

# name|extended regex
patterns=(
  'private key block|-----BEGIN ((RSA|EC|DSA|OPENSSH|PGP|ENCRYPTED) )?PRIVATE KEY'
  'AWS access key id|\b(AKIA|ASIA)[0-9A-Z]{16}\b'
  'AWS secret access key|aws_secret_access_key["'"'"' ]*[:=]["'"'"' ]*[A-Za-z0-9/+=]{40}\b'
  'GitHub token|\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b|\bgithub_pat_[A-Za-z0-9_]{50,}\b'
  'Google API key|\bAIza[0-9A-Za-z_-]{35}\b'
  'Slack token|\bxox[abprs]-[0-9A-Za-z-]{10,}\b'
  'Stripe live key|\b(sk|rk)_live_[0-9A-Za-z]{20,}\b'
  'JWT-looking token|\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}\b'
  'credentials in URL|[a-z][a-z0-9+.-]*://[^/[:space:]:@"'"'"'$<{]+:[^/[:space:]@"'"'"'$<{]{6,}@[A-Za-z0-9.-]+\.[a-z]{2,}'
  'FCM / service account|"private_key"[[:space:]]*:[[:space:]]*"-----BEGIN'
)
ignore='change[-_ ]?me|placeholder|dev-only|example|your[-_ ]|replace[-_ ]?me|secret-scan:allow|xxxx|\*\*\*|nova_dev_password|:nova@|:pw@|:p@|:s3cret@|:secret@'

found=0
while IFS= read -r file; do
  [ -f "$file" ] || continue
  case "$file" in
    package-lock.json|*/pubspec.lock|*.png|*.jpg|*.jpeg|*.webp|*.ico|*.ttf|*.otf|*.woff|*.woff2|*.mp4|*.pdf|*.svg|*.snap) continue ;;
    scripts/check-secrets.sh) continue ;;
  esac
  grep -Iq . "$file" 2>/dev/null || continue
  for entry in "${patterns[@]}"; do
    name=${entry%%|*}; regex=${entry#*|}
    hits=$(grep -nEH -- "$regex" "$file" 2>/dev/null | grep -Eiv -- "$ignore")
    if [ -n "$hits" ]; then
      while IFS= read -r hit; do
        echo "✖ possible $name: ${hit%%:*}:$(echo "$hit" | cut -d: -f2) (value hidden)"
      done <<<"$hits"
      found=1
    fi
  done
done <<<"$files"

if [ "$found" -ne 0 ]; then
  echo "Secret scan FAILED – remove the credential (and rotate it) or mark a false positive with '# secret-scan:allow'."
  exit 1
fi
echo "✔ secret scan passed ($(echo "$files" | grep -c .) files)"
