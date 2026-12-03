/**
 * 现代城市俯视地图 · excali-studio 白板生成器（规整网格版 V2）
 *
 * 设计原则：严格方格路网，街区如表格单元格般规整填色，建筑统一对齐，
 * 无斜穿对角线、无随机散点。河流沿城市外围，画面干净克制。
 *
 * 运行： node generate-city-map.mjs
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { pathToFileURL } from "node:url";

const PLUGIN =
  process.env.EXCALI_PLUGIN ||
  "/Users/xieyue/Downloads/思源笔记/data/plugins/siyuan-excali-studio";
const OUT_DIR =
  process.env.EXCALI_OUT_DIR ||
  "/Users/xieyue/Downloads/思源笔记/data/assets/excali";
const OUT_FILE = `${OUT_DIR}/现代城市俯视地图.svg`;

const { makeElement } = await import(pathToFileURL(`${PLUGIN}/src/studio/ea-element.ts`).href);
const { encodeSvgPayload } = await import(pathToFileURL(`${PLUGIN}/src/studio/scene-codec.ts`).href);

/* ------------------------------------------------------------------ */
/* 配色（现代规划图，克制统一）                                          */
/* ------------------------------------------------------------------ */
const C = {
  bg: "#F6F8F5",
  land: "#ECEFE9",
  streetEdge: "#D3D9CF",
  street: "#FFFFFF",
  mainRoad: "#F6E7C4",
  mainRoadEdge: "#DCC37E",
  water: "#BBDDEB",
  waterEdge: "#84B8D0",
  wave: "#7FAEC7",
  res: "#F2DAA9",      // 住宅
  com: "#BACDEC",      // 商业
  cbd: "#9EB6E6",      // 中央商务
  ind: "#D2D5D2",      // 工业
  edu: "#CDBFE8",      // 教育
  park: "#C4E0B8",     // 公园
  tree: "#8CC17C",
  civic: "#EFAFA9",    // 公共设施
  ink: "#2E3A32",
  inkSoft: "#66736A",
  accent: "#C0493B",
};

const FUNC = {
  res:  { color: C.res,  name: "住宅区" },
  com:  { color: C.com,  name: "商业区" },
  cbd:  { color: C.cbd,  name: "中央商务区" },
  ind:  { color: C.ind,  name: "工业区" },
  edu:  { color: C.edu,  name: "教育区" },
  park: { color: C.park, name: "公园绿地" },
  water:{ color: C.water,name: "水域" },
  civic:{ color: C.civic,name: "公共设施" },
};

const els = [];
const add = (spec) => els.push(makeElement(spec));
const rect = (o) => add({ type: "rectangle", strokeWidth: 1, roughness: 0, backgroundColor: "transparent", strokeColor: C.streetEdge, roundness: null, ...o });
const ellipse = (o) => add({ type: "ellipse", strokeWidth: 1, roughness: 0, backgroundColor: "transparent", strokeColor: C.streetEdge, ...o });
const line = (o) => add({ type: "line", strokeWidth: 1, roughness: 0, strokeColor: C.streetEdge, ...o });
const text = (x, y, value, size = 18, color = C.ink, opts = {}) =>
  add({ type: "text", x, y, text: value, fontSize: size, strokeColor: color, fontFamily: 102, roughness: 0, autoResize: true, ...opts });

/* ------------------------------------------------------------------ */
/* 画布与城市底座                                                       */
/* ------------------------------------------------------------------ */
const W = 1920, H = 1240;
text(90, 46, "现代城市 · 俯视规划图", 42, C.ink);
text(94, 104, "CITY MASTER PLAN   ·   街区网格规划", 16, C.inkSoft);
text(W - 250, 54, "N ↑", 26, C.accent);
text(W - 250, 88, "指北", 13, C.inkSoft);

// 城市底框
const GX = 90, GY = 170, GW = 1680, GH = 850;
rect({ x: GX, y: GY, width: GW, height: GH, backgroundColor: C.land, strokeColor: C.streetEdge, strokeWidth: 2, roundness: { type: 3 } });

