---
"firebase-storage-kit": patch
---

`subscribe` listeners no longer end on an old state when an earlier listener changes the state while being notified (for example by calling `clearFinished()`). Before, the listeners after it received the new state and then the old one, and kept the old one.
