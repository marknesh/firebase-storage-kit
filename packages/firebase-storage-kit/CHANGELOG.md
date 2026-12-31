# firebase-storage-kit

## 1.7.1

### Patch Changes

- [#73](https://github.com/marknesh/firebase-storage-kit/pull/73) [`896ad3a`](https://github.com/marknesh/firebase-storage-kit/commit/896ad3a86b781b3da2784f72833cecef0a0f3c3a) Thanks [@marknesh](https://github.com/marknesh)! - Never upload a file again when only its download URL lookup fails. The file was already stored, but the failed lookup was treated as a failed upload, so the whole file was sent a second time. Now only the lookup is retried, using the same `retry` options, and `progress` stays where it was. If the lookup keeps failing, the upload still ends as `error`.

- [#71](https://github.com/marknesh/firebase-storage-kit/pull/71) [`50025a4`](https://github.com/marknesh/firebase-storage-kit/commit/50025a4c148aba4d922a61bfa71776d15d89850f) Thanks [@marknesh](https://github.com/marknesh)! - Fix uploads hanging after `pause()` and `resume()`. Firebase reports progress once more when an upload pauses, which set the status back to `uploading`, so `resume()` did nothing and the upload never continued. A paused upload now stays `paused` until you resume it. This also fixes `batch.pause()` and `batch.resume()`.

## 1.7.0

### Minor Changes

- [#68](https://github.com/marknesh/firebase-storage-kit/pull/68) [`e24a74e`](https://github.com/marknesh/firebase-storage-kit/commit/e24a74e764481e4e04d2bd39805d3029434a7c4d) Thanks [@marknesh](https://github.com/marknesh)! - Add `StorageManager.clearFinished()` and `StorageManager.remove(id)`. Finished uploads and batches used to stay in `getState()` forever; these remove them so the lists stop growing.

### Patch Changes

- [#64](https://github.com/marknesh/firebase-storage-kit/pull/64) [`ab4e939`](https://github.com/marknesh/firebase-storage-kit/commit/ab4e939ba91382510cf0de4f37b8daa1257f1f8a) Thanks [@marknesh](https://github.com/marknesh)! - `useUpload` and `useBatch` now read the handle during render with `useSyncExternalStore`. They no longer show the previous handle's data for one render when the handle changes, and `useBatch` no longer renders twice on mount. `BatchHandle.snapshot()` now returns the same object until the batch changes.

- [#69](https://github.com/marknesh/firebase-storage-kit/pull/69) [`a6f84a3`](https://github.com/marknesh/firebase-storage-kit/commit/a6f84a352feeb8e86d5d9e57829de5c8b214f0b0) Thanks [@marknesh](https://github.com/marknesh)! - `subscribe` listeners now end on the current state when a listener changes the state while being notified (for example by calling `clearFinished()`). Before, the listeners after it got the new state and then the old one, and kept the old one, and the listener that made the change also kept the old state if it used it afterwards. A change made inside a listener is now delivered to all listeners once the current round has finished, instead of in the middle of it. Several changes made in the same round are delivered together as one state.

  A listener that throws no longer stops the other listeners from being notified: they all still get the state, including any change made during that round, and the first error is rethrown afterwards. Listeners that keep changing the state on every call now throw an error after 10,000 rounds instead of overflowing the stack. If a listener also threw, its error is the one rethrown.

- [#70](https://github.com/marknesh/firebase-storage-kit/pull/70) [`a51e42c`](https://github.com/marknesh/firebase-storage-kit/commit/a51e42c9ba342b2234a6d4c67d5ba071016c2cdb) Thanks [@marknesh](https://github.com/marknesh)! - Never upload a file again after it finished. If a `subscribe` listener threw while being told about a successful upload, the throw was reported as an upload error and retried, so the same file was uploaded twice while the handle still showed `success`. Retries now stop once an upload has succeeded, failed or been canceled, and the Firebase provider rethrows an error from the success callback as an uncaught error instead of passing it to `onError`.

- [#67](https://github.com/marknesh/firebase-storage-kit/pull/67) [`1489225`](https://github.com/marknesh/firebase-storage-kit/commit/1489225997cbd1673e0c8062e2cbb2e61081aa1f) Thanks [@marknesh](https://github.com/marknesh)! - `useStorageManager` now holds its manager in `useState` instead of `useMemo`. React treats a `useMemo` cache as something it may throw away, which would replace the manager and lose its uploads.

## 1.6.4

### Patch Changes

- [#62](https://github.com/marknesh/firebase-storage-kit/pull/62) [`de28a09`](https://github.com/marknesh/firebase-storage-kit/commit/de28a09146fc3c9a8fefa7d1b248f17d6fdb6b2f) Thanks [@marknesh](https://github.com/marknesh)! - Fix `useBatch` not updating when a batch is paused or resumed. A batch now emits `change` whenever one of its files is paused or resumed, whether through `batch.pause()` / `batch.resume()` or by calling `pause()` / `resume()` on a single file, so `batch.on("change", ...)` and `useBatch(batch)` show the new statuses.

- [#60](https://github.com/marknesh/firebase-storage-kit/pull/60) [`8ca4809`](https://github.com/marknesh/firebase-storage-kit/commit/8ca4809262e2954b57feb042b04b27b7148452a4) Thanks [@marknesh](https://github.com/marknesh)! - Fix memoized React components not updating during uploads. `UploadItem` snapshots are now replaced with a new object on every change instead of being mutated in place, so `React.memo`, `useMemo` deps and `prev !== next` checks see progress, status and errors. `batch.snapshot().uploads` returns a new array only when a file in the batch changed.

  `UploadItem` fields are now `readonly`. If you stored `handle.upload` and read it later, read `handle.upload` again, listen to the events, or use the `useUpload(handle)` / `useBatch(batch)` hooks in React to get the latest values.

- [#63](https://github.com/marknesh/firebase-storage-kit/pull/63) [`47c5072`](https://github.com/marknesh/firebase-storage-kit/commit/47c5072e93919c58bd17bd9a82084ae3336ab127) Thanks [@marknesh](https://github.com/marknesh)! - Reduce re-renders from `useStorageState`. Pass a selector, `useStorageState((state) => state.batches.length)`, and the component re-renders only when the selected value changes instead of on every progress update. Use the `isEqual` option when the selector returns a new array or object, and the `manager` option outside a `StorageManagerProvider`. Calls without a selector work as before.

  `useStorageState` also no longer re-subscribes on every render, and the manager now notifies `subscribe` listeners once instead of twice when a file in a batch finishes.

## 1.6.3

### Patch Changes

- [#57](https://github.com/marknesh/firebase-storage-kit/pull/57) [`7ff0220`](https://github.com/marknesh/firebase-storage-kit/commit/7ff022042119db902c703ac1ec5964ee256182b0) Thanks [@marknesh](https://github.com/marknesh)! - Update README streaming download example

## 1.6.2

### Patch Changes

- [#54](https://github.com/marknesh/firebase-storage-kit/pull/54) [`8328472`](https://github.com/marknesh/firebase-storage-kit/commit/83284722d9df7239ff4357cbd52e17b1e6f13a6e) Thanks [@marknesh](https://github.com/marknesh)! - Add `downloadStream()` for progress-aware, cancellable downloads without buffering the entire object in memory.

## 1.6.1

### Patch Changes

- [#52](https://github.com/marknesh/firebase-storage-kit/pull/52) [`f19b4f3`](https://github.com/marknesh/firebase-storage-kit/commit/f19b4f3b948d33597d31c15ac3d2829ca0fd6a21) Thanks [@marknesh](https://github.com/marknesh)! - Add `onConflict` upload strategies for overwriting or failing when a storage path already exists.

## 1.6.0

### Minor Changes

- [#46](https://github.com/marknesh/firebase-storage-kit/pull/46) [`424a4f9`](https://github.com/marknesh/firebase-storage-kit/commit/424a4f9618ea7ffdac93dc0c6464efb039290414) Thanks [@marknesh](https://github.com/marknesh)! - Add `StorageManager.list()` and `StorageManager.listAll()` for listing folders and files at a storage prefix.

- [#47](https://github.com/marknesh/firebase-storage-kit/pull/47) [`b7c5855`](https://github.com/marknesh/firebase-storage-kit/commit/b7c5855127c92dc749766337ced52dba359639f0) Thanks [@marknesh](https://github.com/marknesh)! - Add optional pre-upload validation via `UploadOptions.validate`. Reject files before the provider upload starts using `maxSizeBytes`, `allowedMimeTypes`, `allowedExtensions`, and optional image dimension limits (`maxImageWidth`, `maxImageHeight`). Validation failures surface as `ValidationError` with stable `validation/*` codes on `error.code` (for example `validation/file-too-large`). Export `validateUpload`, `validateUploadSync`, `validateImageDimensions`, `validateImageDimensionLimits`, `readImageDimensions`, `getFileExtension`, `VALIDATION_ERROR_CODES`, and the `ValidationErrorCode` type for standalone use.

- [#46](https://github.com/marknesh/firebase-storage-kit/pull/46) [`424a4f9`](https://github.com/marknesh/firebase-storage-kit/commit/424a4f9618ea7ffdac93dc0c6464efb039290414) Thanks [@marknesh](https://github.com/marknesh)! - Add `UploadItem.attempt` as the preferred name for the 1-based attempt counter (the initial upload is attempt `1`, and each retry increments it). `UploadItem.retryAttempt` is now deprecated but continues to work as an alias that always mirrors `attempt`, so this change is non-breaking. Prefer `upload.attempt` going forward.

## 1.5.0

### Minor Changes

- [#37](https://github.com/marknesh/firebase-storage-kit/pull/37) [`ea99986`](https://github.com/marknesh/firebase-storage-kit/commit/ea99986ed6563136f2bbf7cd9125679ef1160290) Thanks [@marknesh](https://github.com/marknesh)! - Add optional `contentType` to `UploadOptions` for setting Firebase Storage MIME type at upload time.

## 1.4.0

### Minor Changes

- [#32](https://github.com/marknesh/firebase-storage-kit/pull/32) [`b3fcd05`](https://github.com/marknesh/firebase-storage-kit/commit/b3fcd05181bbd735617037ded89791827cac9e74) Thanks [@marknesh](https://github.com/marknesh)! - Add React hooks via `firebase-storage-kit/react`: `useStorageManager`, `useStorageState`, `useUpload`, `useBatch`, and optional `StorageManagerProvider`. React is an optional peer dependency.

## 1.3.0

### Minor Changes

- [#25](https://github.com/marknesh/firebase-storage-kit/pull/25) [`0d797dc`](https://github.com/marknesh/firebase-storage-kit/commit/0d797dc3429eaedb83d40e5ac6b7fc1be41bbc5a) Thanks [@marknesh](https://github.com/marknesh)! - Add optional `customMetadata` to `UploadOptions` for setting Firebase Storage custom metadata at upload time.

## 1.2.1

### Patch Changes

- [#23](https://github.com/marknesh/firebase-storage-kit/pull/23) [`4f01202`](https://github.com/marknesh/firebase-storage-kit/commit/4f01202090b77c93bf36219b66026d0181bd19b8) Thanks [@marknesh](https://github.com/marknesh)! - Add `uploadRetry` event to `BatchHandle`, forwarding child upload retry events with the same `UploadRetryEvent` payload as single-file `UploadHandle` `retry`.

## 1.2.0

### Minor Changes

- [#20](https://github.com/marknesh/firebase-storage-kit/pull/20) [`2f8188c`](https://github.com/marknesh/firebase-storage-kit/commit/2f8188c23b295c671ed0c5233a3df617db7afdf0) Thanks [@marknesh](https://github.com/marknesh)! - Add automatic upload retries with exponential backoff and jitter. Uploads retry transient failures by default (3 retries); pass `retry: false` to disable or customize via `retry: { maxRetries, initialDelayMs, maxDelayMs, jitter, isRetryable }`. Upload handles emit a `retry` event, and upload status now includes `retrying`.

## 1.1.1

### Patch Changes

- [#13](https://github.com/marknesh/firebase-storage-kit/pull/13) [`59abfa2`](https://github.com/marknesh/firebase-storage-kit/commit/59abfa28e47bcac7c3773c59dcf7c54c07998626) Thanks [@marknesh](https://github.com/marknesh)! - Fix batch uploads getting stuck in `uploading` when queued items are canceled. The scheduler now skips non-queued uploads instead of restarting them, and only releases concurrency slots for uploads that were actually started.

## 1.1.0

### Minor Changes

- [#9](https://github.com/marknesh/firebase-storage-kit/pull/9) [`c27fe73`](https://github.com/marknesh/firebase-storage-kit/commit/c27fe737d5d98152e9fe960c6fa7932b4d1efa5f) Thanks [@marknesh](https://github.com/marknesh)! - Simplify setup: `StorageManager` now accepts a `FirebaseStorage` instance from `getStorage()` instead of a `StorageProvider`. Removed the `firebase-storage-kit/firebase` export; import everything from `firebase-storage-kit`.

## 1.0.0

### Major Changes

- [#7](https://github.com/marknesh/firebase-storage-kit/pull/7) [`7ba57fb`](https://github.com/marknesh/firebase-storage-kit/commit/7ba57fb47d84f7424e84fb0d37af7db5b054f8ac) Thanks [@marknesh](https://github.com/marknesh)! - Rename `UploadManager` to `StorageManager` and `UploadState` to `StorageState`. Add `exists`, `getMetadata`, `getDownloadURL`, and `delete` on `StorageManager` and `StorageProvider`.

## 0.0.3

### Patch Changes

- [#2](https://github.com/marknesh/firebase-storage-kit/pull/2) [`f5c6c3d`](https://github.com/marknesh/firebase-storage-kit/commit/f5c6c3d36a0957ecec902ef2a7a3cfd9f1d9b287) Thanks [@marknesh](https://github.com/marknesh)! - added changeset and workflows
