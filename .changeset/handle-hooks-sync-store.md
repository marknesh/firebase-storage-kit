---
"firebase-storage-kit": patch
---

`useUpload` and `useBatch` now read the handle during render with `useSyncExternalStore`. They no longer show the previous handle's data for one render when the handle changes, and `useBatch` no longer renders twice on mount. `BatchHandle.snapshot()` now returns the same object until the batch changes.
