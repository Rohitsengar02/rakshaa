#!/bin/sh
# Render's free plan puts a service to sleep after 15 minutes without inbound traffic, which would
# drop the linked WhatsApp login. Ping our own public URL every 10 minutes to keep it awake.
if [ -n "$RENDER_EXTERNAL_URL" ]; then
  (
    sleep 120
    while true; do
      node -e "fetch(process.env.RENDER_EXTERNAL_URL + '/api/health').catch(() => {})" >/dev/null 2>&1
      sleep 600
    done
  ) &
fi
exec node dist/main
