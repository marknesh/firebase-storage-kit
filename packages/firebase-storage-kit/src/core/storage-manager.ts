import type { StorageProvider } from "../providers/provider";
import type {
  DownloadStreamOptions,
  DownloadStreamResult,
} from "../types/download";
import type { ListOptions, StorageListResult } from "../types/list";
import type { FileMetadata } from "../types/metadata";
import type { ProviderUploadTask, UploadOptions } from "../types/provider";
import type { StorageState, UploadItem, UploadStatus } from "../types/upload";
import type { BatchOptions } from "./batch-handle";
import { BatchHandle } from "./batch-handle";
import { CONFLICT_ERROR_CODES, ConflictError } from "./path-conflict";
import {
  computeRetryDelay,
  isRetryableStorageError,
  resolveRetryOptions,
} from "./retry";
import { UploadHandle } from "./upload-handle";
import {
  needsImageDimensionValidation,
  validateImageDimensions,
  validateUploadSync,
} from "./validation";

const finishedStatuses: ReadonlySet<UploadStatus> = new Set([
  "success",
  "error",
  "canceled",
]);

const isFinished = (handle: UploadHandle): boolean =>
  finishedStatuses.has(handle.upload.status);

const isBatchFinished = (batch: BatchHandle): boolean =>
  batch.uploads.every(isFinished);

// Listeners that change the state on every call would otherwise keep notifyChange looping forever.
// Set far above real chains of one-change-per-call listeners, which the old recursive notify
// finished as long as the stack allowed (several thousand calls).
const maxNotifyRounds = 10_000;

/**
 * Manages file uploads and storage queries.
 *
 * You can react in two ways: call `.on(...)` on each {@link UploadHandle} / {@link BatchHandle}, **or** call `subscribe` to get the same lists
 * that {@link StorageManager.getState} returns whenever anything changes (call the returned function to stop listening).
 *
 */
export class StorageManager {
  private readonly provider: StorageProvider;
  private uploadHandles: UploadHandle[] = [];
  private batches: BatchHandle[] = [];
  private readonly changeListeners = new Set<(state: StorageState) => void>();
  private cachedState: StorageState | null = null;
  // True while listeners run. A change made by a listener then waits for the next round, so no
  // listener is called inside another and each ends on the current state.
  private notifying = false;
  private notifyPending = false;
  private readonly uploadOptionsByHandleId = new Map<string, UploadOptions>();

  constructor(provider: StorageProvider) {
    this.provider = provider;
  }

  /** Current `uploads` and `batches` state. */
  getState = (): StorageState => {
    this.cachedState ??= {
      batches: this.batches.map((b) => b.snapshot()),
      uploads: this.uploadHandles.map((h) => h.upload),
    };
    return this.cachedState;
  };

  /** Runs `listener` after each change; returns a function — call it to unsubscribe. */
  subscribe = (listener: (state: StorageState) => void): (() => void) => {
    this.changeListeners.add(listener);
    return () => {
      this.changeListeners.delete(listener);
    };
  };

  /** Returns `true` if the object exists. Returns `false` only for not-found; other errors are thrown. */
  async exists(path: string): Promise<boolean> {
    return await this.provider.exists(path);
  }

  /** Returns metadata for the object at `path`. Throws if the object does not exist. */
  async getMetadata(path: string): Promise<FileMetadata> {
    return await this.provider.getMetadata(path);
  }

  /** Returns a download URL for the object at `path`. */
  async getDownloadURL(path: string): Promise<string> {
    return await this.provider.getDownloadURL(path);
  }

