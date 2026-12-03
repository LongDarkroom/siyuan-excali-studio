# 绘图 API 速查

> 源码依据：`src/studio/ea-api.ts`（`EaApi` 接口）、`src/studio/ea-element.ts`（`ElementSpec` / `makeElement`）。
> 两条路线都可能需要：**路线 A** 用 CLI plan 字段；**路线 B** 用元素工厂。

## 一、路线 A：CLI plan 字段（excali-board.mjs）

```json
{
  "title": "标题", "caption": "一行小字", "preset": "pencil",
  "layout": "lr",
  "nodes": [
    { "id": "a", "label": "节点文字", "shape": "rounded", "group": "g1", "rank": 0, "order": 0 }
  ],
  "edges": [ { "from": "a", "to": "b", "label": "是" }, "b->c" ],
  "groups": { "g1": "组框标题" }
}
```

- `nodes` 可写字符串或对象；`label` 必填；`note` 换行附在下。
- `shape`：`rounded`（默认）/ `rectangle` / `ellipse` / `diamond` / `text`。
- `edges`：`"a->b"` / `["a","b","标签"]` / `{from,to,label}`；端点可用 id 或完全相同的 label。
- `layout`：`lr`（流程）/ `tb`（层级）/ `grid`（并列）/ `radial`（脑图）。
- `preset`：`pencil`（黑白手绘，默认）/ `marker`（彩色马克笔）/ `blueprint`（蓝线技术图）/ 风格包名。
- `rank` 钉层、`order` 定层内顺序；写错忽略并记入 `warnings`。
- **上限**：40 节点 / 80 边 / 单标签 200 字。超了拆图。
- 风格包放 `$WS/data/assets/excali-styles/`，`extends` 继承基线；`--list-styles` 核对。

## 二、路线 B：元素工厂 `makeElement(spec)` / `ea.*`

### ElementSpec 字段（`makeElement` 与 `ea.add*` 共用）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `type` | `rectangle`/`diamond`/`ellipse`/`arrow`/`line`/`text`/`frame`/`image` | 必填（`ea.addRect` 等已内置 type） |
| `x`,`y` | number | 必填，绝对坐标 |
| `width`,`height` | number | 尺寸。⚠️ **text 的 `height` 必须 = `fontSize × lineHeight × 行数`**，只给单行高度会裁掉第二行（pitfalls #11） |
| `angle` | number | 旋转弧度 |
| `text` | string | 文本元素文字（支持 `\n` 多行；每多一行，`height` 要同步加一行高） |
| `fontSize` | number | 字号 |
| `fontFamily` | number | 字体 id，见 `fonts.md` |
| `textAlign` | `left`/`center`/`right` | 对齐（⚠️ x 是文字框左边缘，见 pitfalls） |
| `strokeColor` / `backgroundColor` | string | 描边/填充色 |
| `fillStyle` | `solid`/`hachure`/`cross-hatch` | 填充方式，信息图用 `solid` |
| `strokeWidth` | number | 线宽；`0.6`–`1.2` 适合信息图 |
| `strokeStyle` | `solid`/`dashed`/`dotted` | 虚线提示框用 `dashed` |
| `roughness` | number | 手绘抖动；信息图 `0.8`–`1.1`，规整图 `0` |
| `opacity` | number | 透明度 |
| `points` | `[number,number][]` | arrow/line 相对折点，默认 `[[0,0],[width,height]]` |
| `roundness` | `{type:number}`/`null` | `null`=直角，`{type:3}`=大圆角 |
| `startArrowhead`/`endArrowhead` | string/`null` | 箭头端点 |
| `name` | string | frame 名称 |
| `link` | string/`null` | `siyuan:doc/<ID>` 点击跳文档 |
| `groupIds` / `frameId` | string[] / string | 分组 / 归属画框 |
| `boundElements` / `containerId` | — | 文字绑定容器 |
| `lineHeight` / `verticalAlign` / `autoResize` | — | 文本排版 |
| `startBinding` / `endBinding` | — | 箭头绑定元素 |

### `ea.*` 方法集（画布内脚本用，来自 `EaApi`）

```js
// 创建（返回 id；addImage 异步）
ea.addRect(spec) ea.addDiamond(spec) ea.addEllipse(spec)
ea.addArrow(spec) ea.addLine(spec) ea.addText(spec) ea.addFrame(spec)
ea.addImage(dataURL, {x,y,width?,height?})  // Promise<string>

// 场景
ea.getElements() ea.getElement(id) ea.addElements(specs) ea.deleteElements(ids)
ea.reorderElements(order) ea.clear() ea.selectElements(ids)
ea.setStyle(ids|"selection", patch) ea.setText(id, text)

// 视图
ea.zoomToFit() ea.scrollToElement(id) ea.getBackground() ea.setBackground(color)
ea.getViewMode() ea.setViewMode(on)

// 链接 / 导出 / 宿主
ea.setLink(ids, link) ea.getLink(id)
ea.exportSVG(scale?, ids?) ea.exportPNG(scale?, ids?)  // Promise<Blob>
ea.save() ea.notify(msg) ea.getDocMarkdown() ea.getSelectedText()
ea.listFiles(dir?) ea.addImageFromFile(path, at)
```

`StylePatch` = `ElementSpec` 的子集：`strokeColor`/`backgroundColor`/`fillStyle`/`strokeWidth`/`strokeStyle`/`roughness`/`opacity`/`fontSize`/`fontFamily`/`textAlign`/`width`/`height`/`startArrowhead`/`endArrowhead`。

### 两条路线的取舍

- 路线 B 在 Node 里**无头生成**：直接 `import { makeElement } from '.../ea-element.ts'` 和
  `import { encodeSvgPayload } from '.../scene-codec.ts'`，不经过 `ea.*`（后者运行在画布浏览器里）。
- `ea.*` 用于**画布内脚本**（`new Function` 注入 `ea`）；无头生成用 `makeElement` + 编码器。
