import puppeteer from "puppeteer-core";
import * as Sentry from "@sentry/aws-serverless";
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { prefetch } from "./prefetch.js";

const LAMBDA_CHROME_ARGS = [
  // Lambda doesn't allow the namespaces chromium's sandbox needs
  "--no-sandbox",
  "--no-zygote",
  // Lambda's seccomp policy rejects prctl(PR_SET_NO_NEW_PRIVS), so chromium's
  // child processes die at startup and the browser never prints its DevTools
  // URL. The Runtime Interface Emulator doesn't enforce this, so it only shows
  // up in real lambda.
  "--single-process",
  // Lambda's /dev/shm is too small for chromium's shared memory, so use /tmp
  "--disable-dev-shm-usage",
  "--disable-gpu",
  "--disk-cache-size=0",
  "--media-cache-size=0",
];

if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    sampleRate: process.env.SENTRY_SAMPLE_RATE
      ? parseFloat(process.env.SENTRY_SAMPLE_RATE)
      : 1.0,
  });
}

// Enumerate absolute paths to files that are worth preloading from ECR
// to avoid timeouts from the first-cold-start fetch penalty
const lambdaPrefetchPaths = () => {
  const list = (dir, include) =>
    readdirSync(dir, { withFileTypes: true })
      .filter(include)
      .map((entry) => join(dir, entry.name));
  return [
    // chromium's top-level files; locales/ and hyphen-data/ are read on demand
    ...list(dirname(process.env.CHROME_EXECUTABLE_PATH), (e) => e.isFile()),
    // libgbm links mesa's gallium driver, which links LLVM: ~140MB
    ...list("/usr/lib64", (e) => /^lib(gallium|LLVM)-.*\.so/.test(e.name)),
    "/usr/lib/fontconfig/cache",
    // Every font family, but only the regular weight of the large CJK fonts
    ...list("/usr/share/fonts", (e) => e.name !== "google-noto-cjk"),
    "/usr/share/fonts/google-noto-cjk/NotoSansCJK-Regular.ttc",
  ];
};

// Started as the module loads, so it overlaps lambda's init phase
const prefetched = process.env.AWS_LAMBDA_FUNCTION_NAME
  ? (async () => {
      const start = Date.now();
      try {
        const bytes = await prefetch(lambdaPrefetchPaths());
        console.log(
          `Prefetched ${Math.round(bytes / 1e6)} MB in ${
            Date.now() - start
          } ms`,
        );
      } catch (e) {
        console.log("Prefetch failed: " + e);
      }
    })()
  : Promise.resolve();

const puppeteerLaunch = async function () {
  if (global.localChromium) {
    return await puppeteer.launch({
      defaultViewport: { width: 1280, height: 720, deviceScaleFactor: 2 },
      channel: "chrome",
      headless: true,
    });
  } else {
    await prefetched;
    // chrome-headless-shell installed in the lambda image (see Dockerfile)
    return await puppeteer.launch({
      args: LAMBDA_CHROME_ARGS,
      defaultViewport: { width: 1280, height: 720, deviceScaleFactor: 2 },
      executablePath: process.env.CHROME_EXECUTABLE_PATH,
      headless: "shell",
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

export const rawHandler = async (event) => {
  // For use from terraform, not API gateway
  if (event.warmup === true) {
    await prefetched;
    return { warmedUp: true };
  }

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

const sentryHandler = Sentry.wrapHandler(rawHandler);

export const handler = async (event, context) => {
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

export { isPoisonedError };