/* ------------------------------------------------------------------ */
/* 严格方格街区网格                                                     */
/* ------------------------------------------------------------------ */
const COLS = 6, ROWS = 4;
const ROAD = 30;                       // 街道宽
const PAD = 18;                        // 底框内边距
const innerW = GW - PAD * 2 - ROAD * (COLS - 1);
const innerH = GH - PAD * 2 - ROAD * (ROWS - 1);
const cellW = innerW / COLS;
const cellH = innerH / ROWS;
const cellX = (c) => GX + PAD + c * (cellW + ROAD);
const cellY = (r) => GY + PAD + r * (cellH + ROAD);

// 功能矩阵（6 列 × 4 行）
const grid = [
  ["res", "res", "com", "com", "ind", "ind"],
  ["res", "res", "cbd", "cbd", "ind", "com"],
  ["edu", "edu", "cbd", "park", "com", "com"],
  ["water","water","water","park", "com", "com"],
];

// 街道底色（整块白），街区色块盖上去，留出白色网格 = 街道
rect({ x: GX + PAD, y: GY + PAD, width: innerW + ROAD * (COLS - 1), height: innerH + ROAD * (ROWS - 1), backgroundColor: C.street, strokeColor: C.street, strokeWidth: 0, roundness: null });

// 主干道：中间一道横、一道纵（淡黄）
const midCol = 2, midRow = 1;
rect({ x: cellX(0) - ROAD / 2, y: cellY(midRow) - ROAD / 2, width: innerW + ROAD * (COLS - 1), height: ROAD, backgroundColor: C.mainRoad, strokeColor: C.mainRoadEdge, strokeWidth: 1, roundness: null });
rect({ x: cellX(midCol) - ROAD / 2, y: cellY(0) - ROAD / 2, width: ROAD, height: innerH + ROAD * (ROWS - 1), backgroundColor: C.mainRoad, strokeColor: C.mainRoadEdge, strokeWidth: 1, roundness: null });

/* ------------------------------------------------------------------ */
/* 每个街区：填功能色 + 规整建筑网格                                     */
/* ------------------------------------------------------------------ */
const colLetter = ["A", "B", "C", "D", "E", "F"];

