#!/usr/bin/env bash
# Guards the generated tree that reaches the data-update PR.
#
# scan.yml runs it twice: in generate-data after validate:data, and in
# commit-changes after download-artifact. Run it from the repository root.
# GitHub's default shell for run steps is bash --noprofile --norc -eo pipefail.
set -euo pipefail

data_dir="public/data"
shards_dir="$data_dir/plugins"
index="$data_dir/plugins.json"

# GNU basename treats a second operand as the suffix, so a batched
# `find -exec basename {} +` fails on the runner. Strip the dir and the
# extension in sed instead.
shard_ids() { find "$shards_dir" -maxdepth 1 -type f -name '*.json' | sed 's#^.*/##; s#\.json$##' | LC_ALL=C sort; }
index_ids() { jq -r '.[] | .marketplaceId | select(length > 0)' "$index" | LC_ALL=C sort -u; }

# 0. Fail closed when the tree is not there to be checked.
if [ ! -d "$shards_dir" ] || [ ! -f "$index" ]; then
  echo "::error::$shards_dir or $index is missing"
  exit 1
fi

# 1. Every shard belongs to an index entry and every index entry has a shard.
if ! diff <(shard_ids) <(index_ids); then
  echo "::error::plugin shards do not match the marketplaceIds in $index (< only shards, > only index)"
  exit 1
fi

# 2. Tracked files may disappear only under the shard directory.
deleted_outside="$(git ls-files --deleted -- "$data_dir" | grep -v "^$shards_dir/" || true)"
if [ -n "$deleted_outside" ]; then
  echo "::error::tracked files deleted outside $shards_dir/:"
  echo "$deleted_outside"
  exit 1
fi

# 3. One run may delete a few shards, never most of them.
on_main="$(git ls-tree -r --name-only HEAD -- "$shards_dir" | wc -l | tr -d ' ')"
deleted="$(git ls-files --deleted -- "$shards_dir" | wc -l | tr -d ' ')"
budget=$((on_main / 50))
if [ "$budget" -lt 10 ]; then budget=10; fi
if [ "$deleted" -gt "$budget" ]; then
  echo "::error::$deleted shards deleted in one run; the budget is $budget (2% of the $on_main on main)"
  exit 1
fi

echo "verified: $(shard_ids | wc -l | tr -d ' ') shards match the index; $deleted deleted (budget $budget); no other tracked file in $data_dir deleted"
