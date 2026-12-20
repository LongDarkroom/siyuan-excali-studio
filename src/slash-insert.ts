/**
 * 2026-12-20：斜杠「白板」→ 画布关闭或回到原文档时，自动把白板图插回斜杠所在块。
 *
 * 纯逻辑住这里（锚点解析、空块判定、待插入匹配），IO 与事件接线留在 index.ts、
 * 便于 node --experimental-strip-types 直接单测。
 *
 * 锚点为什么取斜杠所在块而不是光标字符偏移：
 * - 斜杠文本会被 clearSlashHint 删掉，光标/选区随后可能被画布页签带走；
 * - 用户回到文档前可能又点过别处，按「块」定位才稳（块还在，落点就在）。
 */

/** 斜杠触发时的文档锚点：原文档 id + 斜杠所在块 id */
export type SlashDocAnchor = { docId: string; blockId: string };

type ElementLike = {
  nodeType?: number;
  parentElement?: ElementLike | null;
  closest?: (selector: string) => ElementLike | null;
  getAttribute?: (name: string) => string | null;
  contains?: (other: unknown) => boolean;
};

export type RangeLike = { startContainer?: unknown } | null | undefined;

type ProtyleLike = {
  protyle?: {
    block?: { rootID?: unknown };
    toolbar?: { range?: RangeLike };
    wysiwyg?: { element?: ElementLike | null };
  } | null;
};

/**
 * 从选区起点找最近的块元素（带 data-node-id 的祖先）并取块 id。
 * boundary（编辑器 wysiwyg 根）给了就要求块在它内部，避免滑到编辑器外层的
 * 其它 data-node-id 节点上（如页签外壳）。
 */
export function anchorBlockIdOfRange(range: RangeLike, boundary?: ElementLike | null): string | null {
  const node = range?.startContainer as ElementLike | null | undefined;
  if (!node) return null;
  // 文本节点（nodeType=3）没有 closest，走 parentElement；元素节点直接用
  const el = node.nodeType === 1 ? node : node.parentElement ?? null;
  if (!el || typeof el.closest !== "function") return null;
  const block = el.closest("[data-node-id]");
  if (!block || typeof block.getAttribute !== "function") return null;
  if (boundary && typeof boundary.contains === "function" && !boundary.contains(block)) return null;
  const id = block.getAttribute("data-node-id");
  return typeof id === "string" && id.trim() ? id.trim() : null;
}

/** 从斜杠回调拿到的 Protyle（包装类，IProtyle 在 .protyle 下）解析文档锚点；拿不到返回 null */
export function protyleDocAnchor(protyle: unknown): SlashDocAnchor | null {
  const inner = (protyle as ProtyleLike | null | undefined)?.protyle;
  const docId = inner?.block?.rootID;
  if (typeof docId !== "string" || !docId.trim()) return null;
  const blockId = anchorBlockIdOfRange(inner?.toolbar?.range, inner?.wysiwyg?.element ?? null);
  if (!blockId) return null;
  return { docId: docId.trim(), blockId };
}

/**
 * getBlockKramdown 读回的块内容是否是空块。
 * 空段落常回成 ""、纯换行或只剩 IAL 属性 `{: id="…"}`；把 IAL 摘掉后按空白判空，
 * 是空块就 updateBlock 原地换成图块（不留空行），否则 insertBlock 插在它后面。
 */
export function isEmptyBlockKramdown(kramdown: string): boolean {
  if (typeof kramdown !== "string") return false;
  const withoutIal = kramdown.replace(/\{:[^}]*\}/g, "");
  return withoutIal.trim() === "";
}

/** 文档内嵌白板图的 markdown（与「插入白板…」同一口径） */
export function boardEmbedMarkdown(ref: string): string {
  return `![](${ref})`;
}

/** 待插入登记里属于某篇文档的白板路径（返回副本，便于边遍历边删） */
export function pendingPathsForDoc(entries: Iterable<[string, SlashDocAnchor]>, docId: string): string[] {
  const hits: string[] = [];
  for (const [path, anchor] of entries) {
    if (anchor.docId === docId) hits.push(path);
  }
  return hits;
}
