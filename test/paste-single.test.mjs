// 2026-12-18：macOS 思源（Electron）下 Cmd+Shift+V「粘贴为单个元素」兜底。
//
// 背景：Excalidraw 靠 keydown(⌘/Ctrl+V) 置 c8=shiftKey + 系统原生 paste 事件完成单元素
// 粘贴；macOS Electron 的编辑菜单没有绑 Cmd+Shift+V（只有 ⌘⌥⇧V 的 pasteAndMatchStyle），
// 所以按下只有 keydown、没有 paste。兜底 = 同步读剪贴板文本 + 合成 keydown/paste。
//
// 本文件锁住：① 快捷键判定；② 剪贴板读取的降级边界；③ 合成事件的顺序与载荷。
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  dispatchSingleTextPaste,
  isMacHost,
  isPasteSingleShortcut,
  ownsPasteSingleShortcut,
  primePasteViewport,
  readClipboardTextForPaste,
} from "../src/studio/paste-single.ts";

const base = {
  key: "v",
  metaKey: true,
  ctrlKey: false,
  shiftKey: true,
  altKey: false,
  inRoot: true,
  editableTarget: false,
  presenting: false,
};

test("isPasteSingleShortcut：只认 ⌘/Ctrl+Shift+V，焦点在根内、非输入框、非放映中", () => {
  assert.equal(isPasteSingleShortcut(base), true, "⌘⇧V");
  assert.equal(isPasteSingleShortcut({ ...base, metaKey: false, ctrlKey: true }), true, "Ctrl+Shift+V（大写 V 也认）");
  assert.equal(isPasteSingleShortcut({ ...base, key: "V" }), true, "大小写不敏感");
  assert.equal(isPasteSingleShortcut({ ...base, shiftKey: false }), false, "⌘V 不抢（原生粘贴）");
  assert.equal(isPasteSingleShortcut({ ...base, altKey: true }), false, "⌘⌥⇧V 不抢（宿主 pasteAndMatchStyle）");
  assert.equal(isPasteSingleShortcut({ ...base, metaKey: false }), false, "无修饰键不抢");
  assert.equal(isPasteSingleShortcut({ ...base, inRoot: false }), false, "焦点不在画板内放行");
  assert.equal(isPasteSingleShortcut({ ...base, editableTarget: true }), false, "文本输入框内放行");
  assert.equal(isPasteSingleShortcut({ ...base, presenting: true }), false, "放映中不接管");
  assert.equal(isPasteSingleShortcut({ ...base, key: "c" }), false, "其他键不抢");
});

test("ownsPasteSingleShortcut：焦点在 body/思源外框时可见画板也接管；输入框、另一块白板、隐藏页签不接管", () => {
  const base = { targetInRoot: false, targetInOtherBoard: false, editableTarget: false, rootVisible: true };
  assert.equal(ownsPasteSingleShortcut({ ...base, targetInRoot: true }), true, "根内直接归本画板");
  assert.equal(ownsPasteSingleShortcut(base), true, "焦点在 body（autoFocus=false 常见态）且画板可见 → 接管");
  assert.equal(ownsPasteSingleShortcut({ ...base, rootVisible: false }), false, "后台隐藏页签不抢");
  assert.equal(ownsPasteSingleShortcut({ ...base, editableTarget: true }), false, "输入框内不接管");
  assert.equal(ownsPasteSingleShortcut({ ...base, targetInOtherBoard: true }), false, "落在另一块白板不接管");
  assert.equal(
    ownsPasteSingleShortcut({ ...base, targetInRoot: true, editableTarget: true }),
    true,
    "根内输入框仍归本画板（由 isPasteSingleShortcut 的 editableTarget 拒绝）",
  );
});

test("isMacHost：macOS 才兜底（Windows/Linux 宿主自己会派发 paste）", () => {
  assert.equal(isMacHost("MacIntel"), true);
  assert.equal(isMacHost("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"), true);
  assert.equal(isMacHost("Win32"), false);
  assert.equal(isMacHost("Linux x86_64"), false);
});

