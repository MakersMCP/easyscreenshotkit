"use strict";

// Loaded with --require before the kit: opens process.stdout at once, as a
// run's stdout is open once it has written to it. For a pipe, Node opens
// it as one that does not wait (O_NONBLOCK), so a write to it once it is
// full fails with EAGAIN instead of waiting for the reader, as the last
// words of a run stopped by a signal can meet it.

void process.stdout;
