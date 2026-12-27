"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const RENDERER = path.join(__dirname, "..", "src", "renderer.js");
const PRELOAD = path.join(__dirname, "..", "src", "preload.js");
const MAIN = path.join(__dirname, "..", "src", "main.js");

function readNormalized(filePath) {
  return fs.readFileSync(filePath, "utf8").replace(/\r\n/g, "\n");
}

function matchSource(source, pattern, message) {
  const match = source.match(pattern);
  assert.ok(match, message || `missing pattern ${pattern}`);
  return match;
}

class FakeElement {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase();
    this.style = {};
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.isConnected = false;
    this.className = "";
    this.id = "";
    this.data = "";
    this.src = "";
    this.contentDocument = null;
    this.contentWindow = {};
    this.listeners = new Map();
  }

  get offsetHeight() {
    return 1;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === "data") this.data = String(value);
    if (name === "src") this.src = String(value);
  }

  getAttribute(name) {
    if (name === "data") return this.data || this.attributes.get(name) || "";
    if (name === "src") return this.src || this.attributes.get(name) || "";
    return this.attributes.get(name) || "";
  }

  appendChild(child) {
    child.parentNode = this;
    child.isConnected = true;
    this.children.push(child);
    return child;
  }

  remove() {
    this.isConnected = false;
    if (this.parentNode) {
      this.parentNode.children = this.parentNode.children.filter((child) => child !== this);
      this.parentNode = null;
    }
  }

  addEventListener(event, callback) {
    this.listeners.set(event, callback);
  }

  querySelectorAll() {
    return this.children.filter((child) => (
      child.tagName === "OBJECT"
      || (child.tagName === "IMG" && String(child.className).split(/\s+/).includes("clawd-img"))
    ));
  }
}

