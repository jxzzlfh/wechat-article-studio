#!/bin/sh
# Docker 端到端冒烟测试（Linux / macOS）。Windows 请用 scripts/docker-smoke.ps1。
#
# ⚠️ 注意：本脚本会在【当前 compose 项目】上执行 build / up / restart / down，
#    会短暂停掉并最终销毁正在运行的容器，仅供本地开发与 CI 使用，
#    【不要在生产环境直接运行】。生产验证请用：
#      docker compose ps   # 看 healthy
#      curl http://127.0.0.1:6688/healthz
#
# 校验项：
#   1. 镜像构建与启动成功
#   2. /healthz 在超时内就绪
#   3. app 主进程【非 root 运行】（entrypoint 已用 gosu 降权）
#   4. 容器内 python markdown 可用（排版依赖）
#   5. 以 node 用户可写入数据目录（持久化标记）
#   6. restart 后仍健康，且持久化标记存活
set -eu

export JWT_SECRET="${JWT_SECRET:-docker-smoke-jwt-secret-at-least-32-characters}"
export SETTINGS_ENCRYPTION_KEY="${SETTINGS_ENCRYPTION_KEY:-docker-smoke-encryption-key-at-least-32}"
export PIPELINE_MOCK_MODE="${PIPELINE_MOCK_MODE:-true}"   # 不消耗 LLM/生图额度，不真推送

docker info >/dev/null 2>&1 || { echo "✗ Docker engine 未运行" >&2; exit 1; }

echo "==> build"
docker compose build
echo "==> up -d"
docker compose up -d

cleanup() {
  echo "==> 清理：down"
  docker compose down
}
trap cleanup EXIT

wait_healthy() {
  _n="$1"
  i=0
  while [ "$i" -lt "$_n" ]; do
    if curl -fsS --max-time 2 http://127.0.0.1:6688/healthz >/dev/null 2>&1; then
      return 0
    fi
    i=$((i + 1))
    sleep 2
  done
  return 1
}

echo "==> 等待 /healthz 就绪"
wait_healthy 30 || { echo "✗ 健康检查超时" >&2; exit 1; }

echo "==> 校验 app 主进程非 root 运行"
# 用 argv[0]==node 且 argv[1] 以 index.js 结尾 来识别 app 进程；
# 避免把检测命令自身（argv[0]=sh）或健康检查进程（argv[1]=-e）误判为 app。
docker compose exec -T app sh -c '
  for p in /proc/[0-9]*; do
    cmd=$(cat "$p/cmdline" 2>/dev/null | tr "\0" " ")
    argv0=${cmd%% *}; rest=${cmd#"$argv0" }; argv1=${rest%% *}
    [ "$argv0" = "node" ] || continue
    case "$argv1" in *index.js) ;; *) continue ;; esac
    u=$(awk "/^Uid:/{print \$2}" "$p/status")
    echo "   app 进程 uid=$u"
    [ -n "$u" ] || { echo "✗ 无法读取 app 进程 uid" >&2; exit 2; }
    [ "$u" = "0" ] && { echo "✗ app 以 root 运行" >&2; exit 1; }
    exit 0
  done
  echo "✗ 找不到 app 进程" >&2; exit 2
'

echo "==> 校验 python markdown 可用"
docker compose exec -T --user node app python3 -c "import markdown"

echo "==> 校验 node 用户可写入数据目录"
docker compose exec -T --user node app node -e "require('node:fs').writeFileSync('/app/data/.docker-smoke-persistence', 'ok')"

echo "==> restart 后再次就绪 + 持久化标记存活"
docker compose restart app
wait_healthy 30 || { echo "✗ 重启后未恢复健康" >&2; exit 1; }
docker compose exec -T --user node app node -e "const fs=require('node:fs'); const p='/app/data/.docker-smoke-persistence'; if(fs.readFileSync(p,'utf8')!=='ok') process.exit(1); fs.unlinkSync(p)"

echo "✓ Docker 冒烟测试通过"
