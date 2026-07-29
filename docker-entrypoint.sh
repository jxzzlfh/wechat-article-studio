#!/bin/sh
# 自愈式入口：容器以 root 启动时，先把数据目录归属对齐到运行用户 node(uid 1000)，
# 再用 gosu 降权执行主进程；若已以非 root 启动则直接执行。
# 这样无论宿主机用谁(含 root)创建了 ./data 里的文件，每次启动都会自动修正，
# 从根本上避免 SQLITE_READONLY / 无限重启。
set -e

DATA_DIR="${DATA_DIR:-/app/data}"
RUN_USER="${RUN_USER:-node}"

if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA_DIR"
  # 归属对齐：sqlite 库、-wal/-shm、projects/ 产物等全部交给 node 用户
  chown -R "$RUN_USER":"$RUN_USER" "$DATA_DIR"
  echo " Entrypoint: fixed ownership of $DATA_DIR -> $RUN_USER, dropping privileges"
  exec gosu "$RUN_USER" "$@"
else
  exec "$@"
fi
