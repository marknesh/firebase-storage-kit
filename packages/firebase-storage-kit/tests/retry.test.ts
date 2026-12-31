import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";

import {
  computeRetryDelay,
  isRetryableStorageError,
  resolveRetryOptions,
} from "../src/core/retry";
import { StorageManager } from "../src/core/storage-manager";
import {
  createMockProvider,
  delay,
  waitForMicrotasks,
} from "./helpers/mock-provider";
import { createTestFile } from "./helpers/test-file";

const storageError = (code: string, message = code): Error =>
  Object.assign(new Error(message), { code });

describe("retry utilities", () => {
  it("resolveRetryOptions returns defaults when omitted", () => {
    const resolved = resolveRetryOptions();
    expect(resolved?.maxRetries).toBe(3);
    expect(resolved?.initialDelayMs).toBe(1000);
    expect(resolved?.jitter).toBe(true);
  });

  it("resolveRetryOptions returns null when disabled", () => {
    expect(resolveRetryOptions(false)).toBeNull();
  });

  it("classifies Firebase retryable and non-retryable errors", () => {
    const options = resolveRetryOptions();
    expect(
      isRetryableStorageError(
        storageError("storage/retry-limit-exceeded"),
        options
      )
    ).toBe(true);
    expect(
      isRetryableStorageError(storageError("storage/unauthorized"), options)
    ).toBe(false);
    expect(isRetryableStorageError(new Error("network"), options)).toBe(true);
  });

  it("computeRetryDelay respects jitter setting", () => {
    const withJitter = computeRetryDelay(2, {
      initialDelayMs: 1000,
      jitter: true,
      maxDelayMs: 30_000,
      maxRetries: 3,
    });
    const withoutJitter = computeRetryDelay(2, {
      initialDelayMs: 1000,
      jitter: false,
      maxDelayMs: 30_000,
      maxRetries: 3,
    });

    expect(withJitter).toBeGreaterThanOrEqual(1000);
    expect(withJitter).toBeLessThanOrEqual(2000);
    expect(withoutJitter).toBe(2000);
  });
});

