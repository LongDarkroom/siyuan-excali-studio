/**
 * 2026-12-18：macOS 思源（Electron）下 Cmd+Shift+V「粘贴为单个元素」的兜底。
 *
 * 宿主事实：Excalidraw 的「按行拆分 vs 单个元素」靠原生 paste 事件完成——它只在
 * keydown(⌘/Ctrl+V) 时把内部标记 c8 记成 shiftKey（100ms 后清零），真正的粘贴由系统
 * 派发 paste 事件触发。macOS 上 Electron 的粘贴事件由应用菜单动作产生，而思源的编辑
 * 菜单只有 paste（⌘V）与 pasteAndMatchStyle（mac 默认 ⌘⌥⇧V），没有任何菜单项绑
 * ⌘⇧V：按下只有 keydown、没有 paste，用户体验就是「没反应」。Windows/Linux 上
 * pasteAndMatchStyle 默认是 Ctrl+Shift+V，所以只在 macOS 复现。
 *
 * 兜底做法：捕获到可信的 ⌘⇧V 后，用 Electron 同步剪贴板读出文本，合成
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

type DesktopHost = { require?: (m: string) => unknown };

/**
 * 同步读桌面端剪贴板文本。非 macOS / 无 Electron 剪贴板 / 空文本都返回 null
 * （调用方据此放行，保持原状：浏览器端与纯图片剪贴板不受影响）。
 */
export function readDesktopClipboardText(options?: { ua?: string; host?: DesktopHost }): string | null {
  if (!isMacHost(options?.ua)) return null;
  const host =
    options?.host ??
    (typeof window === "undefined" ? undefined : (window as unknown as DesktopHost));
  try {
    const req = host?.require;
    if (typeof req !== "function") return null;
    const electron = req("electron") as { clipboard?: { readText?: () => unknown } } | undefined;
    const text = electron?.clipboard?.readText?.();
    return typeof text === "string" && text !== "" ? text : null;
  } catch {
    return null;
  }
}

/**
 * 合成本地粘贴：先 keydown 让 Excalidraw 置 c8=shiftKey，再发带 text/plain 的 paste。
 * 目标落在 Excalidraw 容器内（其 pasteFromClipboard 要求 activeElement 在容器里）；
 * 容器不在焦点时先聚焦它，和原生点击画布后的焦点状态一致。
 */
export function dispatchSingleTextPaste(root: HTMLElement, text: string): void {
  const doc = root.ownerDocument;
  const container = root.querySelector<HTMLElement>(".excalidraw");
  if (container && !container.contains(doc.activeElement)) container.focus();
  const active = doc.activeElement;
  const target = active && root.contains(active) ? active : root;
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
