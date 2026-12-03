#!/usr/bin/env node
/**
 * 九宫格信息图 · excali-studio 白板生成器（v2 · 印刷体分栏分支版）
 *
 * 输入：大纲 JSON（见 references/outline-schema.md）
 * 输出：可被 excali-studio 打开、全部元素可编辑的 .svg 白板
 *
 * 用法：
 *   node --experimental-strip-types make-9grid.mjs <outline.json> [out.svg]
 *
 * v2 相对 v1 的关键修正（对照参考图 HYO5z7AasAAt8Jz）：
 *   1. 字体全部改为印刷体：id=2 Helvetica（中文由系统 PingFang 回退），
 *      不再用 5=Excalifont 手写 / 101=霞鹜文楷楷体。
 *   2. 每格支持 nodes+edges 的分栏分支结构（汇聚 / 分叉 / 双向 / 竖直），
 *      节点坐标为格内像素，边自动从节点边缘取连接点。
 *   3. 节点支持 sub 副文字（括号注释）、group 容器、db 圆柱、note 说明框。
 *   4. 兼容旧 flow schema（自动转成一条横排链）。
 *
 * 复用插件已验证的两条模块：元素工厂 ea-element.ts + 场景编码 scene-codec.ts。
 */
import { writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const argv = process.argv.slice(2);
const inFile = argv[0];
if (!inFile) {
  console.error("用法：node --experimental-strip-types make-9grid.mjs <outline.json> [out.svg]");
  process.exit(1);
}

const PLUGIN =
  process.env.EXCALI_PLUGIN ||
  "/Users/xieyue/Downloads/思源笔记/data/plugins/siyuan-excali-studio";
const OUT_DIR =
  process.env.EXCALI_OUT_DIR ||
  "/Users/xieyue/Downloads/思源笔记/data/assets/excali";

const { makeElement } = await import(pathToFileURL(`${PLUGIN}/src/studio/ea-element.ts`).href);
const { encodeSvgPayload } = await import(pathToFileURL(`${PLUGIN}/src/studio/scene-codec.ts`).href);

const outline = JSON.parse(readFileSync(inFile, "utf8"));
if (!outline.title || !Array.isArray(outline.cells) || outline.cells.length === 0) {
  console.error("大纲缺少 title 或 cells");
  process.exit(1);
}

/* ------------------------------------------------------------------ */
/* 视觉 token（固化，保证风格不漂移）                                    */
/* ------------------------------------------------------------------ */
const C = {
  bg: "#FFFFFF",
  card: "#FFFFFF",
  cardEdge: "#B9C2CE",
  ink: "#1A1D21",
  inkSoft: "#4B5563",
  note: "#2E3338",
  sub: "#5B6572",
  arrow: "#3F4750",
  accent: "#2F6FC0",
  dbFill: "#FFF0CF",
  dbEdge: "#D59B2B",
  hintFill: "#FFF8E2",
  hintEdge: "#D8B34A",
};

// 节点配色角色（低饱和柔和填充 + 同色描边）
const ROLE = {
  neutral: { fill: "#F2F4F7", stroke: "#5B6572", text: "#24292F" },
  blue:    { fill: "#CFE3FA", stroke: "#4C86C7", text: "#1B3E66" },
  green:   { fill: "#D8F0DC", stroke: "#4E9E5C", text: "#245C32" },
  yellow:  { fill: "#FFF0C4", stroke: "#C9A227", text: "#6B5210" },
  purple:  { fill: "#E9DEF7", stroke: "#8B6FC4", text: "#4B3672" },
  pink:    { fill: "#FADDE5", stroke: "#D07891", text: "#7A3146" },
  orange:  { fill: "#FFE3C7", stroke: "#D98432", text: "#7A4A12" },
  group:   { fill: "#EAF2FE", stroke: "#4C86C7", text: "#243B55" },
};
const roleOf = (r) => ROLE[r] || ROLE.neutral;

// 字体：id=2 Helvetica（印刷无衬线，中文系统回退 PingFang SC）—— 参考图的印刷体小字
// 预览工具必须用 --font sans，不能用 --font hand（那是手写体）
const F = { title: 2, node: 2, sub: 2, note: 2, hint: 2 };

/* ------------------------------------------------------------------ */
/* 元素收集                                                            */
/* ------------------------------------------------------------------ */
const els = [];
const add = (spec) => els.push(makeElement(spec));
const rect = (o) =>
  add({
    type: "rectangle", strokeWidth: 1.3, roughness: 0.85, backgroundColor: "transparent",
    strokeColor: C.cardEdge, roundness: { type: 3 }, ...o,
  });
const ellipse = (o) =>
  add({ type: "ellipse", strokeWidth: 1.2, roughness: 0.85, backgroundColor: "transparent", strokeColor: C.cardEdge, ...o });
const arrowLine = (o) =>
  add({ type: "arrow", strokeWidth: 1.35, roughness: 0.85, strokeColor: C.arrow, endArrowhead: "arrow", backgroundColor: "transparent", ...o });
const text = (x, y, value, size, color, opts = {}) => {
  // ⚠️ height 必须按行数给足：画布按 element.height 裁剪文本框，
  // 多行文字写成单行高度会被切掉第二行（2026-12-03 实测 bug）。
  const lhMul = opts.lineHeight || 1.25;
  const lines = String(value).split("\n").length;
  return add({
    type: "text", x, y, text: value, fontSize: size, strokeColor: color,
    fontFamily: F.note, roughness: 0, autoResize: true,
    height: size * lhMul * lines,
    ...opts,
  });
};

/* ------------------------------------------------------------------ */
/* 文本宽度估算与换行                                                   */
/* ------------------------------------------------------------------ */
const charW = (ch, fs) => {
  const c = ch.charCodeAt(0);
  if (c >= 0x2e80) return fs;                    // CJK
  if (ch === " ") return fs * 0.3;
  if (/[0-9]/.test(ch)) return fs * 0.6;
  if (/[A-Z]/.test(ch)) return fs * 0.68;
  return fs * 0.55;
};
const textW = (s, fs) => [...s].reduce((a, ch) => a + charW(ch, fs), 0);

function wrap(text, maxW, fs) {
  const lines = [];
  let cur = "";
  let w = 0;
  for (const ch of String(text)) {
    if (ch === "\n") { lines.push(cur); cur = ""; w = 0; continue; }
    const cw = charW(ch, fs);
    if (w + cw > maxW && cur) { lines.push(cur); cur = ""; w = 0; }
    cur += ch; w += cw;
  }
  if (cur) lines.push(cur);
  return lines;
}

/* ------------------------------------------------------------------ */
/* 画布与格子尺寸                                                       */
/* ------------------------------------------------------------------ */
const n = outline.cells.length;
const columns = outline.columns || (n <= 4 ? 2 : n <= 9 ? 3 : 4);
const rows = Math.ceil(n / columns);
const M = 60;
const GAP_X = 24;
const GAP_Y = 24;
const W = outline.width || 2400;
const HEADER = 152;
const CELL_H = outline.cellHeight || 448;

const cellW = (W - 2 * M - (columns - 1) * GAP_X) / columns;
const H = HEADER + rows * CELL_H + (rows - 1) * GAP_Y + M;
const cellX = (c) => M + c * (cellW + GAP_X);
const cellY = (r) => HEADER + r * (CELL_H + GAP_Y);
const PAD = 20;

/* ------------------------------------------------------------------ */
/* 页眉                                                                */
/* ------------------------------------------------------------------ */
text(0, 30, outline.title, 46, C.ink, { textAlign: "center", width: W, fontFamily: F.title });
if (outline.subtitle) {
  text(0, 98, outline.subtitle, 21, C.inkSoft, { textAlign: "center", width: W, fontFamily: F.note });
}

/* ------------------------------------------------------------------ */
/* 节点渲染                                                            */
/* ------------------------------------------------------------------ */
// 返回节点的实际边框（供边连接用）
function renderNode(node, ox, oy) {
  const x = ox + node.x;
  const y = oy + node.y;
  const w = node.w;
  const h = node.h;
  const shape = node.shape || "box";
  const role = roleOf(node.role);
  const fs = node.fs || 16;
  const subFs = node.subFs || 13;

  if (shape === "db") {
    const capH = 22;
    ellipse({ x, y, width: w, height: capH, backgroundColor: role.fill, strokeColor: role.stroke, strokeWidth: 1.5, roughness: 0.9 });
    rect({ x, y: y + capH / 2, width: w, height: h - capH / 2, backgroundColor: role.fill, strokeColor: role.stroke, strokeWidth: 1.5, roughness: 0.9, roundness: null });
    ellipse({ x, y: y + h - capH, width: w, height: capH, backgroundColor: role.fill, strokeColor: role.stroke, strokeWidth: 1.5, roughness: 0.9 });
    const lines = wrap(String(node.t || ""), w - 14, fs);
    const all = [...lines];
    if (node.s) all.push(...wrap(String(node.s), w - 14, subFs));
    const lh = fs * 1.18;
    const ty = y + h / 2 - (all.length * lh) / 2 + 3;
    all.forEach((ln, i) => {
      const isSub = i >= lines.length;
      text(x, ty + i * lh, ln, isSub ? subFs : fs, isSub ? role.text : role.text, {
        textAlign: "center", width: w, fontFamily: isSub ? F.sub : F.node,
      });
    });
  } else if (shape === "group") {
    // 容器：外框 + 标题 + 内部彩色条目
    rect({ x, y, width: w, height: h, backgroundColor: role.fill, strokeColor: role.stroke, strokeWidth: 1.5, roughness: 0.85, roundness: { type: 3 },
      ...(node.dashed ? { strokeStyle: "dashed" } : {}) });
    let cy = y + 10;
    if (node.t) {
      text(x, cy, node.t, fs, role.text, { textAlign: "center", width: w, fontFamily: F.node });
      cy += fs * 1.25 + 8;
    }
    for (const item of node.items || []) {
      const ir = roleOf(item.role);
      const ih = item.h || 34;
      const iw = w - 20;
      rect({ x: x + 10, y: cy, width: iw, height: ih, backgroundColor: ir.fill, strokeColor: ir.stroke, strokeWidth: 1.2, roughness: 0.8, roundness: { type: 3 } });
      // 自动缩小字号，确保最长的一行也能放进 item 宽度（参考图这类容器文字偏小）
      let ifs = item.fs || subFs + 1;
      const raw = String(item.t || "");
      while (ifs > 9 && raw.split("\n").some((seg) => textW(seg, ifs) > iw - 10)) ifs -= 1;
      const il = wrap(raw, iw - 10, ifs);
      const ilh = ifs * 1.08;
      const iy = cy + ih / 2 - (il.length * ilh) / 2 + 2;
      il.forEach((ln, k) => text(x + 10, iy + k * ilh, ln, ifs, ir.text, { textAlign: "center", width: iw, fontFamily: F.node }));
      cy += ih + 5;
    }
  } else if (shape === "note") {
    // 说明框：多行文字
    rect({ x, y, width: w, height: h, backgroundColor: role.fill, strokeColor: role.stroke, strokeWidth: 1.2, roughness: 0.8, roundness: { type: 3 } });
    const lines = [];
    for (const t of node.lines || []) lines.push(...wrap(t, w - 16, subFs + 1));
    const lh = (subFs + 1) * 1.22;
    const ty = y + h / 2 - (lines.length * lh) / 2 + 2;
    lines.forEach((ln, i) => text(x + 8, ty + i * lh, ln, subFs + 1, role.text, { fontFamily: F.note }));
  } else {
    // 普通 box / pill
    const r = shape === "pill" ? { type: 3 } : { type: 3 };
    rect({ x, y, width: w, height: h, backgroundColor: role.fill, strokeColor: role.stroke,
      strokeWidth: node.sw || 1.4, roughness: 0.9, roundness: r,
      ...(node.dashed ? { strokeStyle: "dashed" } : {}) });
    const tLines = wrap(String(node.t || ""), w - 12, fs);
    const sLines = node.s ? wrap(String(node.s), w - 12, subFs) : [];
    const all = [...tLines, ...sLines];
    const lhT = fs * 1.12;
    const lhS = subFs * 1.1;
    const totalH = tLines.length * lhT + sLines.length * lhS;
    let ty = y + h / 2 - totalH / 2 + 2;
    tLines.forEach((ln) => { text(x, ty, ln, fs, role.text, { textAlign: "center", width: w, fontFamily: F.node }); ty += lhT; });
    sLines.forEach((ln) => { text(x, ty, ln, subFs, role.text, { textAlign: "center", width: w, fontFamily: F.sub }); ty += lhS; });
  }
  return { x, y, w, h };
}

/* ------------------------------------------------------------------ */
/* 边渲染（自动取节点边缘连接点）                                        */
/* ------------------------------------------------------------------ */
function renderEdge(edge, boxes, ox, oy, idx) {
  const from = boxes[edge.from];
  const to = boxes[edge.to];
  if (!from || !to) return;
  const dir = edge.dir || (Math.abs((from.x + from.w / 2) - (to.x + to.w / 2)) >= Math.abs((from.y + from.h / 2) - (to.y + to.h / 2)) ? "h" : "v");
  const both = edge.both ? "arrow" : null;
  const bothStart = edge.both ? "arrow" : null;
  if (dir === "h") {
    const rightToLeft = from.x + from.w / 2 <= to.x + to.w / 2;
    const x0 = rightToLeft ? from.x + from.w : from.x;
    const x1 = rightToLeft ? to.x : to.x + to.w;
    const y0 = from.y + from.h / 2;
    const y1 = to.y + to.h / 2;
    const bend = edge.bend || 0;
    const mx = x0 + (x1 - x0) / 2 + bend;
    add({
      type: "arrow", x: x0, y: y0,
      points: [[0, 0], [mx - x0, 0], [mx - x0, y1 - y0], [x1 - x0, y1 - y0]],
      strokeColor: edge.color || C.arrow, strokeWidth: edge.sw || 1.35, roughness: 0.85,
      startArrowhead: bothStart, endArrowhead: edge.noArrow ? null : "arrow",
      backgroundColor: "transparent",
      ...(edge.dashed ? { strokeStyle: "dashed" } : {}),
    });
  } else {
    const topToBottom = from.y + from.h / 2 <= to.y + to.h / 2;
    const y0 = topToBottom ? from.y + from.h : from.y;
    const y1 = topToBottom ? to.y : to.y + to.h;
    const x0 = from.x + from.w / 2;
    const x1 = to.x + to.w / 2;
    const my = y0 + (y1 - y0) / 2;
    add({
      type: "arrow", x: x0, y: y0,
      points: [[0, 0], [0, my - y0], [x1 - x0, my - y0], [x1 - x0, y1 - y0]],
      strokeColor: edge.color || C.arrow, strokeWidth: edge.sw || 1.35, roughness: 0.85,
      startArrowhead: bothStart, endArrowhead: edge.noArrow ? null : "arrow",
      backgroundColor: "transparent",
      ...(edge.dashed ? { strokeStyle: "dashed" } : {}),
    });
  }
}

/* ------------------------------------------------------------------ */
/* 逐格绘制                                                            */
/* ------------------------------------------------------------------ */
outline.cells.forEach((cell, i) => {
  const col = i % columns;
  const row = Math.floor(i / columns);
  const x = cellX(col);
  const y = cellY(row);
  const no = cell.no ?? i + 1;

  // 卡片底板
  rect({ x, y, width: cellW, height: CELL_H, backgroundColor: C.card, strokeColor: C.cardEdge, strokeWidth: 1.2, roughness: 0.8 });

  // 卡片标题
  const en = cell.en ? `（${cell.en}）` : "";
  const head = `${no}. ${cell.title}${en}`;
  text(x + PAD, y + 16, head, cell.headFs || 24, C.ink, { fontFamily: F.title, width: cellW - 2 * PAD });

  // 把旧 flow schema 转成 nodes+edges（横向链）
  let nodes = cell.nodes;
  let edges = cell.edges || [];
  if (!nodes && cell.flow && cell.flow.length) {
    nodes = cell.flow.map((nd, k) => ({
      id: `n${k}`, t: nd.text, role: nd.style,
      x: PAD + k * ((cellW - 2 * PAD) / cell.flow.length),
      y: 96, w: (cellW - 2 * PAD) / cell.flow.length - 12, h: 46,
    }));
    edges = nodes.slice(1).map((nd, k) => ({ from: `n${k}`, to: `n${k + 1}` }));
  }

  const boxes = {};
  for (const node of nodes || []) boxes[node.id] = renderNode(node, x, y);
  for (const edge of edges) renderEdge(edge, boxes, x, y, 0);

  // 要点栏：右侧（默认）或底部虚线框（notesBox）
  const noteFs = cell.noteFs || 15;
  if (cell.notes && cell.notes.length && cell.notesBox) {
    const bw = cellW - 2 * PAD;
    const bh = cell.notesBoxH || 108;
    const by = y + CELL_H - bh - 16;
    rect({ x: x + PAD, y: by, width: bw, height: bh, backgroundColor: "#FAFBFC", strokeColor: "#C8CFD8", strokeWidth: 1.1, roughness: 0.7, strokeStyle: "dashed", roundness: { type: 3 } });
    let ny = by + 12;
    for (const note of cell.notes) {
      const lines = wrap("· " + note, bw - 24, noteFs);
      text(x + PAD + 12, ny, lines.join("\n"), noteFs, C.note, { fontFamily: F.note, lineHeight: 1.22, width: bw - 24 });
      ny += lines.length * noteFs * 1.22 + 6;
    }
  } else if (cell.notes && cell.notes.length) {
    const notesX = cell.notesX ?? cellW - 176;
    const notesW = cell.notesW ?? 160;
    let ny = y + 92;
    for (const note of cell.notes) {
      const lines = wrap("· " + note, notesW, noteFs);
      text(x + notesX, ny, lines.join("\n"), noteFs, C.note, {
        fontFamily: F.note, lineHeight: 1.24, width: notesW,
      });
      ny += lines.length * noteFs * 1.24 + 8;
    }
  }

  // 底部虚线提示框
  if (cell.hint) {
    const hy = y + CELL_H - 76;
    rect({ x: x + PAD, y: hy, width: cellW - 2 * PAD, height: 58, backgroundColor: C.hintFill, strokeColor: C.hintEdge, strokeWidth: 1.2, roughness: 0.8, strokeStyle: "dashed", roundness: { type: 3 } });
    const hl = wrap(String(cell.hint), cellW - 2 * PAD - 28, 14);
    const lh = 17;
    const ty = hy + 29 - (hl.length * lh) / 2 - 2;
    text(x + PAD + 14, ty, hl.join("\n"), 14, "#7A5A12", { fontFamily: F.hint, lineHeight: lh / 14, width: cellW - 2 * PAD - 28 });
  }
});

/* ------------------------------------------------------------------ */
/* 组装场景并编码（可编辑层）                                            */
/* ------------------------------------------------------------------ */
els.forEach((el, i) => { el.index = `a${String(i + 1).padStart(8, "0")}`; });
const appState = { viewBackgroundColor: C.bg, gridSize: 20, gridStep: 5, gridModeEnabled: false };
const meta = encodeSvgPayload({ elements: els, appState, files: {} });

/* ------------------------------------------------------------------ */
/* 浏览器直接打开时的预览层                                             */
/* ------------------------------------------------------------------ */
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const num = (v) => Number(v).toFixed(2);
function previewOf(el) {
  const common = `stroke="${esc(el.strokeColor)}" stroke-width="${num(el.strokeWidth)}" fill="${el.backgroundColor === "transparent" ? "none" : esc(el.backgroundColor)}" opacity="${num((el.opacity ?? 100) / 100)}"${el.strokeStyle === "dashed" ? ' stroke-dasharray="7 5"' : ""}`;
  const t = el.type;
  if (t === "rectangle") {
    const r = el.roundness ? (el.roundness.type === 3 ? 14 : 8) : 0;
    return `<rect x="${num(el.x)}" y="${num(el.y)}" width="${num(el.width)}" height="${num(el.height)}" rx="${r}" ${common}/>`;
  }
  if (t === "ellipse") return `<ellipse cx="${num(el.x + el.width / 2)}" cy="${num(el.y + el.height / 2)}" rx="${num(el.width / 2)}" ry="${num(el.height / 2)}" ${common}/>`;
  if (t === "line" || t === "arrow") {
    const pts = (el.points || [[0, 0], [el.width || 0, el.height || 0]]).map((p) => `${num(el.x + p[0])},${num(el.y + p[1])}`).join(" ");
    const marker = el.endArrowhead === "arrow" ? ' marker-end="url(#ah)"' : "";
    return `<polyline points="${pts}" fill="none" stroke="${esc(el.strokeColor)}" stroke-width="${num(Math.max(1, el.strokeWidth))}" opacity="${num((el.opacity ?? 100) / 100)}" stroke-linecap="round" stroke-linejoin="round"${marker}/>`;
  }
  if (t === "text") {
    const fs = el.fontSize || 20;
    const lh = fs * (el.lineHeight || 1.25);
    const lines = String(el.text || "").split("\n");
    const anchor = el.textAlign === "center" ? "middle" : el.textAlign === "right" ? "end" : "start";
    const tx = el.textAlign === "center" ? el.x + (el.width || 0) / 2 : el.textAlign === "right" ? el.x + (el.width || 0) : el.x;
    const content = lines.map((ln, i) => `<tspan x="${num(tx)}" dy="${i === 0 ? 0 : num(lh)}">${esc(ln)}</tspan>`).join("");
    return `<text x="${num(tx)}" y="${num(el.y + fs)}" text-anchor="${anchor}" font-family="Helvetica Neue,Helvetica,Arial,PingFang SC,sans-serif" font-size="${fs}" fill="${esc(el.strokeColor)}">${content}</text>`;
  }
  return "";
}

const pad = 40;
const preview = els.map(previewOf).join("");
const safeName = String(outline.title).replace(/[\\/:*?"<>|]/g, "_").slice(0, 60);
const outFile = argv[1] || `${OUT_DIR}/${safeName}.svg`;
const svgText =
  `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" viewBox="${-pad} ${-pad} ${W + pad * 2} ${H + pad * 2}" width="${W + pad * 2}" height="${H + pad * 2}">` +
  `<defs><marker id="ah" markerWidth="10" markerHeight="10" refX="9" refY="3" orient="auto" markerUnits="strokeWidth"><path d="M0,0 L0,6 L9,3 z" fill="#3F4750"/></marker></defs>` +
  meta +
  `<rect x="${-pad}" y="${-pad}" width="${W + pad * 2}" height="${H + pad * 2}" fill="${esc(C.bg)}"/>` +
  preview +
  `</svg>`;

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(outFile, svgText, "utf8");

console.log(JSON.stringify({
  ok: true, file: outFile, elements: els.length,
  grid: `${columns}x${rows}`, canvas: `${W}x${H}`,
  bytes: Buffer.byteLength(svgText),
  types: [...new Set(els.map((e) => e.type))],
}, null, 2));
