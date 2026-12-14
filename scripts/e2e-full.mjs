// make e2e: runs the real-stack Playwright test. Starts MongoDB and Redis as local processes if
// needed (no containers), clears the throwaway e2e database and runs the test.
import { spawnSync } from "node:child_process";

const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { stdio: "inherit", shell: true, ...opts });

if (run("node", ["scripts/deps.mjs", "start"]).status !== 0) process.exit(1);
const wipe = `import('mongodb').then(async({MongoClient})=>{const c=await new MongoClient('mongodb://localhost:27017').connect();await c.db('blackbox_e2e').dropDatabase();await c.close()})`;
run("node", ["-e", JSON.stringify(wipe)]);
process.exit(
  run("npx", ["playwright", "test", "-c", "playwright.full.config.ts"], { cwd: "apps/web" }).status ?? 1,
);
