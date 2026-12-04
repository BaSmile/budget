#!/bin/sh
# Wipe the local dev database (the Worker recreates the tables on the next request).
cd "$(dirname "$0")/.." && rm -rf .wrangler/state && echo "local DB reset — restart npm run dev"