test("readClipboardTextForPaste：非 macOS 不读；Electron 44+ 无 clipboard 时走 navigator.clipboard 读到文本", async () => {
  // Electron 44+ 渲染进程 require("electron") 不再暴露 clipboard（思源 3.9.1 = Electron 45）
  const electron44Host = { require: () => ({ ipcRenderer: {}, webFrame: {} }) };
  let navCalls = 0;
  assert.equal(
    await readClipboardTextForPaste({
      ua: "Win32",
      clipboard: {
        readText: async () => {
          navCalls++;
          return "hi";
        },
      },
    }),
    null,
    "非 macOS 不读",
  );
  assert.equal(navCalls, 0, "非 macOS 连 navigator.clipboard 都不碰");
  assert.equal(
    await readClipboardTextForPaste({
      ua: "MacIntel",
      clipboard: { readText: async () => "一\n二\n三" },
      host: electron44Host,
    }),
    "一\n二\n三",
    "Electron 44+ 宿主走 navigator.clipboard.readText() 读到文本",
  );
  assert.equal(
    await readClipboardTextForPaste({
      ua: "MacIntel",
      clipboard: { readText: async () => "" },
      host: electron44Host,
    }),
    null,
    "空文本放行",
  );
  assert.equal(
    await readClipboardTextForPaste({
      ua: "MacIntel",
      clipboard: {
        readText: async () => {
          throw new Error("denied");
        },
      },
      host: electron44Host,
    }),
    null,
    "readText 被拒且新 Electron 无 clipboard：安全返回 null",
  );
  assert.equal(
    await readClipboardTextForPaste({ ua: "MacIntel", clipboard: null, host: electron44Host }),
    null,
    "navigator.clipboard 不存在且新 Electron 无 clipboard：返回 null",
  );
});

test("readClipboardTextForPaste：旧 Electron（<44）clipboard 兜底；异常安全降级", async () => {
  assert.equal(
    await readClipboardTextForPaste({
      ua: "MacIntel",
      clipboard: null,
      host: {
        require: (mod) => {
          assert.equal(mod, "electron");
          return { clipboard: { readText: () => "legacy" } };
        },
      },
    }),
    "legacy",
    "navigator 不可用时回落到旧 Electron clipboard",
  );
  assert.equal(
    await readClipboardTextForPaste({
      ua: "MacIntel",
      clipboard: {
        readText: async () => {
          throw new Error("denied");
        },
      },
      host: { require: () => ({ clipboard: { readText: () => "fallback" } }) },
    }),
    "fallback",
    "navigator 读取被拒时回落到旧 Electron clipboard",
  );
  assert.equal(
    await readClipboardTextForPaste({
      ua: "MacIntel",
      clipboard: null,
      host: {
        require: () => {
          throw new Error("boom");
        },
      },
    }),
    null,
    "require 抛错安全降级",
  );
  assert.equal(await readClipboardTextForPaste({ ua: "MacIntel", clipboard: null, host: {} }), null, "无 require 返回 null");
});

test("primePasteViewport：鼠标不在画布上时补 document 级 pointermove，让 lastViewportPosition 落到 canvas", () => {
  const calls = [];
  class FakePointerEvent {
    constructor(type, init) {
      Object.assign(this, { type, ...init });
    }
  }
  const prevPE = globalThis.PointerEvent;
  globalThis.PointerEvent = FakePointerEvent;
  try {
    const canvas = {
      tagName: "CANVAS",
      getBoundingClientRect: () => ({ left: 100, top: 50, width: 400, height: 200 }),
    };
    const overlay = { tagName: "DIV" };
    const doc = {
      elementFromPoint: (x, y) => (x >= 100 && x <= 500 && y >= 50 && y <= 250 ? canvas : overlay),
      dispatchEvent(e) {
        calls.push(e);
        return true;
      },
      defaultView: null,
    };
    const root = {
      ownerDocument: doc,
      querySelectorAll: (sel) => (sel === "canvas" ? [canvas] : []),
      contains: (n) => n === canvas,
    };
    primePasteViewport(root, null);
    assert.equal(calls.length, 1, "鼠标没在画布上：补发 pointermove");
    assert.equal(calls[0].type, "pointermove");
    assert.equal(calls[0].clientX, 300, "落在 canvas 中心");
    assert.equal(calls[0].clientY, 150);
    assert.equal(calls[0].bubbles, false, "不冒泡，不惊动 React 画布监听");

    calls.length = 0;
    primePasteViewport(root, { x: 120, y: 60 });
    assert.equal(calls.length, 0, "鼠标本来就在本画板 canvas 上：沿用真实坐标，不再补发");

    assert.doesNotThrow(() => primePasteViewport({ ownerDocument: {} }, null), "无 DOM 能力的环境不抛");
  } finally {
    globalThis.PointerEvent = prevPE;
  }
});

