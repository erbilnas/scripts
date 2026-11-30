#!/usr/bin/env bash
# Drive stale-repos.sh with a fake gh. Dry-run must not archive.
set -euo pipefail

root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
script="$root/scripts/github/stale-repos.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

old=$(date -u -d '400 days ago' +%Y-%m-%dT%H:%M:%SZ)
fresh=$(date -u -d '2 days ago' +%Y-%m-%dT%H:%M:%SZ)
cat > "$tmp/fixture" <<EOF
__ROW__	alpha	${old}	false	3	1	2
__ROW__	beta	${fresh}	false	0	0	0
__ROW__	delta	${old}	false	1	4	5
__ROW__	gamma	${old}	true	8	0	0
__PAGE__	false	
EOF

cat > "$tmp/gh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
printf '%s\n' "$*" >> "${GH_LOG:?}"
if [[ "${1:-}" == "auth" ]]; then
  exit 0
fi
if [[ "${1:-}" == "repo" ]]; then
  printf '%s\n' "$3" >> "${GH_ARCHIVE:?}"
  exit 0
fi
if [[ "${1:-}" == "api" ]]; then
  cat "${GH_FIXTURE:?}"
  exit 0
fi
printf 'unexpected gh command: %s\n' "$*" >&2
exit 1
EOF
chmod +x "$tmp/gh"

export PATH="$tmp:$PATH"
export GH_LOG="$tmp/log"
export GH_ARCHIVE="$tmp/archived"
export GH_FIXTURE="$tmp/fixture"
: > "$GH_LOG"
: > "$GH_ARCHIVE"

fail() {
  printf 'FAIL %s\n' "$1" >&2
  exit 1
}

out=$("$script" octocat)
printf '%s\n' "$out" | awk -F '\t' '$1 == "alpha" && $7 == "yes" { found = 1 } END { exit !found }' || fail "alpha should be stale"
printf '%s\n' "$out" | awk -F '\t' '$1 == "beta" && $7 == "no" { found = 1 } END { exit !found }' || fail "beta should be fresh"
printf '%s\n' "$out" | awk -F '\t' '$1 == "gamma" && $3 == "true" && $7 == "no" { found = 1 } END { exit !found }' || fail "archived repo should not be flagged"
printf '%s\n' "$out" | grep -qx '2 repos untouched for 12 months' || fail "expected 2 stale repos"
if grep -q 'repo archive' "$GH_LOG"; then
  fail "dry-run archived a repo"
fi

: > "$GH_LOG"
: > "$GH_ARCHIVE"
printf 'n\nn\n' | "$script" --archive octocat >/dev/null
if [[ -s "$GH_ARCHIVE" ]]; then
  fail "answering n still archived"
fi

: > "$GH_LOG"
: > "$GH_ARCHIVE"
printf 'y\nn\n' | "$script" --archive octocat >/dev/null
if [[ "$(cat "$GH_ARCHIVE")" != "octocat/alpha" ]]; then
  fail "expected only octocat/alpha to be archived, got $(cat "$GH_ARCHIVE")"
fi

wide=$("$script" --months 1000 octocat)
printf '%s\n' "$wide" | grep -qx '0 repos untouched for 1000 months' || fail "1000 months should flag nothing"

set +e
"$script" --months 0 octocat >/dev/null 2>"$tmp/err"
status=$?
set -e
if [[ "$status" -eq 0 ]]; then
  fail "months 0 should fail"
fi

set +e
"$script" >/dev/null 2>"$tmp/err"
status=$?
set -e
if [[ "$status" -eq 0 ]]; then
  fail "missing owner should fail"
fi

printf 'stale repos ok\n'
