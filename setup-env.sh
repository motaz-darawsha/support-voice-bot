#!/bin/bash

set -e

cd /home/opencode/projects/voice-bot

if [ ! -f .env.example ]; then
    echo "ERROR: .env.example not found!"
    exit 1
fi

if [ -f .env ]; then
    read -p ".env exists. Overwrite? (y/N): " confirm
    [[ "$confirm" =~ ^[Yy]$ ]] || exit 0
fi

read -rsp "Discord Bot Token: " TOKEN
echo

if [ -z "$TOKEN" ]; then
    echo "Token cannot be empty!"
    exit 1
fi

read -rp "Discord Client ID (optional): " CLIENT_ID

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
