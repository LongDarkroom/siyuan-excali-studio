/**
 * 2026-12-18：macOS 思源（Electron）下 Cmd+Shift+V「粘贴为单个元素」的兜底。
 *
 * 宿主事实一：Excalidraw 的「按行拆分 vs 单个元素」靠原生 paste 事件完成——它只在
 * keydown(⌘/Ctrl+V) 时把内部标记 c8 记成 shiftKey（100ms 后清零），真正的粘贴由系统
 * 派发 paste 事件触发。macOS 上 Electron 的粘贴事件由应用菜单动作产生，而思源的编辑
 * 菜单只有 paste（⌘V）与 pasteAndMatchStyle（mac 默认 ⌘⌥⇧V），没有任何菜单项绑
 * ⌘⇧V：按下只有 keydown、没有 paste，用户体验就是「没反应」。Windows/Linux 上
 * pasteAndMatchStyle 默认是 Ctrl+Shift+V，所以只在 macOS 复现。
 *
 * 宿主事实二（2026-12-18 实机复测失效的根因）：Electron 44 起 **渲染进程不再暴露
 * clipboard 模块**（`require("electron").clipboard === undefined`，macOS 思源 3.9.1
 * 用的是 Electron 45）。上一版靠 `window.require("electron").clipboard.readText()`
 * 同步读剪贴板，实机永远拿到 null 直接放行 ⇒ 按 ⌘⇧V 依旧零反应。必须改走页面的
 * 标准 API `navigator.clipboard.readText()`（思源自己的剪贴板读写也是这套）。
 *
 * 兜底做法：捕获到可信的 ⌘⇧V 后先吞掉原事件，异步读出剪贴板文本，再合成
 * keydown(⌘⇧V) + paste(text/plain) 交还 Excalidraw 原生 pasteFromClipboard——
 * 字体、换行、居中、入框、选中态全部沿用原生逻辑，不自己重写文本布局。
 */

export type PasteSingleKeyInput = {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  inRoot: boolean;
  editableTarget: boolean;
  presenting: boolean;
};

export type PastePoint = { x: number; y: number };

/**
 * 键盘事件是否归本画板处理。
 *
 * Excalidraw 的 autoFocus 默认是 false，刚打开白板或焦点被思源界面接走后
 * document.activeElement 是 body（实测：此时 keydown 的 target 不在画板根内）。
 * 只认「target 在根内」会让快捷键完全进不了兜底。
 * 规则：根内直接归本画板；落在另一块白板或输入框里放行；其余（body / 思源外框）
 * 只要求本画板当前可见（后台隐藏页签不抢）。
 */
export function ownsPasteSingleShortcut(input: {
  targetInRoot: boolean;
  targetInOtherBoard: boolean;
  editableTarget: boolean;
  rootVisible: boolean;
}): boolean {
  if (input.targetInRoot) return true;
  if (input.targetInOtherBoard || input.editableTarget) return false;
  return input.rootVisible;
}

/** 只认 ⌘/Ctrl+Shift+V（不带 Alt），焦点在画板根内、非输入框、非放映中。 */
export function isPasteSingleShortcut(input: PasteSingleKeyInput): boolean {
  if (input.presenting) return false;
  if (!input.metaKey && !input.ctrlKey) return false;
  if (!input.shiftKey || input.altKey) return false;
  if (!input.inRoot || input.editableTarget) return false;
  return input.key.toLowerCase() === "v";
}

/** 只在 macOS 桌面端兜底；Windows/Linux 宿主自己就能派发 paste，不抢。 */
export function isMacHost(ua?: string): boolean {
  const s = ua ?? (typeof navigator === "undefined" ? "" : navigator.platform || navigator.userAgent || "");
  return /Mac/i.test(s);
}

type ClipboardApi = { readText?: () => Promise<string> | string };
type DesktopHost = { require?: (m: string) => unknown };

/**
 * 异步读桌面端剪贴板文本。
 *
 * - 首选 `navigator.clipboard.readText()`（Electron 44+ 渲染进程唯一可用的剪贴板读取；
 *   keydown 属用户手势，满足 Chrome/Electron 的瞬时激活要求）；
 * - 旧版 Electron（<44）渲染进程还有 clipboard 模块，保留兜底（新版本该值是 undefined）；
 * - 非 macOS / 两种方式都读不到 / 空文本 ⇒ null（调用方不粘贴，保持现状，不折腾按键）。
 */
