// Lambda lazily loads container images, fetching each chunk the first time it
// is read, which is pretty slow. Preload important files in parallel to improve
// cold start performance
import { open, readdir, realpath, stat } from "node:fs/promises";
import { join } from "node:path";

const CHUNK_SIZE = 1 << 20;
// Each read uses a libuv threadpool thread, so UV_THREADPOOL_SIZE (set in the
// Dockerfile) bounds how many actually run at once
const CONCURRENCY = 64;

const listFiles = async (path) => {
  let info;
  try {
    info = await stat(path);
  } catch {
    return [];
  }
  if (info.isFile()) {
    // Symlinked names (libfoo.so.1 -> libfoo.so.1.2) resolve to one file
    return [{ path: await realpath(path), size: info.size }];
  }
  if (!info.isDirectory()) {
    return [];
  }
  const entries = await readdir(path);
  const nested = await Promise.all(
    entries.map((e) => listFiles(join(path, e))),
  );
  return nested.flat();
};

export const prefetch = async (paths) => {
  const files = [
    ...new Map(
      (await Promise.all(paths.map(listFiles))).flat().map((f) => [f.path, f]),
    ).values(),
  ];
  const chunks = files.flatMap(({ path, size }) =>
    Array.from({ length: Math.ceil(size / CHUNK_SIZE) }, (_, i) => ({
      path,
      position: i * CHUNK_SIZE,
    })),
  );

  const handles = new Map();
  const handleFor = (path) => {
    if (!handles.has(path)) {
      handles.set(path, open(path, "r"));
    }
    return handles.get(path);
  };

  let next = 0;
  const worker = async () => {
    const buffer = Buffer.allocUnsafe(CHUNK_SIZE);
    while (next < chunks.length) {
      const { path, position } = chunks[next++];
      try {
        const handle = await handleFor(path);
        await handle.read(buffer, 0, CHUNK_SIZE, position);
      } catch {
        // Best effort: whatever isn't prefetched is read on demand later
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  await Promise.all(
    [...handles.values()].map((h) =>
      h.then((handle) => handle.close()).catch(() => {}),
    ),
  );
  return files.reduce((total, { size }) => total + size, 0);
};
