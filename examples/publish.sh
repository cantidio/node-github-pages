#!/bin/sh
set +x
set -eu
: "${GH_TOKEN:?Set GH_TOKEN through the deploy job secret store}"
: "${PAGES_TOOLS:?Use an absolute path to the trusted publisher installation}"
: "${PAGES_REPO:?Set PAGES_REPO to owner/site}"

[ "$#" -le 1 ] || { echo "Pass only preview or publish" >&2; exit 1; }

# v3 ignores unknown flags. Check the installed binary before passing a source.
cli="$PAGES_TOOLS/node_modules/github-pages/build/bin/github-pages.js"
case "$(node "$cli" --help)" in
  *--dry-run*--diff*) ;;
  *) echo "Install a reviewed v4 build" >&2; exit 1 ;;
esac

case "${1:-preview}" in
  preview) set -- --dry-run ;;
  publish) set -- ;;
  *) echo "Expected preview or publish" >&2; exit 1 ;;
esac

exec node "$cli" ./dist --repo "$PAGES_REPO" --remote-ref heads/gh-pages \
  --dest guide --json "$@"