function createRendererHarness(themeOverrides = {}) {
  const timers = [];
  const audioInstances = [];
  const electronHandlers = {};
  const container = new FakeElement("div");
  container.id = "pet-container";
  container.isConnected = true;
  const clawd = new FakeElement("object");
  clawd.id = "clawd";
  clawd.data = "../assets/svg/current.svg";
  clawd.style.opacity = "0";
  container.appendChild(clawd);

  const document = {
    getElementById(id) {
      if (id === "pet-container") return container;
      if (id === "clawd") return clawd;
      return null;
    },
    createElement(tagName) {
      return new FakeElement(tagName);
    },
  };
  const electronAPI = new Proxy({}, {
    get(_target, prop) {
      const name = String(prop);
      if (name.startsWith("on")) {
        return (callback) => { electronHandlers[name] = callback; };
      }
      return () => {};
    },
  });
  const context = {
    document,
    window: {
      themeConfig: {
        assetsPath: "../assets/svg",
        eyeTracking: { states: ["idle"] },
        ...themeOverrides,
      },
      electronAPI,
      getComputedStyle: (el) => ({ opacity: el.style.opacity || "1" }),
    },
    console: { warn() {} },
    setTimeout(callback, ms) {
      const timer = { callback, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimeout(timer) {
      if (timer) timer.cleared = true;
    },
    requestAnimationFrame(callback) {
      return context.setTimeout(callback, 16);
    },
    cancelAnimationFrame(timer) {
      context.clearTimeout(timer);
    },
    Audio: function FakeAudio(url) {
      this.url = url;
      this.volume = 1;
      this.currentTime = 0;
      this.loadCalls = 0;
      this.playCalls = 0;
      this.pauseCalls = 0;
      this.load = () => { this.loadCalls++; };
      this.play = () => { this.playCalls++; return Promise.resolve(); };
      this.pause = () => { this.pauseCalls++; };
      audioInstances.push(this);
    },
  };
  context.globalThis = context;
  vm.runInNewContext(readNormalized(path.join(__dirname, "..", "src", "raster-motion.js")), context);
  context.window.ClawdRasterMotion = context.ClawdRasterMotion;

  const source = `${readNormalized(RENDERER)}
globalThis.__rendererTest = {
  swapToFile,
  getPetMediaElements,
  get pendingNext() { return pendingNext; },
  get pendingSvgFile() { return pendingSvgFile; },
  get activeSwapToken() { return activeSwapToken; },
  get clawdEl() { return clawdEl; },
};`;
  vm.runInNewContext(source, context);

  return {
    context,
    container,
    clawd,
    timers,
    audioInstances,
    electronHandlers,
    api: context.__rendererTest,
    activeTimers: () => timers.filter((timer) => !timer.cleared),
  };
}

describe("renderer state changes during image loading", () => {
  function withIdle(theme = {}) {
    const h = createRendererHarness({ eyeTrackingStates: [], idleFollowSvg: "idle.png", ...theme });
    h.electronHandlers.onStateChange("idle", "idle.png");
    h.api.pendingNext.listeners.get("load")();
    return h;
  }

  it("keeps the same idle animation when a superseded work image loads late", () => {
    const h = withIdle();
    const original = h.api.clawdEl;
    h.electronHandlers.onStateChange("working", "work.png");
    const obsolete = h.api.pendingNext;
    h.electronHandlers.onStateChange("idle", "idle.png");
    obsolete.listeners.get("load")();
    assert.strictEqual(h.api.clawdEl, original);
    assert.strictEqual(original.isConnected, true);
    assert.strictEqual(h.api.pendingNext, null);
    assert.strictEqual(h.container.children.length, 1);
  });

  it("never promotes a timed out or undecodable image and accepts a later retry", () => {
    for (const failure of ["timeout", "error"]) {
      const h = withIdle();
      const original = h.api.clawdEl;
      h.electronHandlers.onStateChange("working", "work.png");
      const broken = h.api.pendingNext;
      broken.complete = failure === "error";
      broken.naturalWidth = 0;
      if (failure === "error") broken.listeners.get("error")?.();
      else h.activeTimers().filter(t => t.ms === 3000).forEach(t => t.callback());
      assert.strictEqual(h.api.clawdEl, original, failure);
      assert.strictEqual(h.api.pendingNext, null);
      assert.strictEqual(broken.isConnected, false);
      h.electronHandlers.onStateChange("working", "work.png");
      const retry = h.api.pendingNext;
      assert.notStrictEqual(retry, broken);
      retry.listeners.get("load")();
      assert.strictEqual(h.api.clawdEl, retry);
    }
  });

  it("starts with the idle fallback if the first state fails and stops on a broken fallback", () => {
    const h = createRendererHarness({ eyeTrackingStates: [], idleFollowSvg: "idle.png" });
    h.electronHandlers.onStateChange("working", "missing.png");
    h.api.pendingNext.listeners.get("error")?.();
    assert.strictEqual(h.api.pendingSvgFile, "idle.png");
    h.api.pendingNext.listeners.get("error")?.();
    assert.strictEqual(h.api.pendingNext, null);
    assert.strictEqual(h.activeTimers().length, 0);
  });

  it("discards a pending image on theme switch before the new state arrives", () => {
    const h = withIdle();
    const original = h.api.clawdEl;
    h.electronHandlers.onStateChange("working", "work.png");
    const old = h.api.pendingNext;
    h.electronHandlers.onThemeConfig({ assetsPath: "../themes/new/assets" });
    old.listeners.get("load")();
    assert.strictEqual(h.api.clawdEl, original);
    h.electronHandlers.onStateChange("working", "work.png");
    assert.ok(h.api.pendingNext.src.startsWith("../themes/new/assets/work.png"));
  });

  it("uses the last incoming state and pointer even while the same image is loading", () => {
    const h = createRendererHarness({
      eyeTrackingStates: [], rasterMotion: { enabled: true, states: ["idle"] },
    });
    h.electronHandlers.onStateChange("working", "same.png");
    const pending = h.api.pendingNext;
    h.electronHandlers.onStateChange("idle", "same.png");
    h.electronHandlers.onEyeMove(-2, 0);
    h.api.pendingNext.listeners.get("load")();
    assert.strictEqual(h.api.clawdEl, pending);
    const frame = h.activeTimers().find(t => t.ms === 16);
    assert.ok(frame, "the pending eye move must not be lost");
    frame.callback();
    assert.ok(parseFloat(pending.style.translate) < 0);
  });

  it("cancels the previous preview timer and all completed load timeouts", () => {
    const h = withIdle();
    h.electronHandlers.onPlayClickReaction("tea.png", 1200);
    h.api.pendingNext.listeners.get("load")();
    h.electronHandlers.onPlayClickReaction("heart.png", 1600);
    h.api.pendingNext.listeners.get("load")();
    assert.deepStrictEqual(h.activeTimers().map(t => t.ms), [1600]);
  });

  it("limits fast crossfades to two images and shows urgent states immediately", () => {
    const h = withIdle({
      rasterMotion: { enabled: true, states: ["idle"] },
      transitions: {
        "idle.png": { in: 90, out: 80 },
        "work.png": { in: 80, out: 80 },
        "think.png": { in: 80, out: 80 },
        "alert.png": { in: 0, out: 80 },
      },
    });
    for (const state of ["work", "think", "idle", "work"]) {
      h.electronHandlers.onStateChange(state, state + ".png");
      h.api.pendingNext.listeners.get("load")();
      assert.strictEqual(h.container.children.length, 2);
      assert.strictEqual(h.container.children[0].style.transition, h.api.clawdEl.style.transition);
    }
    h.electronHandlers.onStateChange("error", "alert.png");
    h.api.pendingNext.listeners.get("load")();
    assert.strictEqual(h.container.children.length, 1);
    assert.strictEqual(h.api.clawdEl.style.opacity, "1");
    assert.strictEqual(h.activeTimers().length, 0);
  });

  it("ignores unrelated transitions and settles active fades on theme changes", () => {
    const h = withIdle({
      rasterMotion: { enabled: true, states: ["idle"] },
      transitions: { "idle.png": { out: 80 }, "work.png": { in: 90 } },
    });
    const previous = h.api.clawdEl;
    h.electronHandlers.onStateChange("working", "work.png");
    h.api.pendingNext.listeners.get("load")();
    const current = h.api.clawdEl;
    current.listeners.get("transitionend")({ propertyName: "transform" });
    assert.ok(previous.isConnected);
    h.electronHandlers.onThemeConfig({ assetsPath: "../another" });
    assert.equal(h.container.children.length, 1);
    assert.equal(current.style.opacity, "1");
    assert.equal(current.style.mixBlendMode, "");
    assert.strictEqual(h.activeTimers().length, 0);
  });

  it("pauses a low-power bitmap after idle, wakes on pointer entry and never covers work", () => {
    const h = withIdle({ rasterMotion: { enabled: true, states: ["idle"] } });
    const create = h.context.document.createElement;
    h.context.document.createElement = tag => {
      const node = create(tag);
      if (tag === "canvas") node.getContext = () => ({ drawImage() {} });
      return node;
    };
    const idle = h.api.clawdEl;
    idle.naturalWidth = 240;
    idle.naturalHeight = 240;
    h.electronHandlers.onLowPowerIdleModeChange(true);
    const pause = () => {
      const timer = h.activeTimers().find(t => t.ms === 5000);
      assert.ok(timer);
      timer.cleared = true;
      timer.callback();
      assert.equal(idle.style.display, "none");
      assert.equal(h.container.children.at(-1).tagName, "CANVAS");
      h.electronHandlers.onEyeMove(2, 2);
      assert.ok(!h.activeTimers().some(t => t.ms === 16));
    };
    pause();
    h.electronHandlers.onPetPointerEnter();
    assert.notEqual(idle.style.display, "none");
    assert.equal(h.container.children.length, 1);
    pause();
    h.electronHandlers.onStateChange("working", "work.png");
    h.api.pendingNext.listeners.get("load")();
    assert.equal(h.container.children.length, 1);
    assert.equal(h.api.clawdEl.tagName, "IMG");
    assert.ok(!h.activeTimers().some(t => t.ms === 5000));
  });
});

describe("renderer low-power idle mode", () => {
  it("applies opt-in raster following only to idle images and preserves same-state playback", () => {
    const harness = createRendererHarness({ rasterMotion: { enabled: true, states: ["idle"] } });
    harness.electronHandlers.onStateChange("idle", "idle.png");
    const idle = harness.api.pendingNext;
    idle.listeners.get("load")();
    harness.electronHandlers.onEyeMove(3, 0);
    const frame = harness.activeTimers().find((timer) => timer.ms === 16);
    assert.ok(frame, "pointer response should schedule a frame");
    frame.callback();
    assert.ok(parseFloat(idle.style.translate) > 0);
    const source = idle.src;
    const translation = idle.style.translate;
    harness.electronHandlers.onStateChange("idle", "idle.png");
    assert.equal(harness.api.clawdEl, idle);
    assert.equal(idle.src, source);
    assert.equal(idle.style.translate, translation);
    harness.electronHandlers.onStateChange("working", "work.png");
    assert.equal(idle.style.translate, "");
    const working = harness.api.pendingNext;
    working.listeners.get("load")();
    harness.electronHandlers.onEyeMove(3, 0);
    assert.ok(!working.style.translate);
  });

  it("waits for an animation boundary before pausing the current SVG", () => {
    const source = readNormalized(RENDERER);

    assert.ok(source.includes("function getLowPowerAnimationBoundaryDelayMs(root)"));
    assert.ok(source.includes("root.getAnimations({ subtree: true })"));
    assert.ok(source.includes("pauseCurrentSvgForLowPower({ waitForBoundary: true })"));
    assert.ok(source.includes("LOW_POWER_BOUNDARY_EPSILON_MS"));
  });

  it("keeps the disabled-mode eye-move path cheap", () => {
    const source = fs.readFileSync(RENDERER, "utf8");

    assert.ok(source.includes("if (!lowPowerIdleMode && !lowPowerSvgPaused) return;"));
  });

  it("does not treat passive eye or pointer tracking as low-power activity", () => {
    const source = readNormalized(RENDERER);
    const eyeHandler = matchSource(
      source,
      /window\.electronAPI\.onEyeMove\(\(dx, dy\) => \{([\s\S]*?)\n\}\);/,
      "missing eye-move handler"
    )[1];
    const pointerHandler = matchSource(
      source,
      /window\.electronAPI\.onCloudlingPointer\(\(payload\) => \{([\s\S]*?)\n\s+\}\);/,
      "missing Cloudling pointer handler"
    )[1];

    assert.ok(!eyeHandler.includes("noteLowPowerActivity()"));
    assert.ok(!pointerHandler.includes("noteLowPowerActivity()"));
  });

  it("suppresses passive tracking while low-power paused and cancels layered RAF", () => {
    const source = readNormalized(RENDERER);

    assert.ok(source.includes("function shouldSuppressPassiveTrackingForLowPower()"));
    assert.ok(source.includes("return lowPowerIdleMode && lowPowerSvgPaused && shouldPauseForLowPower();"));
    assert.ok(source.includes("function _cancelLayerAnimLoop()"));
    assert.ok(source.includes("if (next) _cancelLayerAnimLoop();"));
    assert.ok(source.includes("if (shouldSuppressPassiveTrackingForLowPower()) { _layerAnimFrame = null; return; }"));
    assert.ok(source.includes("if (shouldSuppressPassiveTrackingForLowPower()) {\n    _cancelLayerAnimLoop();\n    return;\n  }"));
    assert.ok(source.includes("if (shouldSuppressPassiveTrackingForLowPower()) return;\n  if (!shouldUseCloudlingPointerBridge"));
  });

  it("notifies main only when the low-power paused state changes", () => {
    const source = readNormalized(RENDERER);
    const preload = readNormalized(PRELOAD);

    assert.ok(source.includes("function setLowPowerSvgPaused(paused)"));
    assert.ok(source.includes("if (lowPowerSvgPaused === next) return;"));
    assert.ok(source.includes("window.electronAPI.setLowPowerIdlePaused(next);"));
    assert.ok(preload.includes('setLowPowerIdlePaused: (paused) => ipcRenderer.send("low-power-idle-paused", !!paused)'));
  });

  it("relays low-power pauses to trusted scripted SVG runtimes", () => {
    const source = readNormalized(RENDERER);

    assert.ok(source.includes("function setCurrentScriptedSvgLowPowerPaused(paused)"));
    assert.ok(source.includes("target.contentWindow.__clawdSetLowPowerPaused"));
    assert.ok(source.includes("setCurrentScriptedSvgLowPowerPaused(true);"));
    assert.ok(source.includes("setCurrentScriptedSvgLowPowerPaused(false);"));
  });

  it("resets main's paused mirror on renderer reload/crash and boosts eye resend on resume", () => {
    const source = readNormalized(MAIN);

    assert.ok(source.includes("function setLowPowerIdlePaused(value)"));
    assert.ok(source.includes("if (!next) setForceEyeResend(true);"));
    assert.ok(source.includes('win.webContents.on("did-start-loading", () => {'));
    assert.ok(source.includes('win.webContents.on("render-process-gone", (_event, details) => {'));
    assert.ok(source.includes("setLowPowerIdlePaused(false);"));
  });
});

describe("renderer object-channel selection", () => {
  it("allows built-in trusted scripted SVG files to use <object>", () => {
    const source = readNormalized(RENDERER);

    assert.ok(source.includes("_trustedScriptedSvgFiles = new Set"));
    assert.ok(source.includes("_forceSvgObjectChannel"));
    assert.ok(source.includes("return _forceSvgObjectChannel || needsEyeTracking(state) || _trustedScriptedSvgFiles.has(file);"));
  });

  it("keeps eye-tracking attachment state-based only", () => {
    const source = readNormalized(RENDERER);

    assert.ok(source.includes("function needsEyeTracking(state)"));
    assert.match(source, /if \(state && needsEyeTracking\(state\)\) {\r?\n\s+attachEyeTracking\(next\);/);
  });

  it("does not hard-code click or drag reactions to the img channel", () => {
    const source = readNormalized(RENDERER);

    assert.ok(source.includes("swapToFile(svgFile, null);"));
    assert.ok(source.includes("swapToFile(dragSvg, null);"));
    assert.ok(!source.includes("swapToFile(svgFile, null, false);"));
    assert.ok(!source.includes("swapToFile(dragSvg, null, false);"));
  });

  it("uses a monotonic cache-bust counter for remaining img-channel SVG swaps", () => {
    const source = readNormalized(RENDERER);

    assert.ok(source.includes("let _imgCacheBustSeq = 0;"));
    assert.ok(source.includes("++_imgCacheBustSeq"));
    assert.ok(source.includes("const cacheBust = `${Date.now()}-${++_imgCacheBustSeq}`;"));
    assert.ok(!source.includes("_t=${Date.now()}"));
  });

  it("deduplicates displayed files by resolved asset URL, not filename alone", () => {
    const source = readNormalized(RENDERER);

    assert.ok(source.includes("let currentDisplayedAssetUrl = null;"));
    assert.ok(source.includes("let pendingAssetUrl = null;"));
    assert.ok(source.includes("const desiredAssetUrl = getAssetUrl(svg);"));
    assert.ok(source.includes("currentDisplayedAssetUrl === desiredAssetUrl"));
    assert.ok(source.includes("pendingAssetUrl === desiredAssetUrl"));
  });

  it("rescues an invisible object-channel pending swap by reloading through the img channel", () => {
    const harness = createRendererHarness();

    harness.api.swapToFile("next.svg", "idle", true);
    const rescue = harness.activeTimers().find((timer) => timer.ms === 3750);
    rescue.callback();

    assert.strictEqual(harness.api.pendingNext.tagName, "IMG");
    assert.strictEqual(harness.api.pendingSvgFile, "next.svg");
    assert.strictEqual(
      harness.container.querySelectorAll().some((el) => el.tagName === "OBJECT" && el !== harness.clawd),
      false
    );
  });

  it("ignores stale rescue timers after a newer swap starts", () => {
    const harness = createRendererHarness();

    harness.api.swapToFile("old.svg", "idle", true);
    const staleRescue = harness.activeTimers().find((timer) => timer.ms === 3750);
    harness.api.swapToFile("new.svg", "idle", true);
    staleRescue.callback();

    assert.strictEqual(harness.api.pendingNext.tagName, "OBJECT");
    assert.strictEqual(harness.api.pendingSvgFile, "new.svg");
  });

  it("does not rescue over an already visible pet element", () => {
    const harness = createRendererHarness();
    harness.clawd.style.opacity = "1";

    harness.api.swapToFile("next.svg", "idle", true);
    const rescue = harness.activeTimers().find((timer) => timer.ms === 3750);
    rescue.callback();

    assert.strictEqual(harness.api.pendingNext.tagName, "OBJECT");
    assert.strictEqual(harness.api.pendingSvgFile, "next.svg");
  });
});

describe("renderer Cloudling pointer bridge", () => {
  it("bridges only selected Cloudling pointer states through the exporter API", () => {
    const source = fs.readFileSync(RENDERER, "utf8");
    const preload = fs.readFileSync(PRELOAD, "utf8");

    assert.ok(source.includes('const CLOUDLING_POINTER_BRIDGE_STATES = new Set(["idle", "mini-idle", "mini-peek"]);'));
    assert.ok(source.includes('typeof svgWindow.__cloudlingSetPointer === "function"'));
    assert.ok(source.includes('svgWindow.__cloudlingSetPointer(payload);'));
    assert.ok(source.includes('window.electronAPI.onCloudlingPointer((payload) => {'));
    assert.ok(preload.includes('onCloudlingPointer: (callback) => ipcRenderer.on("cloudling-pointer", (_, payload) => callback(payload))'));
  });
});

describe("renderer sound preload and warmup", () => {
  it("preloads sound files without playing a primer", () => {
    const harness = createRendererHarness();
    const preload = harness.electronHandlers.onPreloadSounds;

    assert.strictEqual(typeof preload, "function");
    preload({ urls: ["file:///complete.mp3"] });

    assert.strictEqual(harness.audioInstances.length, 1);
    assert.strictEqual(harness.audioInstances[0].url, "file:///complete.mp3");
    assert.strictEqual(harness.audioInstances[0].loadCalls, 1);
    assert.strictEqual(harness.audioInstances[0].playCalls, 0);
  });

  it("does not reload a cached sound object on playback", () => {
    const harness = createRendererHarness();
    const preload = harness.electronHandlers.onPreloadSounds;
    const playSound = harness.electronHandlers.onPlaySound;

    preload({ urls: ["file:///complete.mp3"] });
    const cached = harness.audioInstances[0];
    playSound({ url: "file:///complete.mp3", volume: 1 });

    assert.strictEqual(cached.loadCalls, 1);
    assert.strictEqual(harness.audioInstances.length, 2);
    assert.strictEqual(harness.audioInstances[1].url, "file:///complete.mp3");
    assert.strictEqual(harness.audioInstances[1].playCalls, 1);
  });
});

describe("renderer glyph flip compensation", () => {
  it("flips reverse-drawn mini crabwalk assets during pre-entry without entering mini layout", () => {
    const source = fs.readFileSync(RENDERER, "utf8");

    assert.ok(source.includes("let _miniPreEntryMode = false;"));
    assert.ok(source.includes("_miniPreEntryMode = !!enabled && preEntry;"));
    assert.ok(source.includes("_miniPreEntryMode && state === \"mini-crabwalk\""));
    assert.ok(source.includes("_inMiniMode = !!enabled && !preEntry;"));
    assert.ok(source.includes("applyMiniFlip(next, state);"));
  });

  it("notifies object-channel SVGs when mini-left glyph compensation changes", () => {
    const source = fs.readFileSync(RENDERER, "utf8");

    assert.ok(source.includes("typeof svgWindow.__clawdSetGlyphFlipCompensation === \"function\""));
    assert.ok(source.includes("svgWindow.__clawdSetGlyphFlipCompensation(true);"));
    assert.ok(source.includes("svgWindow.__clawdSetGlyphFlipCompensation(false);"));
  });
});
