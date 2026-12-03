# 配方：九宫格信息图（路线 B）

高质量信息图的**首选模板**。3×3（或 2/4 列）圆角卡片，每格是三栏分支结构：左输入 → 中处理 → 右输出，带汇聚/分叉箭头、括号注释、要点栏、数据库圆柱、虚线提示框。字体默认全用印刷体 `2=Helvetica`（用户偏好）。

## 跑通

```bash
node --experimental-strip-types make-9grid.mjs outline.example.json
# 可选环境变量：
#   EXCALI_PLUGIN=<插件目录>   EXCALI_OUT_DIR=<白板输出目录>
```

输出：`$EXCALI_OUT_DIR/<title>.svg`。

## 改数据复用（不用改生成器）

改 `outline.example.json`：

- `title` / `subtitle`：整图标题、副标题。
- `cells[]`：每个格子一个维度：
  - `id` / `title` / `en`：编号、中文标题、英文小标。
  - `nodes[]`：格内图元，用**格内像素坐标** `x/y/w/h` 定位；`shape` 取 `box`/`pill`/`db`(数据库圆柱)/`group`(容器)/`note`；`t`/`s` 主副文字；`role` 取配色角色。
  - `edges[]`：节点连线，`from`/`to` 用节点 id；`both`=双向、`dir:v`=竖向、`bend`=折线。
  - `notes[]`：右侧要点栏；或 `notesBox`=整格底部虚线框；`hint`=底部黄色虚线提示框。
- 兼容旧格式：每格写 `flow[]` 会自动转成横排链。

**换主题时只改 JSON 内容，不动生成器**——这是配方存在的意义。

## 关键约定（改坏了先查这里）

- 字体：`F` 对象里所有角色都是 `2`（印刷体）。要改手写体见 `../../fonts.md`。
- 居中文字的 `x` 是左边缘 + `width` 居中，别传中心点（见 `../../pitfalls.md` 第 2 条）。
- 容器里长英文（如 `Transaction Time`）会触发自动缩字号；超长就手动 `\n` 断行。
- 生成后必做回读校验 + 手绘预览，见 `../../scene.md` 和 `../../CAPABILITIES.md` 第 3 节。

## 实测记录

示例大纲（Harness Memory Subsystem）生成 274 图元、153 文字全 `fontFamily=2`、0 坏图元、`editable=true`。
