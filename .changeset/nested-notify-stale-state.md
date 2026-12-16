---
"firebase-storage-kit": patch
---

`subscribe` listeners now get every state in order, and end on the current one, when a listener changes the state while being notified (for example by calling `clearFinished()`). Before, the listeners after it got the new state and then the old one, and kept the old one, and the listener that made the change also kept the old state if it used it afterwards. A change made inside a listener is now delivered to all listeners once the current round has finished, instead of in the middle of it.
