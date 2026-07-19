import { execFileSync } from "node:child_process";

const patterns = [
  "WECHAT_APP_SECRET\\s*=\\s*[^\\s<]",
  "VOLCENGINE_API_KEY\\s*=\\s*[^\\s<]",
  "EASYIMAGES_TOKEN\\s*=\\s*[^\\s<]",
  "sk-[A-Za-z0-9_-]{20,}"
];

for (const pattern of patterns) {
  try {
    const output = execFileSync(
      "rg",
      ["-n", "--hidden", "-g", "!node_modules", "-g", "!package-lock.json", pattern, "."],
      { encoding: "utf8" }
    );
    process.stderr.write(output);
    process.exitCode = 1;
  } catch (error) {
    if (error?.status !== 1) throw error;
  }
}

if (!process.exitCode) console.log("Secret scan passed.");
