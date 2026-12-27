"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const loader = require("../src/theme-loader");
const { buildStateBindings, resolveVisualBinding } = require("../src/state-visual-resolver");
loader.init(path.join(__dirname, "..", "src"));
const theme = loader.loadTheme("naiwa", { strict: true });

test("Naiwa exposes all four transparent poses in mini peeks and normal mode", () => {
  const bindings = buildStateBindings(theme);
  const peeks = bindings["mini-peek"].files;
  const normal = new Set([
    ...theme.idleAnimations.map(a => a.file), theme.reactions.clickRight.file, theme.reactions.annoyed.file,
  ]);
  for (const key of ["tea", "garden", "inspect", "heart"]) {
    const name = `naiwa-moment-${key}.png`;
    assert.ok(normal.has(name), `missing normal trigger for ${name}`);
    assert.ok(peeks.includes(name), `missing mini trigger for ${name}`);
    assert.equal(resolveVisualBinding("mini-peek", bindings, {
      pickStateFile: files => files[peeks.indexOf(name)],
    }), name);
    const b = fs.readFileSync(path.join(theme._themeDir, "assets", name));
    assert.equal(b.subarray(1, 4).toString(), "PNG");
    assert.deepEqual([b.readUInt32BE(16), b.readUInt32BE(20), b[25]], [240, 240, 6]);
    const box = theme.fileHitBoxes[name];
    assert.ok(box.x < 120 && box.x + box.w > 120 && box.y + box.h <= 240);
    assert.ok(theme.transitions[name].in > 0 && theme.transitions[name].out > 0);
  }
  assert.ok(theme.states.attention.includes("naiwa-classic-belly-laugh.png"));
  assert.ok(theme.states.error.includes("naiwa-motion-error.png"));
  assert.ok(!normal.has(theme.states.error[0]));
});

test("existing animation overrides still control the reaction and idle slot", () => {
  const custom = loader.loadTheme("naiwa", { strict: true, overrides: {
    reactions: { clickRight: { file: "naiwa-motion-jump.png", durationMs: 2520 } },
    idleAnimations: { "naiwa-motion-patrol.png": { file: "naiwa-motion-reading.png" } },
  } });
  assert.equal(custom.reactions.clickRight.file, "naiwa-motion-jump.png");
  assert.equal(custom.reactions.clickRight.duration, 2520);
  assert.equal(custom.idleAnimations[0].file, "naiwa-motion-reading.png");
});
