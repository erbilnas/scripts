#!/usr/bin/env bash
# List repositories for one owner and flag those with no push in N months.
# Uses the gh login already on this machine. Dry-run is the default.
# --archive asks y/N for each flagged repo and archives only on y.
set -euo pipefail

months=12
archive=0
owner=""

usage() {
  printf 'Usage: stale-repos.sh [--months N] [--archive] OWNER\n' >&2
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --months)
      if [[ $# -lt 2 ]]; then
        printf 'Missing value for --months\n' >&2
        exit 2
      fi
      months="$2"
      shift 2
      ;;
    --archive)
      archive=1
      shift
      ;;
    --)
      shift
      break
      ;;
    -*)
      printf 'Unknown option: %s\n' "$1" >&2
      usage
      exit 2
      ;;
    *)
      if [[ -n "$owner" ]]; then
        printf 'Only one owner is expected.\n' >&2
        exit 2
      fi
      owner="$1"
      shift
      ;;
  esac
done

if [[ -z "$owner" ]]; then
  usage
  exit 2
fi

if ! [[ "$months" =~ ^[1-9][0-9]*$ ]]; then
  printf 'Months must be a positive integer.\n' >&2
  exit 2
fi

if ! [[ "$owner" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]*$ ]]; then
  printf 'Owner must be a GitHub login.\n' >&2
  exit 2
fi

if ! command -v gh >/dev/null 2>&1; then
  printf 'gh is not on PATH. Install the GitHub CLI and run gh auth login.\n' >&2
  exit 1
fi

if ! gh auth status >/dev/null 2>&1; then
  printf 'gh is not logged in. Run gh auth login.\n' >&2
  exit 1
fi

# GNU date. The cutoff is "N months ago" in UTC.
cutoff=$(date -u -d "${months} months ago" +%Y-%m-%dT%H:%M:%SZ)

query='query($owner: String!, $cursor: String = null) {
  repositoryOwner(login: $owner) {
    repositories(first: 100, after: $cursor, orderBy: {field: NAME, direction: ASC}) {
      pageInfo { hasNextPage endCursor }
      nodes {
        name
        isArchived
        stargazerCount
        pushedAt
        issues(states: OPEN) { totalCount }
        pullRequests(states: OPEN) { totalCount }
      }
    }
  }
}'

filter='
  .data.repositoryOwner as $owner
  | if $owner == null then error("No repository owner by that login")
    else
      ($owner.repositories.nodes[]
        | ["__ROW__", .name, (.pushedAt // ""), (.isArchived | tostring),
           (.stargazerCount | tostring), (.issues.totalCount | tostring),
           (.pullRequests.totalCount | tostring)]
        | @tsv),
      (["__PAGE__", ($owner.repositories.pageInfo.hasNextPage | tostring),
        ($owner.repositories.pageInfo.endCursor // "")] | @tsv)
    end
'

rows=()
cursor=""
page=0
incomplete=0
# ponytail: 50 pages is 5,000 repos. Raise the cap for a larger owner.
while [[ "$page" -lt 50 ]]; do
  page=$((page + 1))
  args=(api graphql -f query="$query" -f owner="$owner")
  if [[ -n "$cursor" ]]; then
    args+=(-f cursor="$cursor")
  fi
  if ! output=$(gh "${args[@]}" --jq "$filter"); then
    printf 'gh request failed.\n' >&2
    exit 1
  fi
  has_next=false
  next_cursor=""
  while IFS=$'\t' read -r tag a b c d e f; do
    case "$tag" in
      __ROW__)
        rows+=("${a}"$'\t'"${b}"$'\t'"${c}"$'\t'"${d}"$'\t'"${e}"$'\t'"${f}")
        ;;
      __PAGE__)
        has_next="$a"
        next_cursor="$b"
        ;;
    esac
  done <<< "$output"
  if [[ "$has_next" != "true" ]]; then
    break
  fi
  if [[ -z "$next_cursor" ]]; then
    printf 'gh returned another page without a cursor.\n' >&2
    exit 1
  fi
  cursor="$next_cursor"
  if [[ "$page" -eq 50 ]]; then
    incomplete=1
  fi
done

printf 'name\tpushed\tarchived\tstars\tissues\tprs\tstale\n'
stale_names=()
stale_pushed=()
for row in "${rows[@]}"; do
  IFS=$'\t' read -r name pushed archived stars issues prs <<< "$row"
  flag=no
  if [[ "$archived" != "true" ]]; then
    norm=""
    if [[ -n "$pushed" ]]; then
      norm=$(date -u -d "$pushed" +%Y-%m-%dT%H:%M:%SZ 2>/dev/null || true)
    fi
    if [[ -z "$norm" || "$norm" < "$cutoff" ]]; then
      flag=yes
      stale_names+=("$name")
      stale_pushed+=("$pushed")
    fi
  fi
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$name" "$pushed" "$archived" "$stars" "$issues" "$prs" "$flag"
done

count=${#stale_names[@]}
printf '%s repos untouched for %s months\n' "$count" "$months"

if [[ "$archive" -eq 0 ]]; then
  exit 0
fi

if [[ "$incomplete" -eq 1 ]]; then
  printf 'Refusing to archive because the list was cut off at 50 pages.\n' >&2
  exit 1
fi

for i in "${!stale_names[@]}"; do
  name=${stale_names[$i]}
  pushed=${stale_pushed[$i]}
  printf 'Archive %s/%s (last push %s)? [y/N] ' "$owner" "$name" "$pushed" >&2
  answer=n
  if ! IFS= read -r answer; then
    answer=n
  fi
  case "$answer" in
    y|Y)
      gh repo archive "$owner/$name" --yes
      printf 'archived %s/%s\n' "$owner" "$name"
      ;;
    *)
      printf 'skipped %s/%s\n' "$owner" "$name"
      ;;
  esac
done
