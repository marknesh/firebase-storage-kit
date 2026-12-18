---
"firebase-storage-kit": patch
---

`subscribe` listeners now end on the current state when a listener changes the state while being notified (for example by calling `clearFinished()`). Before, the listeners after it got the new state and then the old one, and kept the old one, and the listener that made the change also kept the old state if it used it afterwards. A change made inside a listener is now delivered to all listeners once the current round has finished, instead of in the middle of it. Several changes made in the same round are delivered together as one state.

A listener that throws no longer stops the other listeners from being notified: they all still get the state, including any change made during that round, and the first error is rethrown afterwards. Listeners that keep changing the state on every call now throw an error after 10,000 rounds instead of overflowing the stack. If a listener also threw, its error is the one rethrown.
