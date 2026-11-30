const puppeteer = require("puppeteer-core");
const chromium = require("@sparticuz/chromium");
const Sentry = require("@sentry/serverless");

if (process.env.SENTRY_DSN) {
  Sentry.AWSLambda.init({
    dsn: process.env.SENTRY_DSN,
    sampleRate: process.env.SENTRY_SAMPLE_RATE
      ? parseFloat(process.env.SENTRY_SAMPLE_RATE)
      : 1.0,
  });
}

chromium.setHeadlessMode = true;

const puppeteerLaunch = async function () {
  if (global.localChromium) {
    return await puppeteer.launch({
      defaultViewport: { width: 1280, height: 720, deviceScaleFactor: 2 },
      channel: "chrome",
      ignoreHTTPSErrors: true,
      headless: "new",
    });
  } else {
    const customArgs = Array.from(chromium.args);
    customArgs.push("--disable-gpu");
    customArgs.push("--disk-cache-size=0");
    customArgs.push("--media-cache-size=0");
    return await puppeteer.launch({
      args: customArgs,
      defaultViewport: { width: 1280, height: 720, deviceScaleFactor: 2 },
      executablePath: await chromium.executablePath(),
      headless: chromium.headless,
      ignoreDefaultArgs: ["--disk-cache-size", "--in-process-gpu"],
      ignoreHTTPSErrors: true,
    });
  }
};

// Errors that mean Chromium (or the environment it runs in) is in a bad state.
// Once one of these happens, every later request in this execution environment
// is likely to fail the same way, so force lambda to recycle the environment.
const POISONED_ERROR_PATTERNS = [
  /ERR_INSUFFICIENT_RESOURCES/,
  /Tab target session is not defined/,
  /Target closed/,
  /Session closed/,
  /Connection closed/,
  /Protocol error/,
  /Failed to launch the browser process/,
  /spawn .*(ENOMEM|EMFILE|EAGAIN)/,
];

let environmentPoisoned = false;

const isPoisonedError = (error) => {
  const message = String((error && error.message) || error);
  return POISONED_ERROR_PATTERNS.some((pattern) => pattern.test(message));
};

const closeBrowser = async (browser) => {
  if (!browser) {
    return;
  }
  const child = browser.process();
  let timer;
  try {
    await Promise.race([
      browser.close(),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("browser.close() timed out")),
          5000,
        );
      }),
    ]);
  } catch (e) {
    console.log("Error closing browser, killing process: " + e);
    environmentPoisoned = true;
    if (child && !child.killed) {
      child.kill("SIGKILL");
    }
  } finally {
    clearTimeout(timer);
  }
};

exports.rawHandler = async (event) => {
  if (event.httpMethod !== "GET") {
    throw new Error(
      `takeScreenshot only accepts GET method, you tried: ${event.httpMethod}`,
    );
  }
  const url = event.queryStringParameters.url;
  if (!url) {
    throw new Error("URL cannot be empty");
  }

  const urlObj = new URL(url);
  if (urlObj.protocol !== "http:" && urlObj.protocol !== "https:") {
    throw new Error(
      `Only http and https URLs are allowed, got: ${urlObj.protocol}`,
    );
  }

  console.log("Screenshotting: " + url);

  let browser;
  let body = "";
  try {
    browser = await puppeteerLaunch();
    const page = await browser.newPage();
    await page.goto(url, { waitUntil: ["domcontentloaded"] });
    // wait for 2 seconds
    await new Promise((r) => setTimeout(r, 2000));
    body = await page.screenshot({
      encoding: "base64",
      fullPage: true,
    });
    console.log("Screenshotting Done! " + url);
  } catch (e) {
    if (isPoisonedError(e)) {
      environmentPoisoned = true;
    }
    throw e;
  } finally {
    await closeBrowser(browser);
  }

  const response = {
    statusCode: 200,
    body: body,
    isBase64Encoded: true,
    headers: { "Content-Type": "image/png" },
  };
  return response;
};

const sentryHandler = Sentry.AWSLambda.wrapHandler(exports.rawHandler);

exports.handler = async (event, context) => {
  try {
    return await sentryHandler(event, context);
  } catch (e) {
    if (environmentPoisoned) {
      console.log("Execution environment is poisoned, exiting to recycle it");
      try {
        await Sentry.flush(2000);
      } catch (flushError) {
        console.log("Error flushing Sentry: " + flushError);
      }
      process.exit(1);
    }
    throw e;
  }
};

exports.isPoisonedError = isPoisonedError;
