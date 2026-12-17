"use strict";

// One deadline for the whole run. Every wait and every browser call takes
// what is left of it, so a slow or broken site ends with a clear error
// instead of a hang. A run sets it (setTimeLimit); one that does not has
// 120 s from its first look at it, as the clock is read there and not as
// the module loads: the kit's load reads nothing outside it (see
// test/fixtures/pure.js), as makersmcp and MakersMCP-Api load the kit to
// judge a call before any job.
let deadline = null;

function setTimeLimit(ms) {
  deadline = Date.now() + ms;
}

function timeLeft() {
  if (deadline === null) deadline = Date.now() + 120_000;
  return deadline - Date.now();
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A turn of the event loop, which a pass over a page's links takes every
// TURN links, so a signal to stop the run is heard in the middle of it, as
// a page can link any number of addresses: in one pass with no turn, a page
// of 200,000 links held the run's only thread more than 5 s, and a stop
// that came meanwhile was heard only after it, where makersmcp's supervisor
// kills the run a second after it asks it to stop, which leaves the
// browser's profile in the temp folder.
const TURN = 1000;
const turn = () => new Promise((resolve) => setImmediate(resolve));

// A pass whose steps can each take long, as a link judged by thousands of
// rules of robots.txt, also gives the event loop a turn once it has held it
// SLICE_MS since the last turn: turned every TURN links alone, a pass over
// 1,000 links judged by 35,641 rules each held it 3.6 s. pacer() keeps the
// time of the last turn: due() says whether SLICE_MS have gone by since,
// and rest() takes a turn. It reads a clock that only goes forward
// (performance.now()), so the system's clock set back holds no turn off.
const SLICE_MS = 20;
function pacer() {
  let since = performance.now();
  return {
    due: () => performance.now() - since >= SLICE_MS,
    rest: async () => {
      await turn();
      since = performance.now();
    },
  };
}

module.exports = { setTimeLimit, timeLeft, sleep, turn, TURN, SLICE_MS, pacer };