function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.max(0, Math.min(255, (n >> 16) + amt));
  const g = Math.max(0, Math.min(255, ((n >> 8) & 255) + amt));
  const b = Math.max(0, Math.min(255, (n & 255) + amt));
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`;
}

function drawBuildings(x, y, w, h, color, bCols = 3, bRows = 2) {
  const gap = 9;
  const bw = (w - gap * (bCols + 1)) / bCols;
  const bh = (h - gap * (bRows + 1)) / bRows;
  const buildingColor = shade(color, -22); // 比街区底略深，形成建筑层次
  for (let r = 0; r < bRows; r++) {
    for (let c = 0; c < bCols; c++) {
      rect({
        x: x + gap + c * (bw + gap),
        y: y + gap + r * (bh + gap),
        width: bw,
        height: bh,
        backgroundColor: buildingColor,
        strokeColor: "rgba(0,0,0,0.14)",
        strokeWidth: 0.8,
        roundness: null,
      });
    }
  }
}

for (let r = 0; r < ROWS; r++) {
  for (let c = 0; c < COLS; c++) {
    const f = grid[r][c];
    const x = cellX(c), y = cellY(r);
    const meta = FUNC[f];

    if (f === "water") {
      rect({ x, y, width: cellW, height: cellH, backgroundColor: C.water, strokeColor: C.waterEdge, strokeWidth: 1, roundness: null });
      for (let i = 0; i < 4; i++) {
        const wy = y + 30 + i * 44;
        line({ x: x + 24, y: wy, points: [[0,0],[40,8],[80,0],[120,8]], strokeColor: C.wave, strokeWidth: 1.5 });
      }
    } else if (f === "park") {
      rect({ x, y, width: cellW, height: cellH, backgroundColor: C.park, strokeColor: C.tree, strokeWidth: 1, roundness: null });
      for (let tr = 0; tr < 3; tr++) {
        for (let tc = 0; tc < 4; tc++) {
          ellipse({ x: x + 26 + tc * 58, y: y + 26 + tr * 62, width: 22, height: 22, backgroundColor: C.tree, strokeColor: C.tree, strokeWidth: 0.5 });
        }
      }
    } else {
      rect({ x, y, width: cellW, height: cellH, backgroundColor: meta.color, strokeColor: "rgba(0,0,0,0.08)", strokeWidth: 0.6, roundness: null });
      drawBuildings(x, y, cellW, cellH, meta.color, 3, 2);
    }
    text(x + 8, y + 6, `${colLetter[c]}${r + 1}`, 14, "rgba(46,58,50,0.55)");
  }
}

/* ------------------------------------------------------------------ */
/* 河流：沿城市西侧外围流过，汇入西南水域街区（不横穿城市）              */
/* ------------------------------------------------------------------ */
const riverPts = [[0,0],[-40,150],[-24,300],[26,420],[70,520]];
add({
  type: "line", x: GX + 4, y: GY + 90,
  points: riverPts, strokeColor: C.water, strokeWidth: 40, roughness: 0, backgroundColor: C.water,
});
add({
  type: "line", x: GX + 4, y: GY + 90,
  points: riverPts, strokeColor: C.waterEdge, strokeWidth: 1, roughness: 0,
});

/* ------------------------------------------------------------------ */
/* 地标：编号圆点 + 名称（统一规格，放在对应街区中心）                    */
/* ------------------------------------------------------------------ */
const landmarks = [
  { c: 2, r: 1, name: "市政厅",   mark: "市", color: C.civic },
  { c: 4, r: 1, name: "中央车站", mark: "站", color: C.civic },
  { c: 1, r: 0, name: "市立医院", mark: "医", color: C.civic },
  { c: 0, r: 2, name: "综合大学", mark: "学", color: C.edu },
  { c: 5, r: 0, name: "国际机场", mark: "机", color: C.ind },
  { c: 4, r: 2, name: "体育中心", mark: "体", color: C.com },
  { c: 2, r: 3, name: "滨水码头", mark: "港", color: C.waterEdge },
];
for (const m of landmarks) {
  const cx = cellX(m.c) + cellW / 2;
  const cy = cellY(m.r) + cellH / 2;
  ellipse({ x: cx - 24, y: cy - 30, width: 48, height: 48, backgroundColor: m.color, strokeColor: C.inkSoft, strokeWidth: 1.5 });
  text(cx - 24 + 12, cy - 30 + 9, m.mark, 22, C.ink, { textAlign: "center", width: 24 });
  text(cx - 60, cy + 24, m.name, 15, C.ink, { textAlign: "center", width: 120 });
}

/* ------------------------------------------------------------------ */
/* 道路名称                                                            */
/* ------------------------------------------------------------------ */
text(cellX(0) + 10, cellY(midRow) - 40, "中央大道", 15, C.inkSoft);
text(cellX(midCol) + 34, cellY(0) + 10, "民生路", 15, C.inkSoft);

/* ------------------------------------------------------------------ */
/* 功能区索引表（呼应"表格"：色块 | 功能区 | 说明）                       */
/* ------------------------------------------------------------------ */
const TX = 90, TY = H - 210;
const legend = [
  ["res", "住宅区", "低密居住社区"],
  ["com", "商业区", "购物与商务"],
  ["cbd", "中央商务区", "办公与金融"],
  ["ind", "工业区", "制造与物流"],
  ["edu", "教育区", "院校与科研"],
  ["park", "公园绿地", "休闲与生态"],
  ["water", "水域", "河流与滨水"],
  ["civic", "公共设施", "政务与枢纽"],
];
const colW1 = 150, colW2 = 300, colW3 = 400;
const halfW = (colW1 + colW2 + colW3) / 2;
const headH = 40, rowH = 46;
rect({ x: TX, y: TY, width: colW1 + colW2 + colW3, height: headH, backgroundColor: "#DCE8F7", strokeColor: C.streetEdge, strokeWidth: 1, roundness: null });
text(TX + 16, TY + 10, "图例", 17, C.ink);
text(TX + colW1 + 16, TY + 10, "功能区", 17, C.ink);
text(TX + colW1 + colW2 + 16, TY + 10, "说明", 17, C.ink);
legend.forEach(([key, name, desc], i) => {
  const row = Math.floor(i / 2), col = i % 2;
  const rx = TX + col * halfW;
  const ry = TY + headH + row * rowH;
  rect({ x: rx, y: ry, width: halfW, height: rowH, backgroundColor: "#FFFFFF", strokeColor: C.streetEdge, strokeWidth: 0.8, roundness: null });
  rect({ x: rx + 16, y: ry + 11, width: 26, height: 26, backgroundColor: FUNC[key].color, strokeColor: C.streetEdge, strokeWidth: 0.8, roundness: null });
  text(rx + 54, ry + 13, name, 16, C.ink);
  text(rx + colW1 + 16, ry + 13, desc, 15, C.inkSoft);
});

/* ------------------------------------------------------------------ */
/* 比例尺                                                              */
/* ------------------------------------------------------------------ */
const SX = W - 560, SY = H - 70;
line({ x: SX, y: SY, points: [[0,0],[220,0]], strokeColor: C.ink, strokeWidth: 2 });
line({ x: SX, y: SY, points: [[0,-7],[0,7]], strokeColor: C.ink, strokeWidth: 2 });
line({ x: SX + 110, y: SY, points: [[0,-7],[0,7]], strokeColor: C.ink, strokeWidth: 2 });
line({ x: SX + 220, y: SY, points: [[0,-7],[0,7]], strokeColor: C.ink, strokeWidth: 2 });
text(SX, SY - 26, "0        500m       1km", 13, C.inkSoft);

/* ------------------------------------------------------------------ */
/* 组装场景并编码                                                       */
/* ------------------------------------------------------------------ */
els.forEach((el, i) => { el.index = `a${String(i + 1).padStart(8, "0")}`; });
const appState = { viewBackgroundColor: C.bg, gridSize: 20, gridStep: 5, gridModeEnabled: false };
const meta = encodeSvgPayload({ elements: els, appState, files: {} });

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const num = (n) => Number(n).toFixed(2);
function previewOf(el) {
  const common = `stroke="${esc(el.strokeColor)}" stroke-width="${num(el.strokeWidth)}" fill="${el.backgroundColor === "transparent" ? "none" : esc(el.backgroundColor)}" opacity="${num((el.opacity ?? 100) / 100)}"`;
  const t = el.type;
  if (t === "rectangle") {
    const r = el.roundness ? (el.roundness.type === 3 ? 14 : 8) : 0;
    return `<rect x="${num(el.x)}" y="${num(el.y)}" width="${num(el.width)}" height="${num(el.height)}" rx="${r}" ${common}/>`;
  }
  if (t === "ellipse") return `<ellipse cx="${num(el.x + el.width/2)}" cy="${num(el.y + el.height/2)}" rx="${num(el.width/2)}" ry="${num(el.height/2)}" ${common}/>`;
  if (t === "line" || t === "arrow") {
    const pts = (el.points || [[0,0],[el.width||0,el.height||0]]).map(p => `${num(el.x+p[0])},${num(el.y+p[1])}`).join(" ");
    return `<polyline points="${pts}" fill="none" stroke="${esc(el.strokeColor)}" stroke-width="${num(Math.max(1,el.strokeWidth))}" opacity="${num((el.opacity??100)/100)}" stroke-linecap="round" stroke-linejoin="round"/>`;
  }
  if (t === "text") {
    const fs = el.fontSize || 20;
    const lines = String(el.text || "").split("\n");
    const anchor = el.textAlign === "center" ? "middle" : el.textAlign === "right" ? "end" : "start";
    const tx = el.textAlign === "center" ? el.x + (el.width||0)/2 : el.textAlign === "right" ? el.x + (el.width||0) : el.x;
    const content = lines.map((ln, i) => `<tspan x="${num(tx)}" dy="${i === 0 ? 0 : fs*1.25}">${esc(ln)}</tspan>`).join("");
    return `<text x="${num(tx)}" y="${num(el.y + fs)}" text-anchor="${anchor}" font-family="sans-serif" font-size="${fs}" fill="${esc(el.strokeColor)}">${content}</text>`;
  }
  return "";
}

const pad = 40;
const preview = els.map(previewOf).join("");
const svgText =
  `<svg xmlns="http://www.w3.org/2000/svg" version="1.1" viewBox="${-pad} ${-pad} ${W + pad*2} ${H + pad*2}" width="${W + pad*2}" height="${H + pad*2}">` +
  meta +
  `<rect x="${-pad}" y="${-pad}" width="${W + pad*2}" height="${H + pad*2}" fill="${esc(C.bg)}"/>` +
  preview +
  `</svg>`;

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(OUT_FILE, svgText, "utf8");

console.log(JSON.stringify({
  ok: true, file: OUT_FILE, elements: els.length,
  bytes: Buffer.byteLength(svgText),
  types: [...new Set(els.map(e => e.type))],
}, null, 2));
