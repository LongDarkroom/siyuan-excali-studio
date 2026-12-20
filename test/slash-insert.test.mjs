// 2026-12-20：斜杠「白板」→ 画布关闭或回到原文档时自动插回文档。
//
// 本文件锁住：
//   ① 锚点解析（滑块：文本节点/元素节点、边界内/外、缺 rootID/range）
//   ② 空块判定（空段落 / 只剩 IAL / 非空）
//   ③ 待插入登记按文档匹配，只命中该文档的白板
//   ④ index.ts 接线点（斜杠 callback 取锚点、回到文档/页签关闭两条触发、写块 API、卸载闸）
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  anchorBlockIdOfRange,
  boardEmbedMarkdown,
  isEmptyBlockKramdown,
  pendingPathsForDoc,
  protyleDocAnchor,
} from "../src/slash-insert.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const INDEX = readFileSync(resolve(ROOT, "src/index.ts"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'\\])\/\/[^\n]*/g, "$1");
const json = (rel) => JSON.parse(readFileSync(resolve(ROOT, rel), "utf8"));

function blockEl(id) {
  return {
    nodeType: 1,
    closest: (sel) => (sel === "[data-node-id]" ? blockEl(id) : null),
    getAttribute: (name) => (name === "data-node-id" ? id : null),
  };
}
function boundary(containsResult = true) {
  return { contains: () => containsResult };
}

test("anchorBlockIdOfRange：文本节点/元素节点都能沿 closest 找到块；边界外/无块/空 id 返回 null", () => {
  const block = blockEl("20261220120000-abcdefg");
  const textRange = { startContainer: { nodeType: 3, parentElement: { nodeType: 1, closest: (s) => (s === "[data-node-id]" ? block : null) } } };
  assert.equal(anchorBlockIdOfRange(textRange, boundary(true)), "20261220120000-abcdefg", "文本节点起点 → 找祖先块");
  const elRange = { startContainer: blockEl("20261220120000-zzzzzzz") };
  assert.equal(anchorBlockIdOfRange(elRange, boundary(true)), "20261220120000-zzzzzzz", "元素节点起点");
  assert.equal(anchorBlockIdOfRange(textRange, boundary(false)), null, "块在编辑器边界外 → 不认");
  assert.equal(anchorBlockIdOfRange(null), null, "空 range");
  assert.equal(anchorBlockIdOfRange({ startContainer: { nodeType: 3, parentElement: null } }), null, "文本节点没有父元素");
  assert.equal(anchorBlockIdOfRange({ startContainer: blockEl("  ") }, boundary(true)), null, "空白 id 不认");
  assert.equal(anchorBlockIdOfRange({ startContainer: { nodeType: 1, closest: () => null } }), null, "没有祖先块");
});

test("protyleDocAnchor：从 Protyle 包装类解析 docId + 斜杠所在块", () => {
  const make = (overrides = {}) => ({
    protyle: {
      block: { rootID: "20261220120000-doc" },
      toolbar: { range: { startContainer: blockEl("20261220120000-blk") } },
      wysiwyg: { element: boundary(true) },
      ...overrides,
    },
  });
  assert.deepEqual(protyleDocAnchor(make()), { docId: "20261220120000-doc", blockId: "20261220120000-blk" });
  assert.equal(protyleDocAnchor(make({ block: { rootID: "" } })), null, "缺 rootID");
  assert.equal(protyleDocAnchor(make({ toolbar: { range: null } })), null, "缺 range");
  assert.equal(protyleDocAnchor(null), null, "空入参");
  assert.equal(protyleDocAnchor({}), null, "不是 Protyle 包装形状");
});

test("isEmptyBlockKramdown：空段落/只剩 IAL 判空，有内容判非空", () => {
  assert.equal(isEmptyBlockKramdown(""), true, "空串");
  assert.equal(isEmptyBlockKramdown("\n"), true, "纯换行");
  assert.equal(isEmptyBlockKramdown("  \n "), true, "纯空白");
  assert.equal(isEmptyBlockKramdown('{: id="20261220120000-abcdefg" updated="20261220120000"}'), true, "只剩 IAL");
  assert.equal(isEmptyBlockKramdown('{: id="x"}\n'), true, "IAL + 换行");
  assert.equal(isEmptyBlockKramdown("一些文字"), false, "有正文");
  assert.equal(isEmptyBlockKramdown('{: id="x"} 正文'), false, "IAL + 正文");
  assert.equal(isEmptyBlockKramdown("![](assets/excali/a.svg)"), false, "已经是图片");
});

