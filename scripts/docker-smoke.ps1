$ErrorActionPreference = "Stop"
$env:JWT_SECRET = "docker-smoke-jwt-secret-at-least-32-characters"
$env:SETTINGS_ENCRYPTION_KEY = "docker-smoke-encryption-key-at-least-32"
$env:PIPELINE_MOCK_MODE = "true"
docker info *> $null
if ($LASTEXITCODE -ne 0) { throw "Docker engine is not running. Start Docker Desktop and retry." }
docker compose build
if ($LASTEXITCODE -ne 0) {
  throw "Docker image build failed"
}
docker compose up -d
if ($LASTEXITCODE -ne 0) {
  throw "Docker Compose startup failed"
}
try {
  $ready = $false
  for ($i = 0; $i -lt 30; $i++) {
    try {
      $response = Invoke-RestMethod -Uri "http://127.0.0.1:6688/healthz" -TimeoutSec 2
      if ($response.status -eq "ok") { $ready = $true; break }
    } catch { Start-Sleep -Seconds 2 }
  }
  if (-not $ready) { throw "Container health check timed out" }
  docker compose exec -T app node -e "if (process.getuid?.() === 0) process.exit(1)"
  if ($LASTEXITCODE -ne 0) {
    throw "Container is running as root"
  }

  docker compose exec -T app python3 -c "import markdown"
  if ($LASTEXITCODE -ne 0) {
    throw "Python markdown dependency is unavailable"
  }

  docker compose exec -T app node -e "require('node:fs').writeFileSync('/app/data/.docker-smoke-persistence', 'ok')"
  if ($LASTEXITCODE -ne 0) {
    throw "Unable to write persistence marker"
  }

  docker compose restart app
  if ($LASTEXITCODE -ne 0) {
    throw "Docker Compose restart failed"
  }

  $readyAfterRestart = $false
  for ($attempt = 1; $attempt -le 30; $attempt++) {
    try {
      $response = Invoke-RestMethod -Uri "http://127.0.0.1:6688/healthz" -TimeoutSec 2
      if ($response.status -eq "ok") {
        $readyAfterRestart = $true
        break
      }
    } catch {
      Start-Sleep -Seconds 1
    }
  }
  if (-not $readyAfterRestart) {
    throw "Container did not become healthy after restart"
  }

  docker compose exec -T app node -e "const fs=require('node:fs'); const p='/app/data/.docker-smoke-persistence'; if(fs.readFileSync(p,'utf8')!=='ok') process.exit(1); fs.unlinkSync(p)"
  if ($LASTEXITCODE -ne 0) {
    throw "Docker persistence verification failed"
  }
} finally {
  docker compose down
}