test("dispatchSingleTextPaste：先 keydown(⌘⇧V) 再 paste(text/plain)，目标在 Excalidraw 容器内", () => {
  class FakeDataTransfer {
    constructor() {
      this.data = {};
    }
    setData(type, value) {
      this.data[type] = value;
    }
    getData(type) {
      return this.data[type] ?? "";
    }
  }
  class FakeKeyboardEvent {
    constructor(type, init) {
      Object.assign(this, { type, ...init });
    }
  }
  class FakeClipboardEvent {
    constructor(type, init) {
      Object.assign(this, { type, ...init });
    }
  }
  const saved = {
    DataTransfer: globalThis.DataTransfer,
    KeyboardEvent: globalThis.KeyboardEvent,
    ClipboardEvent: globalThis.ClipboardEvent,
  };
  globalThis.DataTransfer = FakeDataTransfer;
  globalThis.KeyboardEvent = FakeKeyboardEvent;
  globalThis.ClipboardEvent = FakeClipboardEvent;
  try {
    const doc = { activeElement: null };
    const events = [];
    const canvas = {
      dispatchEvent(e) {
        events.push({ target: "canvas", event: e });
        return true;
      },
    };
    const container = {
      focusCount: 0,
      focus() {
        this.focusCount++;
        doc.activeElement = container;
      },
      contains(n) {
        return n === container || n === canvas;
      },
      dispatchEvent(e) {
        events.push({ target: "container", event: e });
        return true;
      },
    };
    doc.activeElement = canvas; // 画布上点击后 activeElement 在容器内
    const root = {
      ownerDocument: doc,
      querySelector(sel) {
        return sel === ".excalidraw" ? container : null;
      },
      contains(n) {
        return n === root || n === container || n === canvas;
      },
      dispatchEvent(e) {
        events.push({ target: "root", event: e });
        return true;
      },
    };

    dispatchSingleTextPaste(root, "一\n二\n三");

    assert.equal(container.focusCount, 0, "焦点已在容器内不重复聚焦");
    assert.deepEqual(
      events.map((x) => x.target + ":" + x.event.type),
      ["canvas:keydown", "canvas:paste"],
      "顺序：keydown 先置 c8，paste 紧随其后",
    );
    const [kd, paste] = events.map((x) => x.event);
    assert.equal(kd.key, "v");
    assert.equal(kd.metaKey, true, "合成 keydown 带 ⌘（c8=shiftKey 靠它）");
    assert.equal(kd.shiftKey, true, "合成 keydown 带 Shift");
    assert.equal(kd.bubbles, true, "要冒泡到 Excalidraw 容器上的 React 监听");
    assert.equal(paste.clipboardData.getData("text/plain"), "一\n二\n三", "粘贴载荷原样透传");
    assert.equal(paste.bubbles, true);

    // 焦点不在容器内（如停在根节点）：先聚焦容器，目标落回容器
    events.length = 0;
    doc.activeElement = null;
    dispatchSingleTextPaste(root, "hello");
    assert.equal(container.focusCount, 1, "容器未聚焦时先聚焦（pasteFromClipboard 要求 activeElement 在容器内）");
    assert.deepEqual(
      events.map((x) => x.target + ":" + x.event.type),
      ["container:keydown", "container:paste"],
      "回退目标为容器且顺序不变",
    );
  } finally {
    globalThis.DataTransfer = saved.DataTransfer;
    globalThis.KeyboardEvent = saved.KeyboardEvent;
    globalThis.ClipboardEvent = saved.ClipboardEvent;
  }
});
