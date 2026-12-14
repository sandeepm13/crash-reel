import { startTestServers, type TestServers } from "./packages/shared/src/testing/servers.js";

let servers: TestServers | undefined;

/** Starts mongod + Redis once for the whole run; test files read the URLs from the env. */
export async function setup(): Promise<void> {
  servers = await startTestServers();
  process.env.TEST_MONGODB_URI = servers.mongoUri;
  process.env.TEST_REDIS_URL = servers.redisUrl;
}

export async function teardown(): Promise<void> {
  await servers?.stop();
}