test("boardEmbedMarkdown：与「插入白板…」同一口径的图片嵌入", () => {
  assert.equal(boardEmbedMarkdown("assets/excali/测试.svg"), "![](assets/excali/测试.svg)");
});

test("pendingPathsForDoc：只挑属于该文档的待插入项，且返回副本", () => {
  const pending = new Map([
    ["/data/assets/excali/a.svg", { docId: "docA", blockId: "b1" }],
    ["/data/assets/excali/b.svg", { docId: "docB", blockId: "b2" }],
    ["/data/assets/excali/c.svg", { docId: "docA", blockId: "b3" }],
  ]);
  const hits = pendingPathsForDoc(pending, "docA");
  assert.deepEqual(hits, ["/data/assets/excali/a.svg", "/data/assets/excali/c.svg"]);
  // 调用方边遍历边删，命中列表必须是副本
  pending.delete(hits[0]);
  assert.equal(hits.length, 2);
  assert.equal(pending.size, 2);
  assert.deepEqual(pendingPathsForDoc(pending, "docX"), [], "没有该文档时为空");
});

test("接线契约·index.ts：斜杠取锚点并带入 openNew；回到原文档与关闭页签两条路都触发一次插入", () => {
  assert.match(INDEX, /const anchor = protyleDocAnchor\(protyle\);/, "斜杠回调先取锚点");
  assert.match(INDEX, /this\.clearSlashHint\(protyle\);[\s\S]{0,120}this\.openNew\(\{\s*insertInto:\s*anchor\s*\}\)/, "锚点传进 openNew");
  assert.match(INDEX, /if \(options\?\.insertInto\) this\.slashPending\.set\(toDataPath\(path\), options\.insertInto\)/, "建板成功才登记待插入");
  assert.match(INDEX, /private watchSlashInsertReturn\(\)/, "有回到文档的监听方法");
  assert.match(INDEX, /this\.eventBus\.on\("switch-protyle",\s*\(\{\s*detail\s*\}\)\s*=>\s*check\(detail\?\.protyle\)\)/, "监听 switch-protyle");
  assert.match(INDEX, /this\.eventBus\.on\("click-editorcontent",\s*\(\{\s*detail\s*\}\)\s*=>\s*check\(detail\?\.protyle\)\)/, "监听 click-editorcontent");
  assert.match(INDEX, /this\.watchSlashInsertReturn\(\);/, "onload 里接线");
  assert.match(INDEX, /plugin\.triggerSlashInsert\(closedPath\)/, "关闭画布页签时触发插入");
  assert.match(INDEX, /private triggerSlashInsert\(dataPath: string\): void \{[\s\S]{0,180}this\.slashPending\.delete\(key\);[\s\S]{0,80}insertBoardIntoDoc\(key, anchor\)/, "触发即消费、只插一次");
  assert.match(INDEX, /\/api\/block\/getBlockKramdown/, "先读锚点块判空");
  assert.match(INDEX, /\/api\/block\/updateBlock/, "空锚点原地变图块");
  assert.match(INDEX, /\/api\/block\/insertBlock/, "非空锚点插在块后");
  assert.match(INDEX, /this\.unloading = true;[\s\S]{0,120}this\.slashPending\.clear\(\);/, "卸载清场不触发插入");
  // 白板改名 / 删除时待插入登记要跟着走，不能把旧路径或已删文件插进文档
  assert.match(INDEX, /this\.slashPending\.delete\(toDataPath\(oldData\)\)/, "改名时挪登记键");
  assert.match(INDEX, /this\.slashPending\.delete\(toDataPath\(item\.dataPath\)\)/, "删除白板时摘掉登记");
});

test("接线契约·i18n：新增失败提示双语齐备", () => {
  const zh = json("i18n/zh_CN.json");
  const en = json("i18n/en_US.json");
  const key = "白板已保存，但插入文档失败：{msg}";
  assert.ok(key in zh, "zh_CN 缺键");
  assert.ok(key in en, "en_US 缺键");
  assert.equal(zh[key], key, "中文原文即 key");
  assert.notEqual(en[key], key, "英文必须是译文");
  assert.ok("已插入白板：{name}" in zh && "已插入白板：{name}" in en, "成功提示复用既有关键词条");
});
