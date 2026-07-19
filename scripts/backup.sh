#!/bin/sh
set -eu
DATA_PATH="${DATA_PATH:-./data}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
STAMP="$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP_DIR"
mkdir -p "$DATA_PATH/projects"
if [ ! -f "$DATA_PATH/studio.sqlite" ]; then
  echo "SQLite database not found: $DATA_PATH/studio.sqlite" >&2
  exit 1
fi
python3 - "$DATA_PATH/studio.sqlite" "$BACKUP_DIR/studio-$STAMP.sqlite" <<'PY'
import sqlite3
import sys

source = sqlite3.connect(sys.argv[1])
destination = sqlite3.connect(sys.argv[2])
try:
    source.backup(destination)
finally:
    destination.close()
    source.close()
PY
tar -czf "$BACKUP_DIR/projects-$STAMP.tar.gz" -C "$DATA_PATH" projects
echo "Backup written to $BACKUP_DIR (*-$STAMP.*)"
