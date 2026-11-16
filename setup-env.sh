#!/bin/bash

set -euo pipefail

# Helper to create a local .env from .env.example (never commit .env).
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

if [ ! -f .env.example ]; then
  echo "ERROR: .env.example not found!"
  exit 1
fi

if [ -f .env ]; then
  read -r -p ".env exists. Overwrite? (y/N): " confirm
  [[ "$confirm" =~ ^[Yy]$ ]] || exit 0
fi

read -r -s -p "Discord Bot Token: " TOKEN
echo

if [ -z "$TOKEN" ]; then
  echo "Token cannot be empty!"
  exit 1
fi

read -r -p "Discord Client ID (optional): " CLIENT_ID

cp .env.example .env

python3 - "$TOKEN" "$CLIENT_ID" <<'PY'
import sys
from pathlib import Path

env = Path(".env")
content = env.read_text()

content = content.replace("DISCORD_TOKEN=", f"DISCORD_TOKEN={sys.argv[1]}", 1)
content = content.replace("DISCORD_CLIENT_ID=", f"DISCORD_CLIENT_ID={sys.argv[2]}", 1)

env.write_text(content)
PY

chmod 600 .env

echo "================================"
echo ".env created successfully!"
echo "================================"
