import { jest } from "@jest/globals";
import puppeteer from "puppeteer-core";
import * as index from "../src/index.js";

test("Answers the warm-up event without taking a screenshot", async () => {
  const launch = jest.spyOn(puppeteer, "launch");
  try {
    await expect(index.rawHandler({ warmup: true })).resolves.toEqual({
      warmedUp: true,
    });
    expect(launch).not.toHaveBeenCalled();
  } finally {
    launch.mockRestore();
  }
});

test("Rejects non-get requests", async () => {
  await expect(
    index.rawHandler({
      httpMethod: "POST",
      queryStringParameters: {
        url: "http://localhost:2001/",
      },
    }),
  ).rejects.toThrow(/POST/);
});

test("Rejects get requests without a URL", async () => {
  await expect(
    index.rawHandler({
      httpMethod: "GET",
      queryStringParameters: {},
    }),
  ).rejects.toThrow(/URL/);
});

test("Rejects non-http(s) URLs", async () => {
  await expect(
    index.rawHandler({
      httpMethod: "GET",
      queryStringParameters: {
        url: "ftp://example.com/file.txt",
      },
    }),
  ).rejects.toThrow(/Only http and https URLs are allowed/);
});

test("Returns an error when loading a nonexistant page", async () => {
  await expect(
    index.rawHandler({
      httpMethod: "GET",
      queryStringParameters: {
        url: "http://does-not-exist.example/test-page",
      },
    }),
  ).rejects.toThrow();
});

test("Returns a PNG with the right dimensions when loading a real page", async () => {
  const result = await index.rawHandler({
    httpMethod: "GET",
    queryStringParameters: {
      url: "http://localhost:2001/",
    },
  });
  expect(result.statusCode).toBe(200);
  expect(result.isBase64Encoded).toBe(true);
  const png = Buffer.from(result.body, "base64").toString("binary");
  expect(png.substr(0, 8)).toBe("\u0089PNG\r\n\u001a\n");
});

describe("environment recycling", () => {
  test("Flags resource and broken-session errors as poisoned", () => {
    expect(
      index.isPoisonedError(
        new Error("net::ERR_INSUFFICIENT_RESOURCES at https://example.com/"),
      ),
    ).toBe(true);
    expect(
      index.isPoisonedError(new Error("Tab target session is not defined.")),
    ).toBe(true);
  });

  test("Does not flag ordinary navigation errors as poisoned", () => {
    expect(
      index.isPoisonedError(
        new Error("net::ERR_NAME_NOT_RESOLVED at http://example.invalid/"),
      ),
    ).toBe(false);
  });

  test("Closes the browser when the page fails to load", async () => {
    const realLaunch = puppeteer.launch.bind(puppeteer);
    let launched;
    const spy = jest
      .spyOn(puppeteer, "launch")
      .mockImplementation(async (...args) => {
        launched = await realLaunch(...args);
        return launched;
      });
    try {
      await expect(
        index.rawHandler({
          httpMethod: "GET",
          queryStringParameters: {
            url: "http://does-not-exist.example/test-page",
          },
        }),
      ).rejects.toThrow();
      expect(launched.connected).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });
});
