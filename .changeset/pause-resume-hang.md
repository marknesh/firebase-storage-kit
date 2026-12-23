---
"firebase-storage-kit": patch
---

Fix uploads hanging after `pause()` and `resume()`. Firebase reports progress once more when an upload pauses, which set the status back to `uploading`, so `resume()` did nothing and the upload never continued. A paused upload now stays `paused` until you resume it. This also fixes `batch.pause()` and `batch.resume()`.
