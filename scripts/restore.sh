#!/bin/sh
set -eu
if [ "$#" -ne 2 ]; then
  echo "Usage: restore.sh <studio.sqlite backup> <projects tar.gz>" >&2
  exit 2
fi
DATA_PATH="${DATA_PATH:-./data}"
mkdir -p "$DATA_PATH"
cp "$1" "$DATA_PATH/studio.sqlite"
rm -rf "$DATA_PATH/projects.restore"
mkdir -p "$DATA_PATH/projects.restore"
tar -xzf "$2" -C "$DATA_PATH/projects.restore"
rm -rf "$DATA_PATH/projects"
mv "$DATA_PATH/projects.restore/projects" "$DATA_PATH/projects"
rm -rf "$DATA_PATH/projects.restore"
echo "Restore complete. Start the application and check /healthz."
