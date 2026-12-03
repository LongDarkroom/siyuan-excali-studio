# 白板文件格式与编解码

> 源码依据：`src/studio/scene-codec.ts`、`src/studio/ai/headless.ts`。

## 白板长什么样

一个 `.svg` 文件 = **可见 SVG 图 + 内嵌的场景 JSON**。
场景 JSON 经 deflate 压缩 + base64 藏在 `<metadata>` 里，Excalidraw 打开时读它还原可编辑图元。

- 场景标记：`svg-source:excalidraw`（`SCENE_MARKER`）
- 载荷类型：`application/vnd.excalidraw+json`
- 版本：≥2 是 base64（包装 JSON）；版本 1 是 base64(utf8 JSON) 不解压
- `BuiltScene` 结构：`{ elements: [...], appState: {...}, files: {...} }`

**所以：不要手改 SVG 里 base64 的 payload**——缩略图、导出、同语义去重都会对不上。要改就改真源（生成器/计划/编辑器）。

## 四个编码/解码入口（import 自 `scene-codec.ts`）

```ts
import {
  hasEmbeddedScene,   // (svgText) => boolean，是否有内嵌场景标记
  hasNonEmptyScene,   // (svgText) => boolean，是否可编辑且非空白
  decodeSvgPayload,   // (svgText) => ScenePayload，解出 {elements, appState, files}
  encodeSvgPayload,   // (scene: EncodableScene) => string，生成带内嵌场景的 SVG 文本
} from '<插件目录>/src/studio/scene-codec.ts';
```

另有 `persistableAppState(appState)` 用于过滤可持久化的 appState 字段。

## 无头生成链路（已验证）

```js
// Node 22.6+，用 --experimental-strip-types 直接 import .ts
import { makeElement } from '<插件目录>/src/studio/ea-element.ts';
import { encodeSvgPayload } from '<插件目录>/src/studio/scene-codec.ts';
import { writeFileSync } from 'node:fs';

const el = makeElement({ type:'rectangle', x:0, y:0, width:100, height:80, backgroundColor:'#aabbcc' });
const svg = encodeSvgPayload({ elements:[el], appState:{ viewBackgroundColor:'#fff' }, files:{} });
writeFileSync('<WS>/data/assets/excali/标题.svg', svg);
```

- 元素工厂 `makeElement` 会自动补 `id`、`index`、`version`、默认字段（见 `ea-element.ts`）。
- 落盘目录：`$WS/data/assets/excali/`；写前确保目录存在。
- 元素数组顺序 = z 序；`index` 字段由 `headless.ts` 的 `reindex()` 按序生成。

## 回读校验三段式（生成后必做）

```js
import { readFileSync } from 'node:fs';
import { decodeSvgPayload, hasNonEmptyScene } from '<插件目录>/src/studio/scene-codec.ts';

const svg = readFileSync(boardPath, 'utf8');
const scene = decodeSvgPayload(svg);
console.log({
  editable: hasNonEmptyScene(svg),                       // ① 可编辑且非空
  elements: scene.elements.length,                        // ② 图元数量合理
  bad: scene.elements.filter(e => !e.id || e.x === undefined).length,  // ③ 无坏图元
  fonts: scene.elements.filter(e => e.type==='text')
          .reduce((m,e)=>(m[e.fontFamily]=(m[e.fontFamily]||0)+1,m),{}), // ④ 字体符合预期
});
```

**合格线**：`editable=true`、`bad=0`、字体统计和你设计要求一致（如印刷体图应全是 `2`）。

## 编辑器覆盖陷阱

白板正开在思源里时，编辑器停手约 1 秒就自动保存，会覆盖脚本从磁盘写的文件。
- 生成/修改前先让用户**关闭该白板页签**；
- 或改走思源内置智能体的 `excali_draw_board` / MCP `excali_file_draw_board`，在画布里实时绘制。

## PNG 载荷

`decodePngPayload(pngBytes)` / `hasSceneInImage(bytes)` / `encodePngPayloadJson(scene)` 对应 PNG 图片里内嵌场景（导出图片再用）。日常生成白板用 SVG 即可。
