/**
 * 项目清理独立入口（供手动 / 1Panel 计划任务 / 系统 cron 调用）。
 *
 * 容器内运行：node server/dist/scripts/cleanup.js
 * 宿主机经 docker exec：docker exec wechat-article-studio node server/dist/scripts/cleanup.js
 *
 * 保留天数与开关读环境变量 PROJECT_RETENTION_DAYS / CLEANUP_ENABLED（与进程内清理一致）。
 * 这里**不**实例化 JobQueue（其构造会把运行中的任务误标为失败），删除前的任务摘除
 * 在独立进程内本就无意义，CleanupService 默认即空操作。
 */
import { loadConfig } from "../config.js";
import { StudioDatabase } from "../db/database.js";
import { ProjectService } from "../services/projects.js";
import { CleanupService } from "../services/cleanup.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const db = new StudioDatabase(config.databasePath);
  try {
    const projects = new ProjectService(db, config);
    const cleanup = new CleanupService(db, config, projects);
    const result = await cleanup.runOnce();
    console.log("[cleanup] result:", JSON.stringify(result));
  } finally {
    db.close();
  }
}

main().catch((error) => {
  console.error("[cleanup] 失败:", error);
  process.exit(1);
});
