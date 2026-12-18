#!/bin/sh
set -eu
umask 077
export PORT="${PORT:-3000}"
export PUBLIC_HOST="${PUBLIC_ORIGIN#https://}"
export API_HOST="${API_URL#http://}"
export PLUGIN_VERSION="$(cat /srv/web/plugin-version.txt)"
# Constrain deployment values before substituting them into nginx.conf.
test "$PUBLIC_ORIGIN" = "https://$PUBLIC_HOST"
test "$API_URL" = "http://$API_HOST"
case "$PUBLIC_HOST$API_HOST" in *[!a-zA-Z0-9.:_-]*) exit 1 ;; esac
printf '%s\n' "$PUBLIC_HOST" "$API_HOST" | awk '!/^[a-zA-Z0-9][a-zA-Z0-9._-]*(:[0-9]+)?$/ {exit 1} END {if(NR != 2) exit 1}'
case "$PORT" in ""|*[!0-9]*) exit 1 ;; esac
case "$PLUGIN_VERSION" in ""|*[!a-zA-Z0-9.+_-]*) exit 1 ;; esac
envsubst '${PORT} ${PUBLIC_HOST} ${API_HOST} ${PLUGIN_VERSION}' </etc/nginx/mailbridge.template >/tmp/mailbridge.conf
nginx -t -c /tmp/mailbridge.conf
exec nginx -c /tmp/mailbridge.conf -g 'daemon off;'
