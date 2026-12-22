"use strict";

// The manifests the plugin and extension stores read beside package.json:
// Claude Code's plugin manifest and the Gemini CLI's extension, held to the
// package's name, version and description, and the plugin's other fields to
// plugin.json's; publish.yml checks each against the release tag; and the
// README gives the installs from Claude Code's and Codex's terminals, the
// marketplace first and the plugin from it after. Codex's own manifest is held
// to the package's name and version too, with its links and its pictures.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.join(__dirname, "..");
const read = (name) => JSON.parse(fs.readFileSync(path.join(root, name), "utf8"));

test("Claude Code's plugin manifest and the Gemini CLI's extension carry the package's name, version and description, the plugin the fields of plugin.json, and publish.yml checks both against the release tag", () => {
  const pkg = read("package.json");
  const plugin = read("plugin.json");
  const claude = read(".claude-plugin/plugin.json");
  assert.deepEqual(Object.keys(claude), ["name", "version", "description", "author", "homepage", "repository", "license", "keywords"]);
  assert.deepEqual([claude.name, claude.version, claude.description], [pkg.name, pkg.version, pkg.description]);
  assert.deepEqual([claude.author, claude.repository, claude.license, claude.keywords], [plugin.author, plugin.repository, plugin.license, plugin.keywords]);
  assert.equal(claude.homepage, "https://github.com/MakersMCP/easyscreenshotkit");
  assert.deepEqual(read("gemini-extension.json"), { name: pkg.name, version: pkg.version, description: pkg.description });
  const publish = fs.readFileSync(path.join(root, ".github", "workflows", "publish.yml"), "utf8");
  assert.match(publish, /for file in \.claude-plugin\/marketplace\.json \.claude-plugin\/plugin\.json \.codex-plugin\/plugin\.json plugin\.json gemini-extension\.json; do\n\s+found="\$\(node -p "const m = require\('\.\/\$file'\); \(m\.plugins \? m\.plugins\[0\] : m\)\.version"\)"\n\s+test "\$found" = "\$version"/);
});

// A catalog of Codex plugins shows the links and the pictures its interface
// names, and takes no plugin that lacks them or names a file that is not there.
test("Codex's plugin manifest carries the package's name and version, its links by https, and pictures that are there", () => {
  const pkg = read("package.json");
  const codex = read(".codex-plugin/plugin.json");
  assert.deepEqual([codex.name, codex.version, codex.homepage], [pkg.name, pkg.version, "https://github.com/MakersMCP/easyscreenshotkit"]);
  const shown = codex.interface;
  assert.deepEqual([shown.websiteURL, shown.privacyPolicyURL, shown.termsOfServiceURL], ["https://github.com/MakersMCP/easyscreenshotkit", "https://makersmcp.com/privacy/", "https://makersmcp.com/terms/#the-open-source-tools"]);
  assert.ok(shown.screenshots.length > 0);
  for (const file of [shown.composerIcon, shown.logo, ...shown.screenshots]) {
    assert.match(file, /^\.\//);
    assert.ok(fs.statSync(path.join(root, file)).isFile(), file);
  }
});

test("the README gives the installs from Claude Code's and Codex's terminals, each marketplace with the plugin from it on the line after", () => {
  const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
  for (const pair of [
    "claude plugin marketplace add MakersMCP/easyscreenshotkit\nclaude plugin install easyscreenshotkit@easyscreenshotkit\n",
    "codex plugin marketplace add MakersMCP/easyscreenshotkit\ncodex plugin add easyscreenshotkit@easyscreenshotkit\n",
  ]) assert.ok(readme.includes(`\`\`\`bash\n${pair}\`\`\``), pair);
});

// With --test-force-exit a file's process ends itself before its last
// result has left it at times, in 3 of 150 runs: the exit code told of a
// failure and the report named the file alone, not the test that failed.
test("npm test leaves no result out of its report: it lets each file's process end by itself", () => {
  assert.equal(read("package.json").scripts.test, 'node --test "test/*.test.js"');
});
