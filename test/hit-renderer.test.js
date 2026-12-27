"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const HIT_RENDERER = path.join(__dirname, "..", "src", "hit-renderer.js");
const SOURCE = fs.readFileSync(HIT_RENDERER, "utf8").replace(/\r\n/g, "\n");

class FakeArea {
  constructor() {
    this.style = {};
    this.classList = {
      _set: new Set(),
      add: (c) => this.classList._set.add(c),
      remove: (c) => this.classList._set.delete(c),
    };
    this.offsetWidth = 200;
    this.listeners = new Map();
  }
  addEventListener(event, cb) { this.listeners.set(event, cb); }
  setPointerCapture() {}
}

function createHarness({ isMac = false, sendState = {} } = {}) {
  const apiCalls = [];
  const apiHandlers = {};
  const area = new FakeArea();

  const fakeDocument = {
    getElementById(id) { return id === "hit-area" ? area : null; },
    addEventListener(event, cb) {
      if (!fakeDocument._listeners) fakeDocument._listeners = new Map();
      fakeDocument._listeners.set(event, cb);
    },
    _dispatch(event, payload) {
      const cb = fakeDocument._listeners && fakeDocument._listeners.get(event);
      if (cb) cb(payload);
    },
  };

  const timers = [];
  let timerId = 0;
  const context = {
    document: fakeDocument,
    window: {
      hitPlatform: { isMac, platform: isMac ? "darwin" : "win32" },
      hitThemeConfig: { reactions: {
        double: { file: "flail.svg", duration: 3500 },
        annoyed: { file: "annoyed.svg", duration: 3500 },
        clickLeft: { file: "left.svg", duration: 2500 },
        clickRight: { file: "right.svg", duration: 2500 },
      } },
      hitAPI: {
        onThemeConfig: (cb) => { apiHandlers.themeConfig = cb; },
        pointerBoundary: inside => apiCalls.push(["pointerBoundary", inside]),
        dragLock: (v) => apiCalls.push(["dragLock", v]),
        dragMove: () => apiCalls.push(["dragMove"]),
        dragEnd: () => apiCalls.push(["dragEnd"]),
        showContextMenu: () => apiCalls.push(["showContextMenu"]),
        focusTerminal: () => apiCalls.push(["focusTerminal"]),
        exitMiniMode: () => apiCalls.push(["exitMiniMode"]),
        showDashboard: () => apiCalls.push(["showDashboard"]),
        revealSessionHud: () => apiCalls.push(["revealSessionHud"]),
        startDragReaction: (direction) => apiCalls.push(["startDragReaction", direction]),
        endDragReaction: () => apiCalls.push(["endDragReaction"]),
        playClickReaction: (svg, d) => apiCalls.push(["playClickReaction", svg, d]),
        onStateSync: (cb) => { apiHandlers.stateSync = cb; },
        onCancelReaction: (cb) => { apiHandlers.cancelReaction = cb; },
      },
      addEventListener: () => {},
    },
    setTimeout: (cb, ms) => {
      const t = { id: ++timerId, cb, ms, cleared: false };
      timers.push(t);
      return t;
    },
    clearTimeout: (t) => { if (t) t.cleared = true; },
    requestAnimationFrame: (cb) => context.setTimeout(cb, 16),
    cancelAnimationFrame: (t) => context.clearTimeout(t),
    console: { warn() {} },
  };
  context.globalThis = context;

  vm.runInNewContext(SOURCE, context);

  // Apply initial state if provided
  if (apiHandlers.stateSync && Object.keys(sendState).length) {
    apiHandlers.stateSync(sendState);
  } else if (apiHandlers.stateSync) {
    // Default: idle, non-mini, non-DND
    apiHandlers.stateSync({ currentState: "idle", miniMode: false, dndEnabled: false });
  }

  function pointerup({ button = 0, ctrlKey = false, metaKey = false, clientX = 100 } = {}) {
    fakeDocument._dispatch("pointerup", { button, ctrlKey, metaKey, clientX });
  }

  function pointerdown({ button = 0, pointerId = 1, clientX = 100, clientY = 100 } = {}) {
    const cb = area.listeners.get("pointerdown");
    if (cb) cb({ button, pointerId, clientX, clientY });
  }

  function pointermove({ clientX = 100, clientY = 100 } = {}) {
    fakeDocument._dispatch("pointermove", { clientX, clientY });
  }

  function fireTimer(predicate) {
    const t = timers.find((x) => !x.cleared && predicate(x));
    if (!t) return false;
    t.cleared = true;
    t.cb();
    return true;
  }

  return { apiCalls, apiHandlers, pointerdown, pointermove, pointerup, fireTimer, timers, area, context };
}

