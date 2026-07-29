#!/bin/sh
set -eu

ROOT="$(pwd -P)"
TEST_DIR="$(mktemp -d "$ROOT/.backup-rehearsal.XXXXXX")"

cleanup() {
  RESOLVED="$(cd "$TEST_DIR" && pwd -P)"
  case "$RESOLVED" in
    "$ROOT"/.backup-rehearsal.*) rm -rf -- "$RESOLVED" ;;
    *) echo "Refusing unsafe cleanup path: $RESOLVED" >&2; exit 1 ;;
  esac
}
trap cleanup EXIT INT TERM

mkdir -p "$TEST_DIR/source/projects/demo"
printf '%s' 'artifact-ok' > "$TEST_DIR/source/projects/demo/result.txt"
python3 - "$TEST_DIR/source/studio.sqlite" <<'PY'
import sqlite3
import sys

database = sqlite3.connect(sys.argv[1])
database.executescript("CREATE TABLE proof(value TEXT); INSERT INTO proof VALUES ('db-ok');")
database.commit()
database.close()
PY

DATA_PATH="$TEST_DIR/source" BACKUP_DIR="$TEST_DIR/backups" sh scripts/backup.sh
DB_BACKUP="$(find "$TEST_DIR/backups" -name 'studio-*.sqlite' -print -quit)"
FILES_BACKUP="$(find "$TEST_DIR/backups" -name 'projects-*.tar.gz' -print -quit)"
test -n "$DB_BACKUP"
test -n "$FILES_BACKUP"

DATA_PATH="$TEST_DIR/restored" sh scripts/restore.sh "$DB_BACKUP" "$FILES_BACKUP"
test "$(python3 - "$TEST_DIR/restored/studio.sqlite" <<'PY'
import sqlite3
import sys

database = sqlite3.connect(sys.argv[1])
print(database.execute("SELECT value FROM proof").fetchone()[0])
database.close()
PY
)" = "db-ok"
test "$(cat "$TEST_DIR/restored/projects/demo/result.txt")" = "artifact-ok"

echo "Backup and restore rehearsal passed."
