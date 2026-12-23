import { describe, expect, it, mock } from "bun:test";

import { UploadHandle } from "../src/core/upload-handle";
import type { UploadItem } from "../src/types/upload";

const createHandle = (upload?: Partial<UploadItem>): UploadHandle => {
  const item: UploadItem = {
    bytesTransferred: 0,
    file: new File(["hello"], "hello.txt"),
    id: "upload-1",
    path: "uploads/hello.txt",
    progress: 0,
    status: "queued",
    totalBytes: 5,
    ...upload,
  };
  return new UploadHandle(
    item,
    mock(() => {})
  );
};

describe("UploadHandle", () => {
  describe("immutable snapshots", () => {
    it("replaces the upload object on each change and leaves old snapshots untouched", () => {
      const handle = createHandle({ status: "uploading" });
      const before = handle.upload;

      handle._reportProgress(2, 5);
      const afterProgress = handle.upload;

      expect(afterProgress).not.toBe(before);
      expect(before.progress).toBe(0);
      expect(afterProgress.progress).toBe(40);

      handle._reportSuccess("https://example.com/file.txt");

      expect(handle.upload).not.toBe(afterProgress);
      expect(afterProgress.status).toBe("uploading");
      expect(handle.upload.status).toBe("success");
    });

    it("keeps the same object when a call changes nothing", () => {
      const handle = createHandle({ status: "uploading" });
      const before = handle.upload;

      // Both are no-ops: not paused, and the status is already "uploading".
      handle.resume();
      handle._setStatus("uploading");

      expect(handle.upload).toBe(before);
    });
  });

  describe("progress", () => {
    it("updates progress and emits progress events", () => {
      const handle = createHandle({ status: "uploading" });
      const onProgress = mock(() => {});

      handle.on("progress", onProgress);
      handle._reportProgress(2, 5);

      expect(handle.upload.bytesTransferred).toBe(2);
      expect(handle.upload.totalBytes).toBe(5);
      expect(handle.upload.progress).toBe(40);
      expect(onProgress).toHaveBeenCalledWith(handle.upload);
    });

    it("keeps progress at 0 when totalBytes is 0", () => {
      const handle = createHandle({ status: "uploading", totalBytes: 0 });

      handle._reportProgress(0, 0);

      expect(handle.upload.progress).toBe(0);
    });
  });

  describe("success", () => {
    it("sets downloadURL, progress, and emits success", () => {
      const handle = createHandle({ status: "uploading" });
      const onSuccess = mock(() => {});

      handle.on("success", onSuccess);
      handle._reportSuccess("https://example.com/file.txt");

      expect(handle.upload.status).toBe("success");
      expect(handle.upload.downloadURL).toBe("https://example.com/file.txt");
      expect(handle.upload.progress).toBe(100);
      expect(onSuccess).toHaveBeenCalledWith(handle.upload);
    });
  });

  describe("error", () => {
    it("sets error and emits error", () => {
      const handle = createHandle({ status: "uploading" });
      const onError = mock(() => {});
      const error = new Error("upload failed");

      handle.on("error", onError);
      handle._reportError(error);

      expect(handle.upload.status).toBe("error");
      expect(handle.upload.error).toBe(error);
      expect(onError).toHaveBeenCalledWith(handle.upload);
    });
  });

  describe("cancel", () => {
    it("calls task.cancel and emits canceled", () => {
      const handle = createHandle({ status: "uploading" });
      const cancel = mock(() => {});
      handle._attachTask({ cancel });
      const onCanceled = mock(() => {});

      handle.on("canceled", onCanceled);
      handle.cancel();

      expect(cancel).toHaveBeenCalled();
      expect(handle.upload.status).toBe("canceled");
      expect(onCanceled).toHaveBeenCalledWith(handle.upload);
    });

    it("uses the control hook without canceling the task twice", () => {
      const handle = createHandle({ status: "uploading" });
      const cancel = mock(() => {});
      const abort = mock(() => {
        cancel();
      });
      handle._attachTask({ cancel });
      handle._registerControlHooks({ abort });

      handle.cancel();

      expect(abort).toHaveBeenCalledTimes(1);
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(handle.upload.status).toBe("canceled");
    });
  });

  describe("pause and resume", () => {
    it("pauses only while uploading", () => {
      const handle = createHandle({ status: "uploading" });
      const pause = mock(() => {});
      const resume = mock(() => {});
      handle._attachTask({ cancel: mock(() => {}), pause, resume });

      handle.pause();
      expect(pause).toHaveBeenCalled();
      expect(handle.upload.status).toBe("paused");

      handle.pause();
      expect(pause).toHaveBeenCalledTimes(1);
    });

    it("resumes only while paused", () => {
      const handle = createHandle({ status: "paused" });
      const resume = mock(() => {});
      handle._attachTask({ cancel: mock(() => {}), resume });

      handle.resume();
      expect(resume).toHaveBeenCalled();
      expect(handle.upload.status).toBe("uploading");

      handle.resume();
      expect(resume).toHaveBeenCalledTimes(1);
    });

    it("stays paused and can resume when progress is reported after pause", () => {
      const handle = createHandle({ status: "uploading" });
      const resume = mock(() => {});
      const statuses: string[] = [];
      handle._attachTask({
        cancel: mock(() => {}),
        pause: mock(() => {}),
        resume,
      });
      handle.on("statusChange", (upload) => {
        statuses.push(upload.status);
      });

      handle.pause();
      handle._reportProgress(2, 5);

      expect(handle.upload.status).toBe("paused");
      expect(handle.upload.bytesTransferred).toBe(2);

      handle.resume();

      expect(resume).toHaveBeenCalledTimes(1);
      expect(statuses).toEqual(["paused", "uploading"]);
    });

    it("does not pause or resume after success", () => {
      const handle = createHandle({ status: "uploading" });
      const pause = mock(() => {});
      const resume = mock(() => {});
      handle._attachTask({ cancel: mock(() => {}), pause, resume });

      handle._reportSuccess("https://example.com/file.txt");
      handle.pause();
      handle.resume();

      expect(pause).not.toHaveBeenCalled();
      expect(resume).not.toHaveBeenCalled();
    });

    it("does not pause or resume after cancel", () => {
      const handle = createHandle({ status: "uploading" });
      const pause = mock(() => {});
      const resume = mock(() => {});
      handle._attachTask({ cancel: mock(() => {}), pause, resume });

      handle.cancel();
      handle.pause();
      handle.resume();

      expect(pause).not.toHaveBeenCalled();
      expect(resume).not.toHaveBeenCalled();
    });
  });

  describe("terminal guard", () => {
    it("ignores late progress and error after success", () => {
      const handle = createHandle({ status: "uploading" });
      const onProgress = mock(() => {});
      const onError = mock(() => {});

      handle.on("progress", onProgress);
      handle.on("error", onError);
      handle._reportSuccess("https://example.com/file.txt");
      handle._reportProgress(1, 5);
      handle._reportError(new Error("late error"));

      expect(onProgress).not.toHaveBeenCalled();
      expect(onError).not.toHaveBeenCalled();
      expect(handle.upload.progress).toBe(100);
      expect(handle.upload.status).toBe("success");
    });
  });
});
