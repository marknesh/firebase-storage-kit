---
"firebase-storage-kit": minor
---

Add `StorageManager.clearFinished()` and `StorageManager.remove(id)`. Finished uploads and batches used to stay in `getState()` forever; these remove them so the lists stop growing.
