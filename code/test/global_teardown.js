import jestDevServer from "jest-dev-server";

export default async function globalTeardown() {
  await jestDevServer.teardown(globalThis.servers);
}