  /**
   * Streams the object at `path` without buffering it in memory.
   *
   * Progress is reported as the returned stream is consumed.
   */
  async downloadStream(
    path: string,
    options: DownloadStreamOptions = {}
  ): Promise<DownloadStreamResult> {
    const [downloadURL, metadata] = await Promise.all([
      this.provider.getDownloadURL(path),
      this.provider.getMetadata(path),
    ]);
    const response = await fetch(downloadURL, { signal: options.signal });

    if (!response.ok) {
      throw new Error(
        `Download failed with ${response.status} ${response.statusText}`.trim()
      );
    }
    if (!response.body) {
      throw new Error("Download failed because the response body is empty");
    }

    let loaded = 0;
    const stream = response.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform: (chunk, controller) => {
          loaded += chunk.byteLength;
          options.onProgress?.(loaded, metadata.size);
          controller.enqueue(chunk);
        },
      })
    );
    const contentType =
      response.headers.get("content-type") ?? metadata.contentType;

    return {
      stream,
      totalBytes: metadata.size,
      ...(contentType === undefined ? {} : { contentType }),
    };
  }

  /** Deletes the object at `path`. */
  async delete(path: string): Promise<void> {
    await this.provider.delete(path);
  }

  /** Lists folders and files at `prefix` with optional pagination. */
  async list(
    prefix: string,
    options?: ListOptions
  ): Promise<StorageListResult> {
    return await this.provider.list(prefix, options);
  }

  /** Lists all folders and files at `prefix` (auto-paginates internally). */
  async listAll(prefix: string): Promise<StorageListResult> {
    return await this.provider.listAll(prefix);
  }

  /** Starts the file upload.`options.path` is the object path in storage (see {@link UploadOptions}).
   *
   * @returns An {@link UploadHandle} to control the upload: `pause`, `resume`, `cancel`, and listen for progress with `.on`.
   */
  uploadFile(file: File, options: UploadOptions): UploadHandle {
    const handle = this.createHandle(file, { path: options.path });
    this.uploadOptionsByHandleId.set(handle.upload.id, options);
    this.uploadHandles.push(handle);
    this.notifyChange();
    this.validateAndStartUpload(handle, options);
    return handle;
  }

  /**
   * Upload several files as one batch. The optional third argument sets how many run at once
   * and what happens when one file fails — see {@link BatchOptions}.
   *
   * `optionsFor` picks storage options per file (same as `uploadFile`); index matches `files` order.
   * If `continueOnError` is `false`, the first failure cancels the other files and the batch fires `error`.
   * If it stays `true` (default), other files keep going; when every file has finished, the batch fires `success`.
   *
   */
  uploadFiles(
    files: File[],
    optionsFor: (file: File, index: number) => UploadOptions,
    batchOptions: BatchOptions = {}
  ): BatchHandle {
    const id = crypto.randomUUID();
    const handles = files.map((file, i) => {
      const options = optionsFor(file, i);
      const handle = this.createHandle(file, {
        batchId: id,
        path: options.path,
      });
      this.uploadOptionsByHandleId.set(handle.upload.id, options);
      return handle;
    });

    this.uploadHandles.push(...handles);

    const batch = new BatchHandle({
      id,
      onChange: () => {
        this.notifyChange();
      },
      options: batchOptions,
      startNext: (handle) => {
        const options = this.uploadOptionsByHandleId.get(handle.upload.id) ?? {
          path: handle.upload.path,
        };
        this.validateAndStartUpload(handle, options);
      },
      uploads: handles,
    });

    this.batches.push(batch);
    this.notifyChange();
    batch._start();
    return batch;
  }

  /**
   * Removes finished uploads and batches from {@link StorageManager.getState}, so the lists don't
   * keep growing. An upload is finished when its status is `success`, `error`, or `canceled`.
   * A batch is removed with its uploads only when every upload in it is finished.
   */
  clearFinished(): void {
    const batchIds = new Set(
      this.batches.filter(isBatchFinished).map((batch) => batch.id)
    );
    this.removeEntries(
      (handle) =>
        handle.upload.batchId === undefined
          ? isFinished(handle)
          : batchIds.has(handle.upload.batchId),
      batchIds
    );
  }

  /**
   * Removes one finished upload or batch (with its uploads) by id. Returns `false` and removes
   * nothing when the id is unknown, still running, or belongs to an upload inside a batch
   * (remove the batch instead).
   */
  remove(id: string): boolean {
    const batch = this.batches.find((b) => b.id === id);
    if (batch !== undefined) {
      if (!isBatchFinished(batch)) {
        return false;
      }
      this.removeEntries(
        (handle) => handle.upload.batchId === id,
        new Set([id])
      );
      return true;
    }

    const upload = this.uploadHandles.find((h) => h.upload.id === id);
    if (
      upload === undefined ||
      upload.upload.batchId !== undefined ||
      !isFinished(upload)
    ) {
      return false;
    }
    this.removeEntries((handle) => handle === upload, new Set());
    return true;
  }

  private createHandle(
    file: File,
    options: { path: string; batchId?: string }
  ): UploadHandle {
    const upload: UploadItem = {
      bytesTransferred: 0,
      file,
      id: crypto.randomUUID(),
      path: options.path,
      progress: 0,
      status: "queued",
      totalBytes: file.size,
      ...(options.batchId === undefined ? {} : { batchId: options.batchId }),
    };
    return new UploadHandle(upload, () => {
      this.notifyChange();
    });
  }

  private validateAndStartUpload(
    handle: UploadHandle,
    options: UploadOptions
  ): void {
    if (options.validate) {
      const syncError = validateUploadSync(
        handle.upload.file,
        options.validate
      );
      if (syncError) {
        queueMicrotask(() => {
          handle._reportError(syncError);
        });
        return;
      }

      if (needsImageDimensionValidation(options.validate)) {
        void this.runImageValidation(handle, options);
        return;
      }
    }

    this.resolveAndStartUpload(handle, options);
  }

  private async runImageValidation(
    handle: UploadHandle,
    options: UploadOptions
  ): Promise<void> {
    const { validate } = options;
    if (!validate) {
      this.resolveAndStartUpload(handle, options);
      return;
    }

    const error = await validateImageDimensions(handle.upload.file, validate);
    if (handle._isTerminated()) {
      return;
    }
    if (error) {
      handle._reportError(error);
      return;
    }
    this.resolveAndStartUpload(handle, options);
  }

  private resolveAndStartUpload(
    handle: UploadHandle,
    options: UploadOptions
  ): void {
    if (options.onConflict !== "fail") {
      this.startUpload(handle, options);
      return;
    }

    void this.runConflictCheck(handle, options);
  }

  private async runConflictCheck(
    handle: UploadHandle,
    options: UploadOptions
  ): Promise<void> {
    let exists: boolean;
    try {
      exists = await this.provider.exists(options.path);
    } catch (error) {
      if (!handle._isTerminated()) {
        handle._reportError(
          error instanceof Error ? error : new Error(String(error))
        );
      }
      return;
    }

    if (handle._isTerminated()) {
      return;
    }

    if (exists) {
      handle._reportError(
        new ConflictError(
          `Object already exists at path "${options.path}"`,
          CONFLICT_ERROR_CODES.pathAlreadyExists,
          options.path
        )
      );
      return;
    }

    this.startUpload(handle, options);
  }

  private startUpload(handle: UploadHandle, options: UploadOptions): void {
    const retryOptions = resolveRetryOptions(options.retry);
    const maxAttempts = retryOptions ? retryOptions.maxRetries + 1 : 1;

    let attempt = 0;
    let retryTimeout: ReturnType<typeof setTimeout> | null = null;
    let currentTask: ProviderUploadTask | null = null;
    let aborted = false;
    let pausedDuringRetry = false;
    let pendingRetryError: Error | null = null;
    // Once the file is stored, later attempts only look up its download URL.
    let fileStored = false;

    const clearRetryTimeout = (): void => {
      if (retryTimeout !== null) {
        clearTimeout(retryTimeout);
        retryTimeout = null;
      }
    };

    const abort = (): void => {
      aborted = true;
      clearRetryTimeout();
      currentTask?.cancel();
      currentTask = null;
      pendingRetryError = null;
    };

    // A finished handle (success, error or canceled) must never start another attempt, even if
    // the provider reports an error after success (e.g. a listener threw inside onSuccess).
    const shouldStop = (): boolean => aborted || handle._isTerminated();

    const retryController = {
      handleFailure: (error: Error): void => {
        currentTask = null;
        if (shouldStop()) {
          return;
        }

        if (
          attempt < maxAttempts &&
          isRetryableStorageError(error, retryOptions)
        ) {
          const delayMs = retryOptions
            ? computeRetryDelay(attempt, retryOptions)
            : 0;
          retryController.scheduleRetry(error, delayMs);
          return;
        }

        handle._reportError(error);
      },
      lookUpDownloadURL: async (): Promise<void> => {
        let downloadURL: string;
        try {
          downloadURL = await this.provider.getDownloadURL(options.path);
        } catch (error) {
          retryController.handleFailure(
            error instanceof Error ? error : new Error(String(error))
          );
          return;
        }
        // Outside the try: a listener that throws here is not a failed lookup.
        handle._reportSuccess(downloadURL);
      },
      runAttempt: (): void => {
        if (shouldStop()) {
          return;
        }

        attempt += 1;
        handle._prepareAttempt(attempt, fileStored);

        if (fileStored) {
          void retryController.lookUpDownloadURL();
          return;
        }

        currentTask = this.provider.upload(handle.upload.file, options, {
          onDownloadURLError: (error) => {
            fileStored = true;
            retryController.handleFailure(error);
          },
          onError: (error) => {
            retryController.handleFailure(error);
          },
          onProgress: (bytesTransferred, totalBytes) => {
            handle._reportProgress(bytesTransferred, totalBytes);
          },
          onSuccess: (downloadURL) => {
            currentTask = null;
            if (aborted) {
              return;
            }
            handle._reportSuccess(downloadURL);
          },
        });
        handle._attachTask(currentTask);
      },
      scheduleRetry: (error: Error, delayMs: number): void => {
        if (shouldStop()) {
          return;
        }

        pendingRetryError = error;
        handle._enterRetryBackoff({
          attempt: attempt + 1,
          delayMs,
          error,
          maxAttempts,
        });

        retryTimeout = setTimeout(() => {
          retryTimeout = null;
          if (shouldStop() || pausedDuringRetry) {
            return;
          }
          pendingRetryError = null;
          retryController.runAttempt();
        }, delayMs);
      },
    };

    handle._registerControlHooks({
      abort,
      pauseDuringRetry: () => {
        pausedDuringRetry = true;
        clearRetryTimeout();
      },
      resumeDuringRetry: () => {
        if (aborted) {
          return;
        }
        pausedDuringRetry = false;
        if (pendingRetryError) {
          retryController.scheduleRetry(pendingRetryError, 0);
        }
      },
    });

    retryController.runAttempt();
  }

  private removeEntries(
    shouldRemove: (handle: UploadHandle) => boolean,
    batchIds: ReadonlySet<string>
  ): void {
    const uploads = this.uploadHandles.filter((h) => !shouldRemove(h));
    const batches = this.batches.filter((b) => !batchIds.has(b.id));
    if (
      uploads.length === this.uploadHandles.length &&
      batches.length === this.batches.length
    ) {
      return;
    }
    for (const handle of this.uploadHandles) {
      if (shouldRemove(handle)) {
        this.uploadOptionsByHandleId.delete(handle.upload.id);
      }
    }
    this.uploadHandles = uploads;
    this.batches = batches;
    this.notifyChange();
  }

  private notifyChange(): void {
    this.cachedState = null;
    if (this.notifying) {
      this.notifyPending = true;
      return;
    }
    this.notifying = true;
    // A throwing listener must not stop the others from getting this round or a pending one,
    // so the first error is held and rethrown once every listener is current.
    let firstError: { error: unknown } | undefined;
    let tooManyRounds = false;
    try {
      let rounds = 0;
      do {
        rounds += 1;
        if (rounds > maxNotifyRounds) {
          tooManyRounds = true;
          break;
        }
        this.notifyPending = false;
        const state = this.getState();
        for (const listener of this.changeListeners) {
          try {
            listener(state);
          } catch (error) {
            firstError ??= { error };
          }
        }
      } while (this.notifyPending);
    } finally {
      this.notifying = false;
      this.notifyPending = false;
    }
    if (firstError) {
      throw firstError.error;
    }
    if (tooManyRounds) {
      throw new Error(
        `StorageManager: subscribe listeners changed the state ${maxNotifyRounds} times in a row. A listener is probably changing the state on every call.`
      );
    }
  }
}
