#!/usr/bin/env bash
set -euo pipefail

: "${GITHUB_REPOSITORY:?}" "${RELEASE_TAG:?}"
[[ "$RELEASE_TAG" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
assets=(main.js manifest.json styles.css)
title="Tiny Planner $RELEASE_TAG"

state=$(gh api --paginate "repos/$GITHUB_REPOSITORY/releases" \
  --jq ".[] | select(.tag_name == \"$RELEASE_TAG\") | .draft")
case "$state" in
  '')
    gh release create "$RELEASE_TAG" --repo "$GITHUB_REPOSITORY" --verify-tag \
      --title "$title" --notes-file RELEASE_NOTES.md "${assets[@]}"
    ;;
  true)
    gh release upload "$RELEASE_TAG" --repo "$GITHUB_REPOSITORY" "${assets[@]}" --clobber
    gh release edit "$RELEASE_TAG" --repo "$GITHUB_REPOSITORY" --verify-tag \
      --title "$title" --notes-file RELEASE_NOTES.md --draft=false
    ;;
  false)
    existing=$(mktemp -d)
    trap 'rm -rf "$existing"' EXIT
    patterns=()
    for asset in "${assets[@]}"; do patterns+=(--pattern "$asset"); done
    gh release download "$RELEASE_TAG" --repo "$GITHUB_REPOSITORY" --dir "$existing" "${patterns[@]}"
    for asset in "${assets[@]}"; do
      cmp -s "$asset" "$existing/$asset" || { echo "Published asset differs: $asset" >&2; exit 1; }
    done
    echo "Release $RELEASE_TAG already contains the verified plugin files."
    ;;
  *)
    echo "Multiple releases match $RELEASE_TAG." >&2
    exit 1
    ;;
esac
