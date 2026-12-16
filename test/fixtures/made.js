"use strict";

// Loaded with --require before the kit: the work of each command, takeShots
// for the screenshots, makeDemo for a demo and checkManifest for
// --pwa-check, is not run. What the run would have run it with, the
// address, or the manifest as the check reads it, and the options, is
// written as JSON to the file MADE_LOG names, and the run ends there as a
// run that failed, with exit code 1. So a test sees what the flags and the
// parameters each give a run, with no browser, no ffmpeg and no network.

const fs = require("node:fs");
const shots = require("../../skills/easyscreenshotkit/scripts/lib/shots");
const demo = require("../../skills/easyscreenshotkit/scripts/lib/demo");
const pwa = require("../../skills/easyscreenshotkit/scripts/lib/pwa");

const note = (work, first, options = {}) => {
  const made = { work, first };
  for (const [name, value] of Object.entries(options)) if (typeof value !== "function") made[name] = value;
  fs.writeFileSync(process.env.MADE_LOG, JSON.stringify(made));
  throw new Error("made: the test stops the run before any work");
};
shots.takeShots = async (url, options) => note("takeShots", url, options);
demo.makeDemo = async (url, options) => note("makeDemo", url, options);
pwa.checkManifest = async (target, options) => note("checkManifest", target, options);