describe("hit-renderer input layer", () => {
  it("notifies main when the mouse enters and leaves a mini pet, without generating taps", () => {
    const h = createHarness({ sendState: { miniMode: true, currentState: "mini-idle" } });
    h.area.listeners.get("pointerenter")();
    h.area.listeners.get("pointerleave")?.();
    assert.deepStrictEqual(h.apiCalls, [["pointerBoundary", true], ["pointerBoundary", false]]);
    h.apiHandlers.stateSync({ dndEnabled: true });
    h.area.listeners.get("pointerenter")();
    assert.equal(h.apiCalls.length, 2);
  });

  it("Naiwa separates two, three and four taps and never shows an error for affection", () => {
    const theme = require("../themes/naiwa/theme.json");
    for (const [x, count, files] of [
      [40, 2, ["naiwa-motion-click-left.png"]],
      [160, 2, ["naiwa-moment-heart.png"]],
      [160, 3, ["naiwa-moment-inspect.png"]],
      [40, 4, ["naiwa-classic-belly-laugh.png", "naiwa-motion-jump.png"]],
    ]) {
      for (const sample of [0.05, 0.95]) {
        const h = createHarness();
        h.context.Math = Object.create(Math, { random: { value: () => sample } });
        h.apiHandlers.themeConfig({ reactions: theme.reactions });
        for (let i = 0; i < count; i++) h.pointerup({ clientX: x });
        h.fireTimer(t => t.ms > 100 && t.ms < 350);
        const reactions = h.apiCalls.filter(call => call[0] === "playClickReaction");
        assert.strictEqual(reactions.length, 1, `${count} taps`);
        assert.ok(files.includes(reactions[0][1]), reactions[0][1]);
        assert.strictEqual(h.apiCalls.filter(call => call[0] === "revealSessionHud").length, 1);
      }
    }
  });

  it("accepts deliberate ~320 ms Naiwa taps without splitting them into separate clicks", () => {
    const h = createHarness();
    h.apiHandlers.themeConfig({ reactions: require("../themes/naiwa/theme.json").reactions });
    for (let i = 0; i < 3; i++) {
      h.pointerup({ clientX: 150 });
      h.fireTimer(t => t.ms <= 320);
    }
    h.fireTimer(t => t.ms < 400);
    const reactions = h.apiCalls.filter(c => c[0] === "playClickReaction");
    assert.strictEqual(reactions.length, 1);
    assert.strictEqual(reactions[0][1], "naiwa-moment-inspect.png");
  });

  it("does not play a pending tap reaction in mini mode or during work", () => {
    for (const state of [{ miniMode: true }, { currentState: "working" }]) {
      const h = createHarness();
      h.pointerup();
      h.pointerup();
      h.apiHandlers.stateSync(state);
      h.fireTimer(t => t.ms === 400);
      assert.ok(!h.apiCalls.some(c => c[0] === "playClickReaction"));
    }
  });

  it("ignores hand jitter within the click threshold without moving the window", () => {
    const h = createHarness();
    h.pointerdown();
    h.pointermove({ clientX: 102, clientY: 98 });
    h.fireTimer(t => t.ms === 16);
    h.pointerup();
    assert.deepStrictEqual(h.apiCalls.map(c => c[0]), ["dragLock", "dragLock", "revealSessionHud"]);
  });

  it("applies a quick drag's pending frame before unlocking the position", () => {
    const h = createHarness();
    h.pointerdown();
    h.pointermove({ clientX: 120 });
    h.pointermove({ clientX: 140 });
    h.pointerup();
    h.fireTimer(t => t.ms === 16);
    assert.deepStrictEqual(h.apiCalls.filter(c => c[0].startsWith("drag")), [
      ["dragLock", true], ["dragMove"], ["dragLock", false], ["dragEnd"],
    ]);
    assert.ok(!h.apiCalls.some(c => c[0] === "revealSessionHud"));
  });

  it("a drag interrupts a pending double tap without a late click over the drag", () => {
    const h = createHarness();
    h.pointerup();
    h.pointerup();
    h.pointerdown();
    h.pointermove({ clientX: 120 });
    h.fireTimer(t => t.ms === 400);
    h.pointerup();
    assert.ok(!h.apiCalls.some(c => c[0] === "playClickReaction"));
  });

  it("a cancelled reaction cannot release a subsequent reaction early", () => {
    const h = createHarness();
    for (let i = 0; i < 4; i++) h.pointerup();
    h.apiHandlers.cancelReaction();
    h.pointerup();
    h.pointerup();
    h.fireTimer(t => t.ms === 400);
    assert.strictEqual(h.timers.filter(t => !t.cleared).length, 1);
  });

  it("clears an old theme's pending taps on a theme change", () => {
    const h = createHarness();
    h.pointerup();
    h.pointerup();
    h.apiHandlers.themeConfig({ reactions: {} });
    h.fireTimer(t => t.ms === 400);
    assert.ok(!h.apiCalls.some(c => c[0] === "playClickReaction"));
  });
  it("plain single click reveals HUD, does NOT call focusTerminal", () => {
    const h = createHarness();
    h.pointerup({});
    const names = h.apiCalls.map((c) => c[0]);
    assert.ok(names.includes("revealSessionHud"), "should call revealSessionHud");
    assert.ok(!names.includes("focusTerminal"), "must not call focusTerminal");
  });

  it("Ctrl+click on non-mac opens Dashboard, does NOT call reveal", () => {
    const h = createHarness({ isMac: false });
    h.pointerup({ ctrlKey: true });
    const names = h.apiCalls.map((c) => c[0]);
    assert.ok(names.includes("showDashboard"), "should open Dashboard");
    assert.ok(!names.includes("revealSessionHud"), "must not reveal HUD on Ctrl+click");
  });

  it("Cmd+click on mac opens Dashboard", () => {
    const h = createHarness({ isMac: true });
    h.pointerup({ metaKey: true });
    const names = h.apiCalls.map((c) => c[0]);
    assert.ok(names.includes("showDashboard"));
    assert.ok(!names.includes("revealSessionHud"));
  });

  it("Ctrl+click on mac does NOT open Dashboard and does NOT reveal (system right-click)", () => {
    const h = createHarness({ isMac: true });
    h.pointerup({ ctrlKey: true });
    const names = h.apiCalls.map((c) => c[0]);
    assert.ok(!names.includes("showDashboard"), "mac Ctrl+click must not trigger Dashboard");
    assert.ok(!names.includes("revealSessionHud"), "mac Ctrl+click must not reveal HUD");
  });

  it("miniMode + plain click calls exitMiniMode (not reveal)", () => {
    const h = createHarness();
    h.apiHandlers.stateSync({ miniMode: true });
    h.pointerup({});
    const names = h.apiCalls.map((c) => c[0]);
    assert.ok(names.includes("exitMiniMode"), "miniMode plain click should exit mini");
    assert.ok(!names.includes("revealSessionHud"), "miniMode plain click should not reveal HUD");
  });

  it("miniMode + Ctrl+click goes to Dashboard, does NOT exit mini (preserves pre-v5 behavior)", () => {
    const h = createHarness({ isMac: false });
    h.apiHandlers.stateSync({ miniMode: true });
    h.pointerup({ ctrlKey: true });
    const names = h.apiCalls.map((c) => c[0]);
    assert.ok(names.includes("showDashboard"), "Ctrl+click in mini should still open Dashboard");
    assert.ok(!names.includes("exitMiniMode"), "Ctrl+click in mini must NOT exit mini");
  });

  it("does not trigger reveal in working state but still reveals HUD on click (gating is for reactions only)", () => {
    const h = createHarness();
    h.apiHandlers.stateSync({ currentState: "working" });
    h.pointerup({});
    const names = h.apiCalls.map((c) => c[0]);
    // v5 change: reveal HUD even in non-idle states (so user can peek progress)
    assert.ok(names.includes("revealSessionHud"));
    assert.ok(!names.includes("focusTerminal"));
  });

  it("DND + double click does NOT play reaction (canPlayReactionNow fresh-read)", () => {
    const h = createHarness();
    h.apiHandlers.stateSync({ dndEnabled: true });
    h.pointerup({});
    h.pointerup({});
    // Fire the reaction timer
    h.fireTimer((t) => t.ms === 400);
    const names = h.apiCalls.map((c) => c[0]);
    assert.ok(!names.includes("playClickReaction"), "DND must gate reaction playback");
  });

  it("Ctrl+click resets click accumulator (no stale double-click)", () => {
    const h = createHarness({ isMac: false });
    h.pointerup({});            // plain click 1 — accumulates
    h.pointerup({ ctrlKey: true }); // Ctrl+click should reset
    h.pointerup({});            // plain click 2 — must be a fresh first click
    // Fire the reset timer (single-click path schedules 400ms reset)
    h.fireTimer((t) => t.ms === 400);
    const names = h.apiCalls.map((c) => c[0]);
    // No double-click reaction should fire from "1 + reset + 1"
    assert.ok(!names.includes("playClickReaction"),
      "Ctrl+click between plain clicks should not produce a double-click reaction");
  });

  it("cancel-reaction clears reactionTimer + accumulator", () => {
    const h = createHarness();
    h.pointerup({});
    h.pointerup({});  // clickCount=2, sets reactionTimer
    h.apiHandlers.cancelReaction();
    // Subsequent timer fire should be no-op (cleared)
    const before = h.apiCalls.length;
    h.fireTimer((t) => t.ms === 400);
    assert.strictEqual(h.apiCalls.length, before,
      "after cancelReaction, no new reaction should fire");
  });

  it("updates the drag reaction when horizontal direction changes", () => {
    const h = createHarness();
    h.pointerdown({ clientX: 100, clientY: 100 });
    h.pointermove({ clientX: 90, clientY: 100 });
    h.pointermove({ clientX: 80, clientY: 100 });
    h.pointermove({ clientX: 95, clientY: 100 });

    assert.deepStrictEqual(
      h.apiCalls.filter((call) => call[0] === "startDragReaction"),
      [
        ["startDragReaction", "left"],
        ["startDragReaction", "right"],
      ]
    );
  });
});
