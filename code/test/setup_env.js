// The handler launches the chrome-headless-shell baked into the lambda image, found through CHROME_EXECUTABLE_PATH.
// In tests, use the matching build the puppeteer dev dependency installs
// (`npx puppeteer browsers install chrome-headless-shell`).
import puppeteer from "puppeteer";

beforeAll(async () => {
  process.env.CHROME_EXECUTABLE_PATH ??= await puppeteer.executablePath({
    headless: "shell",
  });
});
