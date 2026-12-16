---
"firebase-storage-kit": patch
---

`useStorageManager` now holds its manager in `useState` instead of `useMemo`. React treats a `useMemo` cache as something it may throw away, which would replace the manager and lose its uploads.
