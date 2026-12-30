#!/bin/sh
# How the built image serves its own files. Usage: static-files.sh <base-url>
#  - /assets/* is compressed and cached for good (names carry a content hash)
#  - a missing /assets/ file is a 404, not index.html
#  - index.html is checked for a newer build on every load
set -u
base=$1; fail=0
headers() { wget -S -O /dev/null --header 'Accept-Encoding: gzip' "$1" 2>&1 | tr 'A-Z' 'a-z'; }
check() { if echo "$2" | grep -q "$3"; then echo "ok   $1"; else echo "FAIL $1: wanted '$3'"; echo "$2"; fail=1; fi; }

asset=$(wget -qO- "$base/" | grep -o '/assets/[^"]*\.js' | head -1)
[ -n "$asset" ] || { echo "FAIL index.html names no script"; exit 1; }
h=$(headers "$base$asset")
check "script is compressed" "$h" 'content-encoding: gzip'
check "script is cached for good" "$h" 'cache-control: public, max-age=31536000, immutable'
check "missing script is a 404" "$(headers "$base/assets/no-such-file.js")" ' 404'
check "index.html is always checked" "$(headers "$base/")" 'cache-control: no-cache'
check "a deep link still opens the app" "$(headers "$base/card/1")" ' 200'
exit "$fail"
