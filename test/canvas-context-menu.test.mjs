// 画布右键菜单（2026-11-25）：把「思源动作」注入 vendor 的 ul.context-menu 之后，
// 必须重新把菜单钳进视口——vendor 的 popover 位置是按注入前的高度算的。
//
// 实测依据（1440×900 与 1366×768 都稳定复现）：注入「新建思源链接…」+ 分隔线后
// 菜单比 vendor 预估的高 33px，点在画面下半屏时底部溢出 27px，「锁定」被切掉半行。
// 这里锁三条最容易被改坏的点：
//   ① 注入后必须调钳位（顺序在 insertBefore 之后）；
//   ② 钳位用的是 offsetHeight，不是 getBoundingClientRect 的 height
//      （菜单有 scale(0.985) 入场动画，rect 量出来偏小）；
//   ③ 回写的是 popover 的 top，且用矩形差求溢出量（不假设 absolute / fixed）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SHELL = readFileSync(resolve(ROOT, "src/studio/CanvasContextMenu.tsx"), "utf8");

test("注入菜单项后必须重新钳位（vendor 按注入前高度定位）", () => {
  const insertAt = SHELL.indexOf("menu.insertBefore(frag, menu.firstChild)");
  assert.ok(insertAt > 0, "找不到注入点 insertBefore");
  const after = SHELL.slice(insertAt, insertAt + 200);
  assert.match(after, /clampMenuIntoViewport\(menu\)/, "注入后必须紧跟 clampMenuIntoViewport(menu)");
});

test("钳位口径：offsetHeight + popover 矩形差 + 8px 边距", () => {
  const at = SHELL.indexOf("export function clampMenuIntoViewport");
  assert.ok(at > 0, "缺少 clampMenuIntoViewport");
  const body = SHELL.slice(at, at + 1200);
  assert.match(body, /menu\.offsetHeight/, "高度要用 offsetHeight（入场动画带 scale，rect 会偏小）");
  assert.match(body, /pop\.getBoundingClientRect\(\)\.top/, "偏移量要用 popover 的矩形求差");
  assert.match(body, /window\.innerHeight/, "要有视口下沿判断");
  assert.match(body, /pop\.style\.top\s*=/, "要回写 popover 的 top");
  // 不该出现「按 rect.height 算」的写法（会和动画打架）
  assert.equal(/menu\.getBoundingClientRect\(\)\.height/.test(body), false, "不许用 rect.height 当菜单高度");
});
