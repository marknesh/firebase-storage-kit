---
"firebase-storage-kit": patch
---

Never upload a file again after it finished. If a `subscribe` listener threw while being told about a successful upload, the throw was reported as an upload error and retried, so the same file was uploaded twice while the handle still showed `success`. Retries now stop once an upload has succeeded, failed or been canceled, and the Firebase provider rethrows an error from the success callback as an uncaught error instead of passing it to `onError`.
