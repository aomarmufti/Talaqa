#!/usr/bin/env bash
# Serves the Talaqa demo on http://localhost:8000. The microphone works reliably on localhost.
cd "$(dirname "$0")"
PORT=${PORT:-8000}
( sleep 1; (command -v open >/dev/null && open "http://localhost:$PORT") || (command -v xdg-open >/dev/null && xdg-open "http://localhost:$PORT") ) &
python3 -m http.server "$PORT"
