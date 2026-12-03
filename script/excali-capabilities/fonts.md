# 字体速查

> 源码依据：`src/studio/settings.ts` 的 `TEXT_FONT_FAMILIES` / `TEXT_FONT_NAMES` / `DEFAULT_TEXT_FONT_FAMILY`。
> 字体写在元素上是**数字 id**（`fontFamily: 101`），不是族名字符串。

## 全部 14 种字体

| id | 名称 | 类别 | 中文支持 | 典型用途 |
| --- | --- | --- | --- | --- |
| 1 | Virgil | 手写（vendor） | 无 → 系统黑体 | Excalidraw 经典手写，少用 |
| 2 | **Helvetica** | **印刷（vendor）** | 无 → 系统黑体（PingFang） | **印刷体正文/信息图首选** |
| 3 | Cascadia | 等宽（vendor） | 无 → 系统黑体 | 代码、等宽小字 |
| 5 | **Excalifont** | **手写（vendor，默认）** | **有：回退 Xiaolai 手写** | 手写风格标题；全板手写首选 |
| 6 | Nunito | 圆体（vendor） | 无 → 系统黑体 | 数字、编号 |
| 7 | Lilita One | 展示（vendor） | 无 → 系统黑体 | 英文大标题 |
| 8 | Comic Shanns | 手写（vendor） | 无 → 系统黑体 | 英文 kicker、页脚 |
| 9 | **Liberation Sans** | **印刷（vendor）** | 无 → 系统黑体 | **印刷体备选** |
| 101 | 霞鹜文楷 / LXGW WenKai Lite | 楷体（插件内置） | **优（自带简繁）** | 中文正文小字、说明 |
| 102 | 得意黑 / Smiley Sans | 粗斜（插件内置） | **优（自带简体）** | 中文强调标题 |
| 103 | Caveat | 手写英（插件内置） | 英文手写，中文 → Xiaolai 手写 | 纯英文手写 |
| 104 | Patrick Hand | 手写英（插件内置） | 英文手写，中文 → Xiaolai 手写 | 纯英文手写 |
| 105 | Yusei Magic | 手写日（插件内置） | 日文汉字 + 简体缺字补 Xiaolai | 日文手写 |
| 106 | Zen Kurenaido | 手写日（插件内置） | 日文汉字 + 简体缺字补 Xiaolai | 日文手写 |

## 回退链（2026-12-03 已改）

vendor 原版只给 Excalifont 挂了 Xiaolai，其余字体遇中文一律掉浏览器默认（macOS = PingFang 黑体）：

```js
// 原版
f = (id) => id === FONT_FAMILY.Excalifont ? ["Xiaolai", "Segoe UI Emoji"] : ["Segoe UI Emoji"]
```

结果是「选了 Caveat 只有英文变、中文不动」，日文字体更花（简体缺字逐个掉回黑体）。
构建期补丁 `scripts/excalidraw-fonts-patch.mjs` 的第三处已把 **103~106 并进 Excalifont 分支**：

```js
// 现在（engine.js 产物）
switch(e){case ma.Excalifont:case 103:case 104:case 105:case 106:return["Xiaolai","Segoe UI Emoji"];default:return["Segoe UI Emoji"]}
```

由此得到三条硬规则：

1. **「中文也有手写感」= `5` / `103` / `104` / `105` / `106`**（都回退 Xiaolai），
   或 `101` 霞鹜文楷（自带简体）。
2. **`2`/`9` 仍是系统黑体**（印刷体场景不变），`6`/`7`/`8`/`1`/`3` 也只改西文。
   —— 需要黑体中文就选它们，这是刻意保留的对照组。
3. **`105`/`106` 是日文字体**：JIS 汉字走自身，简体字（筛/证/质/观/权…）缺字时补 Xiaolai 手写，
   不再出现「黑体花斑」，但同一句里日文汉字与 Xiaolai 字形会有细微差别，别拿来排简体长正文。



## 关键规则（踩过坑）

1. **印刷体 vs 手写体**：
   - 参考图是**印刷体黑体小字** → 用 `2`（Helvetica，中文走 PingFang 回退）或 `9`。
   - 手写笔记风 → 用 `5`（Excalifont）/ `101`（霞鹜文楷）。
   - 混用会让整张图风格割裂。之前把信息图画成手写体就是因为用了 5 + 101 + `--font hand`。

2. **预览参数必须跟字体一致**：roughjs 预览工具 `--font sans`（印刷体）或 `--font hand`（手写体）。
   印刷体图用了 `--font hand` 会看起来像手写，误导判断。

3. **id 规则**：`101 + BUNDLED_FONTS 下标`，只能**末尾追加**。
   在表中间插入会让 101–106 全部平移，已有白板文字整体换字（`test/font-memory.test.mjs` 锁死了表）。

4. **默认字体**：`5 = Excalifont`，与 vendor `DEFAULT_FONT_FAMILY` 同值。
   设置页「新增文本默认字体」是唯一写入点；画布内换字体不回写、不跨板。

5. **含中文的句子**别塞进纯拉丁字体（8 Comic Shanns / 3 Cascadia），会忽大忽小、基线乱。
   中文用 2 或 101/102。

6. **特殊符号**（如 ⚓ ↑ ↗）在中文字体下可能变方块：改用中文/英文，或用折线画箭头。

## 字体角色搭配（参考）

| 场景 | 字体组合 |
| --- | --- |
| 印刷体信息图（用户偏好） | 全 2：标题/节点/注释/要点统一 Helvetica |
| 手绘教程风 | 标题 5 或 102 + 正文 101 + 数字 6 + 英文 kicker 8 |
| 技术/代码图 | 正文 2 + 代码 3 + 数字 6 |
