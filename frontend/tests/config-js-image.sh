#!/bin/sh
# Runs INSIDE the built frontend image (pipeline job, or docker run locally)
# and checks /config.js twice: nginx started with no deployment config, then
# with CLOISTR_* values set. Both runs use the image's own entrypoint, so the
# same envsubst step that runs in a real pod produces what is checked.
#
# One container, two nginx starts, because the GitLab Kubernetes executor puts
# every service of a job in one pod: two copies of the image as services would
# both bind 8080 on the same address, and the second check would read the first.
set -u
here=$(dirname "$0")

start_nginx() {
  /docker-entrypoint.sh nginx -g 'daemon off;' >/tmp/nginx-start.log 2>&1 &
  pid=$!
  for i in $(seq 1 30); do wget -qO- http://127.0.0.1:8080/config.js >/dev/null 2>&1 && return 0; sleep 1; done
  echo "nginx did not start:"; cat /tmp/nginx-start.log; return 1
}

fail=0

# 1. Bare: whatever the image itself carries, nothing added.
start_nginx || exit 1
sh "$here/config-js.sh" bare http://127.0.0.1:8080 || fail=1
for path in /api/lists /api/ical/x.ics /api/user/import; do
  wget -qO- "http://127.0.0.1:8080$path" 2>&1 | grep -q ' 503 ' || { echo "FAIL $path: an image nobody configured has a backend"; fail=1; }
done
kill "$pid"; wait "$pid" 2>/dev/null

# 2. Configured: the deployment sets every value.
export EXPECT_RELAY_URL=wss://relay.example.test \
       EXPECT_SIGNER_URL=https://signer.example.test \
       EXPECT_BLOSSOM_URL=https://files.example.test \
       EXPECT_DISCOVERY_URL=https://discover.example.test \
       EXPECT_APP_URL=https://tasks.example.test \
       EXPECT_ENVIRONMENT=ci
export CLOISTR_RELAY_URL=$EXPECT_RELAY_URL \
       CLOISTR_SIGNER_URL=$EXPECT_SIGNER_URL \
       CLOISTR_BLOSSOM_URL=$EXPECT_BLOSSOM_URL \
       CLOISTR_DISCOVERY_URL=$EXPECT_DISCOVERY_URL \
       CLOISTR_APP_URL=$EXPECT_APP_URL \
       CLOISTR_ENVIRONMENT=$EXPECT_ENVIRONMENT
# A closed port: a job inside the cluster would otherwise call a real backend.
export TASKS_BACKEND_HOST=127.0.0.1:9
start_nginx || exit 1
sh "$here/config-js.sh" configured http://127.0.0.1:8080 || fail=1

# 3. What the log says about requests, also when the backend does not answer
#    (nothing listens on port 9): route and status, and nothing of the secrets.
before=$(wc -l </tmp/nginx-start.log)
ask() { wget -qO- -U zzbrowser --header 'Referer: http://x/list/1?q=zzbefore' --header 'X-Forwarded-For: 203.0.113.9' "http://127.0.0.1:8080$1" >/dev/null 2>&1; }
ask /api/ical/zzcalendar.ics; ask '/api/zzpath?q=zzquery'; ask '/list/7?q=zzquery'; ask /assets/zzfile.js
sleep 1
tail -n "+$((before + 1))" /tmp/nginx-start.log >/tmp/requests.log
if grep -E 'zz|203\.0\.113|127\.0\.0\.1' /tmp/requests.log; then echo "FAIL the log says too much"; fail=1; fi
for want in 'GET /api/ 502' 'GET (page) ' 'GET /assets/ 404'; do
  grep -qF "$want" /tmp/requests.log || { echo "FAIL no line: $want"; cat /tmp/requests.log; fail=1; }
done
[ "$fail" = 0 ] && echo "PASS the log names routes and nothing else"
kill "$pid"; wait "$pid" 2>/dev/null

exit "$fail"