export async function readClipboardTextForPaste(options?: {
  ua?: string;
  clipboard?: ClipboardApi | null;
  host?: DesktopHost;
}): Promise<string | null> {
  if (!isMacHost(options?.ua)) return null;

  let clipboard: ClipboardApi | null | undefined;
  if (options && Object.prototype.hasOwnProperty.call(options, "clipboard")) clipboard = options.clipboard;
  else if (typeof navigator !== "undefined") clipboard = (navigator as unknown as { clipboard?: ClipboardApi }).clipboard;

  if (typeof clipboard?.readText === "function") {
    try {
      const text = await clipboard.readText();
      if (typeof text === "string" && text !== "") return text;
    } catch {
      // 权限 / 焦点 / 非安全上下文导致读失败：再试旧 Electron 兜底
    }
  }

  try {
    const host = options?.host ?? (typeof window === "undefined" ? undefined : (window as unknown as DesktopHost));
    const electron =
      host && typeof host.require === "function"
        ? (host.require("electron") as { clipboard?: { readText?: () => unknown } } | undefined)
        : undefined;
    const text = await electron?.clipboard?.readText?.();
    if (typeof text === "string" && text !== "") return text;
  } catch {
    // 无 Electron / 渲染进程已无 clipboard 模块：忽略
  }
  return null;
}

function isCanvasNode(node: unknown): boolean {
  return !!node && typeof (node as Element).tagName === "string" && (node as Element).tagName.toUpperCase() === "CANVAS";
}

/**
 * Excalidraw 的 pasteFromClipboard 对带事件参数的粘贴有两条守卫：
 *   ① activeElement 必须在其容器（.excalidraw）内；
 *   ② lastViewportPosition 处 elementFromPoint 必须是 HTMLCanvasElement。
 * 刚打开白板 / 纯键盘操作时 lastViewportPosition 初始为 {0,0}，不落在画布上 ⇒
 * 直接合成 paste 会被静默丢弃。这里找一块本画板的 canvas 中心，派发一条仅 document
 * 级的 pointermove（bubbles=false，不惊动 React 画布监听）让 Excalidraw 的
 * updateCurrentCursorPosition 更新 lastViewportPosition。鼠标本来就在本画板 canvas 上
 * 时沿用真实坐标（粘贴落点继续跟着鼠标）。
 */
export function primePasteViewport(root: HTMLElement, pointer?: PastePoint | null): void {
  const doc = root.ownerDocument as
    | (Document & { elementFromPoint?: (x: number, y: number) => Element | null })
    | null
    | undefined;
  if (!doc || typeof doc.elementFromPoint !== "function" || typeof doc.dispatchEvent !== "function") return;
  const elementFromPoint = doc.elementFromPoint.bind(doc);
  const isBoardCanvasAt = (x: number, y: number): boolean => {
    const el = elementFromPoint(x, y);
    return isCanvasNode(el) && typeof root.contains === "function" && root.contains(el);
  };
  if (pointer && isBoardCanvasAt(pointer.x, pointer.y)) return;

  const canvases =
    typeof root.querySelectorAll === "function"
      ? Array.from(root.querySelectorAll("canvas") as ArrayLike<Element>)
      : [];
  let point: PastePoint | null = null;
  for (const canvas of canvases) {
    const rect = canvas.getBoundingClientRect?.();
    if (!rect || rect.width <= 0 || rect.height <= 0) continue;
    const candidates: PastePoint[] = [
      { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
      { x: rect.left + rect.width / 4, y: rect.top + rect.height / 2 },
      { x: rect.left + (rect.width * 3) / 4, y: rect.top + rect.height / 2 },
    ];
    for (const cand of candidates) {
      if (isBoardCanvasAt(cand.x, cand.y)) {
        point = cand;
        break;
      }
    }
    if (point) break;
  }
  if (!point) return;

  const view = doc.defaultView as (Window & { PointerEvent?: typeof PointerEvent }) | null | undefined;
  const Ctor = view?.PointerEvent ?? (typeof PointerEvent !== "undefined" ? PointerEvent : null);
  if (!Ctor) return;
  doc.dispatchEvent(new Ctor("pointermove", { clientX: point.x, clientY: point.y, bubbles: false }));
}

/**
 * 合成本地粘贴：先 keydown 让 Excalidraw 置 c8=shiftKey，再发带 text/plain 的 paste。
 * 目标落在 Excalidraw 容器内（其 pasteFromClipboard 要求 activeElement 在容器里）；
 * 容器不在焦点时先聚焦它，和原生点击画布后的焦点状态一致。
 */
export function dispatchSingleTextPaste(root: HTMLElement, text: string, pointer?: PastePoint | null): void {
  const doc = root.ownerDocument;
  const container = root.querySelector<HTMLElement>(".excalidraw");
  if (container && !container.contains(doc.activeElement)) container.focus({ preventScroll: true });
  const active = doc.activeElement;
  const target = active && root.contains(active) ? active : root;
  primePasteViewport(root, pointer);
  const data = new DataTransfer();
  data.setData("text/plain", text);
  target.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "v",
      code: "KeyV",
      metaKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    }),
  );
  target.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
}
