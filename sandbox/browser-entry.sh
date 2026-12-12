#!/bin/sh
socat TCP-LISTEN:9223,fork,reuseaddr TCP:127.0.0.1:9222 &
exec /usr/lib/chromium/chromium "$@"
