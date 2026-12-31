---
"firebase-storage-kit": patch
---

Never upload a file again when only its download URL lookup fails. The file was already stored, but the failed lookup was treated as a failed upload, so the whole file was sent a second time. Now only the lookup is retried, using the same `retry` options, and `progress` stays where it was. If the lookup keeps failing, the upload still ends as `error`.
