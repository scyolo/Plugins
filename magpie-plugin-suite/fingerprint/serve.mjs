// 独立运行（开发用）：node serve.mjs [--port 3497] [--config <magpie 配置目录>]
// 不经过 magpie 也能在浏览器里打开界面。
import { startService } from "./lib/server.mjs";

const args = process.argv.slice(2);
const take = (name) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};

const port = take("--port");
const service = await startService({
  port: port === undefined ? undefined : Number(port),
  configDir: take("--config"),
  dataDir: take("--data") || process.env.MAGPIE_SUITE_DATA_DIR,
  standalone: true,
  log: (level, message) => console.log(`[magpie-suite] ${level}: ${message}`),
});

console.log(`[magpie-suite] open ${service.url}`);
