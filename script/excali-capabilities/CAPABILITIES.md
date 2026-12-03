# excali-studio 能力总览（AI 画图必读）

> 这是你读本插件的**唯一入口**。读完这一页，你就知道"画什么 → 走哪条路 → 接着读哪个文件"。
> 不要通读插件源码；下面各速查文件已经把需要的能力抽出来了，且随插件升级。

## 0. 先定路线（最重要，第一步就要选对）

插件有**两条**画图路线。选错路线 = 画不出想要的图。按下表判断：

| 判据 | 路线 A · 高层 CLI | 路线 B · 底层生成器 |
| --- | --- | --- |
| 怎么画 | 写 plan JSON，交给 `excali-board.mjs` 自动布局 | 脚本调元素工厂 `makeElement` + 编码器 `encodeSvgPayload`，按绝对坐标画 |
| 适合 | 流程图、架构图、脑图、对比图 | 高密度信息图、对齐参考图、多分支自定义版式、城市地图 |
| 规模 | 节点 ≤ 40、边 ≤ 80 | 无上限（注意白板性能） |
| 形状 | 圆角/矩形/椭圆/菱形/文字，5 种 | 任意（矩形/线/箭头/椭圆/菱形/文字/画框/图片） |
| 坐标 | 不写，自动布局 | 全手写，精确可控 |
| 节点文字 | 单行标签 | 多行、括号注释、富排版 |
|  prerequisite | Node 22.6+、源码安装版 | Node 22.6+、源码安装版、能 import `.ts` |
| 走哪条 | **默认先试这条** | 只有 A 做不到的才用它 |

**一句话判据**：
- 节点少、结构线性或树状、不需要对齐参考图 → **路线 A**
- 图很密、要精确坐标、要分支汇聚/括号注释、要"和这张图一样" → **路线 B**
- 已有白板要修缺陷 → 打磨流程（`excali-polish`）
- 画完不确定好不好 → 一律走统一验收闭环（见第 3 节）

> 历史教训：之前 AI 默认走路线 A 画高密度信息图，反复画不像，浪费多轮。
> 高密度信息图**必须**走路线 B，见 `recipes/recipe-9grid/`。

## 1. 按需读这些速查文件

| 文件 | 什么时候读 | 里面有什么 |
| --- | --- | --- |
| `fonts.md` | 要给文字指定字体、或纠结手写体/印刷体时 | 14 种字体清单、数字 id、中文回退规则、预览参数 |
| `api.md` | 两条路线都要读 | CLI plan 字段 + `ea.*`/`makeElement` API 签名与参数取值 |
| `scene.md` | 要生成/回读白板文件时 | 白板 = SVG + 内嵌 deflate 场景 JSON；编解码入口；校验三段式 |
| `pitfalls.md` | 动手前必读一遍 | 反复踩过的坑与正确做法（字体、坐标、emoji、描边、预览、覆盖…） |
| `recipes/` | 走路线 B 时 | 已验证跑通的生成器模板，复制后改数据即可 |

## 2. 三条路线的操作入口

### 路线 A · 高层 CLI
```bash
WS="<思源工作空间根，含 data/>"
CLI="$WS/data/plugins/siyuan-excali-studio/scripts/excali-board.mjs"
node "$CLI" list --workspace "$WS"                       # 看已有白板
node "$CLI" create --workspace "$WS" --plan /tmp/plan.json --title 标题
node "$CLI" append --workspace "$WS" --board "已有标题" --plan /tmp/plan.json
```
完整字段、预设、风格包、并发安全、失败处理见 `../excali-draw/SKILL.md`。

### 路线 B · 底层生成器
复制 `recipes/` 里的模板，改数据后跑：
```bash
node --experimental-strip-types <生成器>.mjs <大纲>.json
```
生成器内部链路（已验证）：import 插件的 `ea-element.ts` / `scene-codec.ts` → `makeElement` 造图元 → `encodeSvgPayload` 编码 → 写 `$WS/data/assets/excali/<标题>.svg`。

### 打磨已有白板
见 `../excali-polish/SKILL.md`：先 `audit.mjs` 体检 → 找真源改 → `render.mjs` 真字形验收。

## 3. 统一验收闭环（两条路线都必须过）

1. **回读校验**：用插件解码器确认 `editable=true`、图元合法、字体统计符合预期。
2. **手绘预览**：roughjs 渲染器出 PNG。印刷体图用 `--font sans`，手写体图用 `--font hand`。
   - 注意：插件预览脚本硬编码 Chrome 参数缺 `--no-sandbox`，需自己用带该参数的 Chrome 截图；它只画规整矩形，看不出手绘感。
3. **目检清单**：文字不溢出、无乱码、箭头落框边、重点唯一、有阅读顺序。

## 4. 关键约定（写在最前面，避免再犯）

- **字体写数字 id**，不写族名字符串；印刷体用 `2`/`9`，中文小字用 `101`/`102`，默认手写体是 `5`。
- **居中文字**：`textAlign:"center"` 时 `x` 是文字框**左边缘**、靠 `width` 居中，传中心点会右移溢出。
- **白板正开着别从脚本改文件**：编辑器自动保存会覆盖脚本写入。
- **emoji/特殊符号**在中文字体下会变方块，改用中文/英文。
- 细节全部见 `pitfalls.md`。