describe("upload retries", () => {
  beforeEach(() => {
    mock.restore();
  });

  afterEach(() => {
    mock.restore();
  });

  it("succeeds after transient failures with default retries", async () => {
    const { provider, spies } = createMockProvider({
      uploadBehavior: {
        async: true,
        error: storageError("storage/retry-limit-exceeded"),
        failures: 2,
        type: "failThenSucceed",
      },
    });
    const manager = new StorageManager(provider);
    const handle = manager.uploadFile(createTestFile("photo.jpg"), {
      path: "uploads/photo.jpg",
      retry: { initialDelayMs: 10, jitter: false, maxDelayMs: 10 },
    });

    await waitForMicrotasks();
    await waitForMicrotasks();
    expect(handle.upload.status).toBe("retrying");

    await delay(30);
    await waitForMicrotasks();

    expect(spies.upload).toHaveBeenCalledTimes(3);
    expect(handle.upload.status).toBe("success");
    expect(handle.upload.attempt).toBe(3);
  });

  it("fails immediately on non-retryable errors", async () => {
    const { provider, spies } = createMockProvider({
      uploadBehavior: {
        async: true,
        error: storageError("storage/unauthorized"),
        type: "error",
      },
    });
    const manager = new StorageManager(provider);
    const handle = manager.uploadFile(createTestFile("photo.jpg"), {
      path: "uploads/photo.jpg",
    });

    await waitForMicrotasks();
    await waitForMicrotasks();

    expect(spies.upload).toHaveBeenCalledTimes(1);
    expect(handle.upload.status).toBe("error");
  });

  it("does not retry when retry is false", async () => {
    const { provider, spies } = createMockProvider({
      uploadBehavior: {
        async: true,
        error: storageError("storage/retry-limit-exceeded"),
        type: "error",
      },
    });
    const manager = new StorageManager(provider);
    const handle = manager.uploadFile(createTestFile("photo.jpg"), {
      path: "uploads/photo.jpg",
      retry: false,
    });

    await waitForMicrotasks();
    await waitForMicrotasks();

    expect(spies.upload).toHaveBeenCalledTimes(1);
    expect(handle.upload.status).toBe("error");
  });

  it("emits retry event with attempt metadata", async () => {
    const { provider } = createMockProvider({
      uploadBehavior: {
        async: true,
        error: storageError("storage/unknown"),
        failures: 1,
        type: "failThenSucceed",
      },
    });
    const manager = new StorageManager(provider);
    const onRetry = mock(() => {});
    const handle = manager.uploadFile(createTestFile("photo.jpg"), {
      path: "uploads/photo.jpg",
      retry: { initialDelayMs: 10, jitter: false, maxRetries: 2 },
    });

    handle.on("retry", onRetry);
    await waitForMicrotasks();
    await waitForMicrotasks();

    expect(onRetry).toHaveBeenCalledWith(
      expect.objectContaining({
        attempt: 2,
        delayMs: 10,
        maxAttempts: 3,
      })
    );

    await delay(20);
    await waitForMicrotasks();

    expect(handle.upload.status).toBe("success");
  });

  it("cancel during backoff aborts without final error", async () => {
    const { provider, spies } = createMockProvider({
      uploadBehavior: {
        async: true,
        error: storageError("storage/retry-limit-exceeded"),
        failures: 5,
        type: "failThenSucceed",
      },
    });
    const manager = new StorageManager(provider);
    const onError = mock(() => {});
    const handle = manager.uploadFile(createTestFile("photo.jpg"), {
      path: "uploads/photo.jpg",
      retry: { initialDelayMs: 100, jitter: false },
    });

    handle.on("error", onError);
    await waitForMicrotasks();
    await waitForMicrotasks();

    handle.cancel();
    await delay(150);

    expect(handle.upload.status).toBe("canceled");
    expect(onError).not.toHaveBeenCalled();
    expect(spies.upload).toHaveBeenCalledTimes(1);
  });

  it("pause during backoff delays retry until resume", async () => {
    const { provider, spies } = createMockProvider({
      uploadBehavior: {
        async: true,
        error: storageError("storage/retry-limit-exceeded"),
        failures: 1,
        type: "failThenSucceed",
      },
    });
    const manager = new StorageManager(provider);
    const handle = manager.uploadFile(createTestFile("photo.jpg"), {
      path: "uploads/photo.jpg",
      retry: { initialDelayMs: 50, jitter: false },
    });

    await waitForMicrotasks();
    await waitForMicrotasks();
    expect(handle.upload.status).toBe("retrying");

    handle.pause();
    expect(handle.upload.status).toBe("paused");

    await delay(80);
    expect(spies.upload).toHaveBeenCalledTimes(1);

    handle.resume();
    await delay(20);
    await waitForMicrotasks();

    expect(spies.upload).toHaveBeenCalledTimes(2);
    expect(handle.upload.status).toBe("success");
  });

  it("preserves per-file retry options in batch uploads", async () => {
    const { provider, spies } = createMockProvider({
      uploadBehavior: {
        async: true,
        error: storageError("storage/retry-limit-exceeded"),
        failures: 1,
        type: "failThenSucceed",
      },
    });
    const manager = new StorageManager(provider);
    const file = createTestFile("a.txt");

    const batch = manager.uploadFiles(
      [file],
      () => ({
        path: "uploads/a.txt",
        retry: { initialDelayMs: 10, jitter: false, maxRetries: 1 },
      }),
      { concurrency: 1 }
    );

    await waitForMicrotasks();
    await waitForMicrotasks();
    await delay(20);
    await waitForMicrotasks();

    expect(spies.upload).toHaveBeenCalledTimes(2);
    expect(batch.snapshot().completedCount).toBe(1);
  });

  it("does not upload again when an error arrives after success", async () => {
    // Behaves like a provider that reports a throw from onSuccess as an upload error.
    const { provider, spies } = createMockProvider({
      uploadBehavior: {
        onStart: (_file, options, callbacks) => {
          queueMicrotask(() => {
            try {
              callbacks.onSuccess(`https://example.com/${options.path}`);
            } catch (error) {
              callbacks.onError(
                error instanceof Error ? error : new Error(String(error))
              );
            }
          });
        },
        type: "manual",
      },
    });
    const manager = new StorageManager(provider);
    let listenerHasThrown = false;
    manager.subscribe((state) => {
      if (!listenerHasThrown && state.uploads[0]?.status === "success") {
        listenerHasThrown = true;
        throw new Error("listener failed");
      }
    });
    const onRetry = mock(() => {});

    const handle = manager.uploadFile(createTestFile("photo.jpg"), {
      path: "uploads/photo.jpg",
      retry: { initialDelayMs: 1, jitter: false },
    });
    handle.on("retry", onRetry);

    await waitForMicrotasks();
    await delay(20);
    await waitForMicrotasks();

    expect(listenerHasThrown).toBe(true);
    expect(spies.upload).toHaveBeenCalledTimes(1);
    expect(handle.upload.status).toBe("success");
    expect(onRetry).not.toHaveBeenCalled();
  });

  describe("when the file is stored but its download URL lookup fails", () => {
    const createStoredWithoutURLProvider = (
      lookUpURL: (path: string) => Promise<string>
    ) =>
      createMockProvider({
        getDownloadURL: lookUpURL,
        uploadBehavior: {
          onStart: (file, _options, callbacks) => {
            queueMicrotask(() => {
              callbacks.onProgress(file.size, file.size);
              callbacks.onDownloadURLError(storageError("storage/unknown"));
            });
          },
          type: "manual",
        },
      });

    it("retries only the lookup and keeps the progress", async () => {
      let lookupCount = 0;
      const { provider, spies } = createStoredWithoutURLProvider(
        async (path) => {
          await Promise.resolve();
          lookupCount += 1;
          if (lookupCount === 1) {
            throw storageError("storage/unknown");
          }
          return `https://example.com/${path}`;
        }
      );
      const manager = new StorageManager(provider);
      const handle = manager.uploadFile(createTestFile("photo.jpg"), {
        path: "uploads/photo.jpg",
        retry: { initialDelayMs: 5, jitter: false, maxDelayMs: 5 },
      });
      const progressAfterStored: number[] = [];
      handle.on("statusChange", (upload) => {
        progressAfterStored.push(upload.progress);
      });

      await delay(60);

      expect(spies.upload).toHaveBeenCalledTimes(1);
      expect(spies.getDownloadURL).toHaveBeenCalledTimes(2);
      expect(handle.upload.status).toBe("success");
      expect(handle.upload.downloadURL).toBe(
        "https://example.com/uploads/photo.jpg"
      );
      expect(handle.upload.attempt).toBe(3);
      expect(new Set(progressAfterStored)).toEqual(new Set([100]));
    });

    it("ends as error without uploading again when every lookup fails", async () => {
      const { provider, spies } = createStoredWithoutURLProvider(async () => {
        await Promise.resolve();
        throw storageError("storage/unknown");
      });
      const manager = new StorageManager(provider);
      const handle = manager.uploadFile(createTestFile("photo.jpg"), {
        path: "uploads/photo.jpg",
        retry: { initialDelayMs: 1, jitter: false, maxRetries: 2 },
      });

      await delay(40);

      expect(spies.upload).toHaveBeenCalledTimes(1);
      expect(spies.getDownloadURL).toHaveBeenCalledTimes(2);
      expect(handle.upload.status).toBe("error");
    });

    it("ignores a lookup that finishes after cancel", async () => {
      let lookupFinished = false;
      const { provider, spies } = createStoredWithoutURLProvider(async () => {
        await delay(50);
        lookupFinished = true;
        return "https://example.com/late.jpg";
      });
      const manager = new StorageManager(provider);
      const handle = manager.uploadFile(createTestFile("photo.jpg"), {
        path: "uploads/photo.jpg",
        retry: { initialDelayMs: 1, jitter: false },
      });

      await delay(20);
      expect(spies.getDownloadURL).toHaveBeenCalledTimes(1);
      expect(lookupFinished).toBe(false);
      handle.cancel();
      await delay(60);

      expect(lookupFinished).toBe(true);
      expect(spies.upload).toHaveBeenCalledTimes(1);
      expect(handle.upload.status).toBe("canceled");
      expect(handle.upload.downloadURL).toBeUndefined();
    });
  });
});
