import jestDevServer from "jest-dev-server";

export default async function globalSetup() {
  globalThis.servers = await jestDevServer.setup({
    command: `node test/sampleServer.js`,
    launchTimeout: 50000,
    port: 2001,
  });
}
