import { describe, expect, it, mock, spyOn } from "bun:test";

import { StorageManager } from "../src/core/storage-manager";
import type { StorageState } from "../src/types/upload";
import {
  createMockProvider,
  waitForMicrotasks,
  waitForUploadSettled,
} from "./helpers/mock-provider";
import { createTestFile } from "./helpers/test-file";

// Uploads that wait until the test finishes them by path.
const startManualManager = () => {
  const finishers = new Map<string, () => void>();
  const { provider } = createMockProvider({
    uploadBehavior: {
      onStart: (_file, options, callbacks) => {
        finishers.set(options.path, () => {
          callbacks.onSuccess(`https://example.com/${options.path}`);
        });
      },
      type: "manual",
    },
  });
  const manager = new StorageManager(provider);
  const finish = (path: string): void => {
    finishers.get(path)?.();
  };
  return { finish, manager };
};

const byPath = (file: File) => ({ path: file.name });

describe("StorageManager", () => {
  describe("uploadFile", () => {
    it("returns a handle and tracks upload state through success", async () => {
      const { provider } = createMockProvider({
        uploadBehavior: { async: true, type: "success" },
      });
      const manager = new StorageManager(provider);
      const file = createTestFile("photo.jpg", "hello");

      const handle = manager.uploadFile(file, { path: "uploads/photo.jpg" });

      expect(handle.upload.status).toBe("uploading");
      expect(handle.upload.path).toBe("uploads/photo.jpg");
      expect(manager.getState().uploads).toHaveLength(1);
      expect(manager.getState().uploads[0]?.id).toBe(handle.upload.id);
      expect(manager.getState().uploads[0]?.path).toBe("uploads/photo.jpg");

      await waitForUploadSettled();

      expect(handle.upload.status).toBe("success");
      expect(handle.upload.downloadURL).toBe(
        "https://example.com/uploads/photo.jpg"
      );
      expect(handle.upload.progress).toBe(100);
    });
  });

  describe("uploadFiles", () => {
    it("creates a batch linked to child uploads", async () => {
      const { provider } = createMockProvider({
        uploadBehavior: { async: true, type: "success" },
      });
      const manager = new StorageManager(provider);
      const files = [
        createTestFile("a.txt"),
        createTestFile("b.txt"),
        createTestFile("c.txt"),
      ];

      const batch = manager.uploadFiles(
        files,
        (file) => ({ path: `uploads/${file.name}` }),
        { concurrency: 2 }
      );

      expect(manager.getState().batches).toHaveLength(1);
      expect(manager.getState().batches[0]?.id).toBe(batch.id);
      expect(manager.getState().uploads).toHaveLength(3);
      expect(
        manager.getState().uploads.every((u) => u.batchId === batch.id)
      ).toBe(true);
      expect(manager.getState().uploads.map((u) => u.path)).toEqual([
        "uploads/a.txt",
        "uploads/b.txt",
        "uploads/c.txt",
      ]);

      await waitForUploadSettled();

      expect(batch.snapshot().completedCount).toBe(3);
      expect(batch.snapshot().failedCount).toBe(0);
    });
  });

  describe("subscribe", () => {
    it("notifies on changes but not on initial subscribe", async () => {
      const { provider } = createMockProvider({
        uploadBehavior: { async: true, type: "success" },
      });
      const manager = new StorageManager(provider);
      const listener = mock(() => {});

      const unsubscribe = manager.subscribe(listener);
      expect(listener).not.toHaveBeenCalled();

      manager.uploadFile(createTestFile("a.txt"), { path: "uploads/a.txt" });
      expect(listener.mock.calls.length).toBeGreaterThan(0);

      const callsBefore = listener.mock.calls.length;
      unsubscribe();

      manager.uploadFile(createTestFile("b.txt"), { path: "uploads/b.txt" });
      await waitForUploadSettled();

      expect(listener.mock.calls.length).toBe(callsBefore);
    });

    it("notifies once, not twice, when a file in a batch finishes", async () => {
      let finish: ((url: string) => void) | undefined;
      const { provider } = createMockProvider({
        uploadBehavior: {
          onStart: (_file, _options, callbacks) => {
            finish = callbacks.onSuccess;
          },
          type: "manual",
        },
      });
      const manager = new StorageManager(provider);
      manager.uploadFiles([createTestFile("a.txt")], (file) => ({
        path: `uploads/${file.name}`,
      }));
      await waitForMicrotasks();
      const listener = mock(() => {});
      manager.subscribe(listener);

      finish?.("https://example.com/a.txt");

      expect(listener).toHaveBeenCalledTimes(1);
      expect(manager.getState().batches[0]?.completedCount).toBe(1);
    });

    it("passes current state to listeners on each change", async () => {
      const { provider } = createMockProvider({
        uploadBehavior: { async: true, type: "success" },
      });
      const manager = new StorageManager(provider);
      const states: number[] = [];

      manager.subscribe((state) => {
        states.push(state.uploads.length);
      });

      manager.uploadFile(createTestFile("a.txt"), { path: "uploads/a.txt" });
      await waitForUploadSettled();

      expect(states).toContain(1);
      expect(states.at(-1)).toBe(1);
    });

    it("gives every listener each state in order when a listener changes the state", async () => {
      const { finish, manager } = startManualManager();
      manager.uploadFile(createTestFile("a.txt"), { path: "a.txt" });
      await waitForMicrotasks();
      const received = {
        after: [] as StorageState[],
        before: [] as StorageState[],
        clearing: [] as StorageState[],
      };
      manager.subscribe((state) => {
        received.before.push(state);
      });
      manager.subscribe((state) => {
        if (state.uploads.some((u) => u.status === "success")) {
          manager.clearFinished();
        }
        received.clearing.push(state);
      });
      manager.subscribe((state) => {
        received.after.push(state);
      });

      finish("a.txt");

      const current = manager.getState();
      expect(current.uploads).toHaveLength(0);
      for (const states of Object.values(received)) {
        expect(states.map((s) => s.uploads.map((u) => u.status))).toEqual([
          ["success"],
          [],
        ]);
        expect(states.at(-1)).toBe(current);
      }
    });

    it("keeps notifying after a listener throws", () => {
      const { manager } = startManualManager();
      let shouldThrow = true;
      manager.subscribe(() => {
        if (shouldThrow) {
          shouldThrow = false;
          throw new Error("listener failed");
        }
      });
      const counts: number[] = [];
      manager.subscribe((state) => {
        counts.push(state.uploads.length);
      });

      expect(() =>
        manager.uploadFile(createTestFile("a.txt"), { path: "a.txt" })
      ).toThrow("listener failed");
      expect(counts).toEqual([1]);
      manager.uploadFile(createTestFile("b.txt"), { path: "b.txt" });

      expect(counts.at(-1)).toBe(2);
    });

    it("still delivers a change made by a listener when a later listener throws", async () => {
      const { finish, manager } = startManualManager();
      manager.uploadFile(createTestFile("a.txt"), { path: "a.txt" });
      await waitForMicrotasks();
      const recorded: StorageState[] = [];
      manager.subscribe((state) => {
        recorded.push(state);
      });
      manager.subscribe((state) => {
        if (state.uploads.some((u) => u.status === "success")) {
          manager.clearFinished();
        }
      });
      let shouldThrow = true;
      manager.subscribe(() => {
        if (shouldThrow) {
          shouldThrow = false;
          throw new Error("listener failed");
        }
      });

      expect(() => {
        finish("a.txt");
      }).toThrow("listener failed");

      const current = manager.getState();
      expect(current.uploads).toHaveLength(0);
      expect(recorded.at(-1)).toBe(current);
    });

    it("finishes a long chain of listener changes that stops on its own", () => {
      const { manager } = startManualManager();
      const queued = Array.from({ length: 500 }, (_, index) => `${index}.txt`);
      const recorded: StorageState[] = [];
      manager.subscribe((state) => {
        recorded.push(state);
        const next = queued.shift();
        if (next !== undefined) {
          manager.uploadFile(createTestFile(next), { path: next });
        }
      });

      manager.uploadFile(createTestFile("start.txt"), { path: "start.txt" });

      expect(queued).toHaveLength(0);
      expect(manager.getState().uploads).toHaveLength(501);
      expect(recorded.at(-1)).toBe(manager.getState());
    });

    it("throws instead of looping forever when listeners keep changing the state", async () => {
      const { manager } = startManualManager();
      const handle = manager.uploadFile(createTestFile("a.txt"), {
        path: "a.txt",
      });
      await waitForMicrotasks();
      manager.subscribe(() => {
        if (handle.upload.status === "paused") {
          handle.resume();
        } else {
          handle.pause();
        }
      });

      expect(() => {
        handle.pause();
      }).toThrow("subscribe listeners");
    });

    it("rethrows a listener's error instead of the loop error", async () => {
      const { manager } = startManualManager();
      const handle = manager.uploadFile(createTestFile("a.txt"), {
        path: "a.txt",
      });
      await waitForMicrotasks();
      let shouldThrow = true;
      manager.subscribe(() => {
        if (shouldThrow) {
          shouldThrow = false;
          throw new Error("listener failed");
        }
      });
      manager.subscribe(() => {
        if (handle.upload.status === "paused") {
          handle.resume();
        } else {
          handle.pause();
        }
      });

      expect(() => {
        handle.pause();
      }).toThrow("listener failed");
    });
  });

  describe("getState", () => {
    it("returns the same cached reference until the next change", () => {
      const { provider } = createMockProvider({
        uploadBehavior: { type: "manual" },
      });
      const manager = new StorageManager(provider);

      manager.uploadFile(createTestFile("a.txt"), { path: "uploads/a.txt" });

      const first = manager.getState();
      const second = manager.getState();
      expect(first).toBe(second);

      manager.uploadFile(createTestFile("b.txt"), { path: "uploads/b.txt" });

      const third = manager.getState();
      expect(third).not.toBe(first);
      expect(third.uploads).toHaveLength(2);
    });
  });

  describe("clearFinished", () => {
    it("removes finished uploads and batches and keeps running ones", async () => {
      const { finish, manager } = startManualManager();
      manager.uploadFile(createTestFile("done.txt"), { path: "done.txt" });
      manager.uploadFile(createTestFile("running.txt"), {
        path: "running.txt",
      });
      manager.uploadFiles([createTestFile("b1.txt")], byPath);
      const runningBatch = manager.uploadFiles(
        [createTestFile("b2.txt"), createTestFile("b3.txt")],
        byPath
      );
      await waitForMicrotasks();
      finish("done.txt");
      finish("b1.txt");
      finish("b2.txt");
      const listener = mock(() => {});
      manager.subscribe(listener);

      manager.clearFinished();

      const state = manager.getState();
      expect(state.uploads.map((u) => u.path)).toEqual([
        "running.txt",
        "b2.txt",
        "b3.txt",
      ]);
      expect(state.batches.map((b) => b.id)).toEqual([runningBatch.id]);
      expect(listener).toHaveBeenCalledTimes(1);

      manager.clearFinished();
      expect(listener).toHaveBeenCalledTimes(1);
    });
  });

  describe("remove", () => {
    it("removes only finished uploads and batches", async () => {
      const { finish, manager } = startManualManager();
      const done = manager.uploadFile(createTestFile("done.txt"), {
        path: "done.txt",
      });
      const running = manager.uploadFile(createTestFile("running.txt"), {
        path: "running.txt",
      });
      const batch = manager.uploadFiles([createTestFile("b1.txt")], byPath);
      await waitForMicrotasks();
      finish("done.txt");
      finish("b1.txt");

      expect(manager.remove(running.upload.id)).toBe(false);
      expect(manager.remove(batch.uploads[0]?.upload.id ?? "")).toBe(false);
      expect(manager.remove("unknown")).toBe(false);
      expect(manager.getState().uploads).toHaveLength(3);

      expect(manager.remove(done.upload.id)).toBe(true);
      expect(manager.remove(batch.id)).toBe(true);
      expect(manager.getState().uploads.map((u) => u.path)).toEqual([
        "running.txt",
      ]);
      expect(manager.getState().batches).toHaveLength(0);
    });
  });

  describe("downloadStream", () => {
    it("streams bytes and reports cumulative progress as they are consumed", async () => {
      const { provider, spies } = createMockProvider({
        getDownloadURL: async () => {
          await Promise.resolve();
          return "https://cdn.example/large-video.mp4";
        },
        getMetadata: async (path) => {
          await Promise.resolve();
          return {
            contentType: "video/mp4",
            createdAt: new Date("2024-01-01T00:00:00Z"),
            path,
            size: 11,
            updatedAt: new Date("2024-01-02T00:00:00Z"),
          };
        },
      });
      const encoder = new TextEncoder();
      const responseBody = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode("hello "));
          controller.enqueue(encoder.encode("world"));
          controller.close();
        },
      });
      const fetchMock = spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(responseBody, {
          headers: { "content-type": "video/mp4" },
        })
      );
      const manager = new StorageManager(provider);
      const progress: [number, number][] = [];
      const abortController = new AbortController();

      try {
        const result = await manager.downloadStream("videos/large-video.mp4", {
          onProgress: (loaded, total) => {
            progress.push([loaded, total]);
          },
          signal: abortController.signal,
        });

        expect(progress).toEqual([]);
        expect(result.totalBytes).toBe(11);
        expect(result.contentType).toBe("video/mp4");
        expect(
          new TextDecoder().decode(
            await new Response(result.stream).arrayBuffer()
          )
        ).toBe("hello world");
        expect(progress).toEqual([
          [6, 11],
          [11, 11],
        ]);
        expect(spies.getDownloadURL).toHaveBeenCalledWith(
          "videos/large-video.mp4"
        );
        expect(spies.getMetadata).toHaveBeenCalledWith(
          "videos/large-video.mp4"
        );
        expect(fetchMock).toHaveBeenCalledWith(
          "https://cdn.example/large-video.mp4",
          { signal: abortController.signal }
        );
      } finally {
        fetchMock.mockRestore();
      }
    });

    it("rejects unsuccessful download responses", async () => {
      const { provider } = createMockProvider();
      const fetchMock = spyOn(globalThis, "fetch").mockResolvedValue(
        new Response("Forbidden", { status: 403, statusText: "Forbidden" })
      );
      const manager = new StorageManager(provider);

      try {
        let caught: unknown;
        try {
          await manager.downloadStream("private/report.pdf");
        } catch (error) {
          caught = error;
        }
        expect(caught).toEqual(new Error("Download failed with 403 Forbidden"));
      } finally {
        fetchMock.mockRestore();
      }
    });

    it("rejects successful responses without a body", async () => {
      const { provider } = createMockProvider();
      const fetchMock = spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(null)
      );
      const manager = new StorageManager(provider);

      try {
        let caught: unknown;
        try {
          await manager.downloadStream("empty/object");
        } catch (error) {
          caught = error;
        }
        expect(caught).toEqual(
          new Error("Download failed because the response body is empty")
        );
      } finally {
        fetchMock.mockRestore();
      }
    });
  });

  describe("query delegation", () => {
    it("delegates exists to the provider", async () => {
      const { provider, spies } = createMockProvider({
        exists: async (path) => {
          await Promise.resolve();
          return path === "uploads/exists.jpg";
        },
      });
      const manager = new StorageManager(provider);

      expect(await manager.exists("uploads/exists.jpg")).toBe(true);
      expect(await manager.exists("uploads/missing.jpg")).toBe(false);
      expect(spies.exists).toHaveBeenCalledWith("uploads/exists.jpg");
      expect(spies.exists).toHaveBeenCalledWith("uploads/missing.jpg");
    });

    it("delegates delete to the provider", async () => {
      const { provider, spies } = createMockProvider();
      const manager = new StorageManager(provider);

      await manager.delete("uploads/old.jpg");

      expect(spies.delete).toHaveBeenCalledWith("uploads/old.jpg");
    });

    it("delegates getMetadata to the provider", async () => {
      const metadata = {
        contentType: "image/jpeg",
        createdAt: new Date("2024-01-01T00:00:00Z"),
        path: "uploads/photo.jpg",
        size: 2048,
        updatedAt: new Date("2024-01-02T00:00:00Z"),
      };
      const { provider, spies } = createMockProvider({
        getMetadata: async () => {
          await Promise.resolve();
          return metadata;
        },
      });
      const manager = new StorageManager(provider);

      expect(await manager.getMetadata("uploads/photo.jpg")).toEqual(metadata);
      expect(spies.getMetadata).toHaveBeenCalledWith("uploads/photo.jpg");
    });

    it("delegates getDownloadURL to the provider", async () => {
      const { provider, spies } = createMockProvider({
        getDownloadURL: async (path) => {
          await Promise.resolve();
          return `https://cdn.example/${path}`;
        },
      });
      const manager = new StorageManager(provider);

      expect(await manager.getDownloadURL("uploads/photo.jpg")).toBe(
        "https://cdn.example/uploads/photo.jpg"
      );
      expect(spies.getDownloadURL).toHaveBeenCalledWith("uploads/photo.jpg");
    });

    it("delegates list to the provider with options", async () => {
      const listResult = {
        items: [{ name: "photo.jpg", path: "images/photo.jpg" }],
        nextPageToken: "token-2",
        prefixes: ["images/thumbnails/"],
      };
      const { provider, spies } = createMockProvider({
        list: async () => {
          await Promise.resolve();
          return listResult;
        },
      });
      const manager = new StorageManager(provider);

      expect(
        await manager.list("images/", { maxResults: 100, pageToken: "token-1" })
      ).toEqual(listResult);
      expect(spies.list).toHaveBeenCalledWith("images/", {
        maxResults: 100,
        pageToken: "token-1",
      });
    });

    it("delegates listAll to the provider", async () => {
      const listResult = {
        items: [{ name: "photo.jpg", path: "images/photo.jpg" }],
        prefixes: ["images/thumbnails/"],
      };
      const { provider, spies } = createMockProvider({
        listAll: async () => {
          await Promise.resolve();
          return listResult;
        },
      });
      const manager = new StorageManager(provider);

      expect(await manager.listAll("images/")).toEqual(listResult);
      expect(spies.listAll).toHaveBeenCalledWith("images/");
    });

    it("propagates provider errors", async () => {
      const { provider } = createMockProvider({
        exists: async () => {
          await Promise.resolve();
          throw new Error("network failure");
        },
      });
      const manager = new StorageManager(provider);

      let caught: unknown;
      try {
        await manager.exists("uploads/photo.jpg");
      } catch (error) {
        caught = error;
      }
      expect(caught).toEqual(new Error("network failure"));
    });
  });
});
