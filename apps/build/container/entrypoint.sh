#!/bin/sh
# Cloudflare inspects the build's HTTPS to enforce the list of allowed hosts, so the container has
# to trust its certificate. Then drop root before anything from an upload runs.
set -e
CA=/etc/cloudflare/certs/cloudflare-containers-ca.crt
i=0
while [ ! -f "$CA" ] && [ "$i" -lt 50 ]; do
  sleep 0.1
  i=$((i + 1))
done
if [ -f "$CA" ]; then
  # npm gets the certificate from the server too, so a failure here must not stop the build.
  cp "$CA" /usr/local/share/ca-certificates/cloudflare-containers-ca.crt &&
    update-ca-certificates >/dev/null || echo 'could not add the certificate to the trust store'
fi
exec runuser -u node -- node /app/server.mjs
