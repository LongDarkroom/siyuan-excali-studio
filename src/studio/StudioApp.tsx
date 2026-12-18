/**
 * 画板宿主：Excalidraw 画布 + 保存/导出/重命名的编排。头部条已撤掉。
 *
 * 快捷键挂在 window 捕获阶段：Excalidraw 默认 handleKeyboardGlobally=false，
 * 快捷键只认容器内焦点，我们同样用 el.contains(target) 对齐这个语义，
 * 命中就 preventDefault + stopImmediatePropagation，浏览器与 Excalidraw 都收不到。
 * ⌘⇧E（导出）同理要抢在前面，否则弹的是 Excalidraw 自己的导出框。
 *
 * 保存语义（第二十一轮起）：白板 = 文件，「文件先行」——新建时宿主已落好空 scene
 * 文件并带好路径，这块画布从第一帧起就有归属文件；作画停手约 1 秒由防抖自动保存
 * 落盘，⌘S 跳过防抖立即落盘。菜单里不再有「保存 / 保存副本」——没有保存心智。
 * 白板 = 纯文件（2026-10-27 建档/文档绑定移除），文档树零痕迹。
 *
 * 职责切分：**存到哪个文件、关页签前要不要拦**都属于宿主（index.ts / tab.tsx），
 * 这里只管「脏不脏、忙不忙、当前路径」，动作一律通过回调交出去，于是 React 树里
 * 没有任何 SiYuan API，静态契约也好断言。
 */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { CaptureUpdateAction, Excalidraw, TTDDialog, convertToExcalidrawElements, exportToCanvas, hashElementsVersion } from "@excalidraw/excalidraw";
import type { AppState, BinaryFiles, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import {
  currentUiLanguage,
  excalidrawLangCode,
  getI18nSnapshot,
  setUiLanguagePreference,
  subscribeI18n,
  t,
} from "../i18n";
import { themeBgForMode, themeDefaultCanvasColor, readSiyuanThemeMode, readThemeBgSlots, watchSiyuanThemeMode, withThemeBgSlot, type ThemeMode } from "./theme";
import { StudioMenu } from "./StudioMenu";
import { ScriptRail, type ScriptRailItem } from "./ScriptRail";
import { LineIcon } from "./line-icon";
import { ICON_DELETE, ICON_DUPLICATE, ICON_MINUS, ICON_PALETTE, ICON_PLAY, ICON_PLUS, ICON_REDO, ICON_UNDO } from "./menu-icons";
import { AiChannelsPanel } from "./AiChannelsPanel";
import type { AiChannels, ChannelId } from "./ai/channels";
import type { SkillLayout } from "./ai/skill-dispatch";
import type { StyleLibraryApi } from "./ai/style-library";
import { IMAGE_TO_MATERIAL, INSERT_BOARD_CARD, OUTLINE_COLOR, PRESENTATION, railActionMount, railActionOf, type RailActionId, type RailActionMeta } from "./rail-actions.ts";
import { deckOf, deckSignature, moveSlide, PRESENTATION_KEY, slideTitle, toggleSlide, toggleSlideReveal, visibleSlides, type Deck, type DeckPatch, type FrameLike, type Slide } from "./presentation-plan";
import { readPresentUi, writePresentUi } from "./presentation-ui";
import { frameSizeFor, nextFrameSpot, type FrameRatio } from "./frame-presets.ts";
import { makeElement } from "./ea-element.ts";
import { STAGE_MAX, THUMB_MAX, thumbSignature, type ThumbElement } from "./presentation-thumbs.ts";
import { installRadioIsolation } from "./radio-isolation.ts";
import {
  buildRestorePatches,
  buildRestorePoses,
  buildRunPatches,
  clampCursor,
  lastStep,
  OPACITY_DEFAULT,
  pageRows,
  planPage,
  snapshotOpacity,
  snapshotPose,
  type Cursor,
  type RunElement,
  type RunPatch,
  type RunPlan,
} from "./presentation-run.ts";
import {
  EFFECTS,
  motionGroups,
  poseOf,
  rowsSignature,
  setMotionPatch,
  type EffectId,
  type MotionEdit,
  type MotionElementLike,
  type MotionGroup,
  type MotionRow,
  type PosePatch,
} from "./presentation-motion.ts";
import {
  drawBoxOf,
  drawFrame,
  isDrawableElement,
  isTraceableStroke,
  strokePathOf,
  traceFrame,
  type DrawBox,
  type DrawGeom,
  type DrawPoint,
  type StrokePath,
} from "./presentation-draw.ts";
import { inkShapeOf, type InkElementLike } from "./presentation-ink.ts";
import { InkOverlay, type InkHandle, type InkItem } from "./InkOverlay";
import { buildSlideGraph, graphState, type GraphFrame, type GraphSide, type GraphState, type SlideGraph } from "./presentation-graph.ts";
import {
  navEnd,
  navHome,
  navJump,
  navNext,
  navPrev,
  navStart,
  fromCursor,
  toCursor,
  type NavState,
} from "./presentation-nav.ts";
import {
  TYPEWRITER_CURSOR,
  TYPEWRITER_MIN_MS,
  buildTextPatches,
  buildTextRestorePatches,
  cursorVisible,
  graphemes,
  newlyRevealedIds,
  snapshotText,
  typedPrefix,
  typingTargets,
  type TextElementLike,
  type TextPatch,
} from "./presentation-typewriter.ts";
import {
  normalizePresentationSettings,
  type PresentationSettings,
  type TextFontFamily,
  type UiLanguage,
} from "./settings";
import { PresentationDrawer } from "./PresentationDrawer";
import { PresentationStage } from "./PresentationStage";
import { imageTargetMessageKey, pickImageTarget, type ImageLike } from "./image-to-material.ts";
import { ImageToMaterialDialog } from "./ImageToMaterialDialog";
import { outlineTargets } from "./outline.ts";
import type { ScriptRunOpts } from "./ea-api";
import { HIGHLIGHTER_EVENT, RAIL_VIEW_EVENT, SCRIPT_PIN_EVENT } from "./script-pin";
import { StudioWelcome } from "./StudioWelcome";
import { sceneToSvgText, type ExportScene as SaveScene } from "./svg";
import { canvasBitsOf, dirtyFromStamp, filesStampOf, sceneStampOf } from "./scene-dirty";
import {
  HL_ROUGHNESS,
  INK_DEFAULT,
  INK_ROUGHNESS,
  isHighlighter,
  normalizeHighlighter,
  type HighlighterConfig,
} from "./pens.ts";
import { ExportDialog } from "./ExportDialog";
import { LibraryImportDialog } from "./LibraryImportDialog";
import { openPathInFileManager } from "./desktop-bridge.ts";
import { startLibraryMenuInjection } from "./library-menu-inject.ts";
import { isTextEntryTarget, swallowsStylesPopupKey } from "./props-panel-keys.ts";
import {
  dispatchSingleTextPaste,
  isMacHost,
  isPasteSingleShortcut,
  ownsPasteSingleShortcut,
  readClipboardTextForPaste,
  type PastePoint,
} from "./paste-single.ts";
import type { ExportScene } from "./export";
import { insertImageFiles } from "./image-import";
import { clientToScene, viewportCenter, type Point } from "./scene-point";
import { BOARD_DRAG_MIME, boardLinkOf, boardRefFromText, decodeBoardDrag } from "./board-lib.ts";
import { linkNormalizations, parseSiyuanLink } from "./siyuan-link.ts";
import { CanvasContextMenu, type CanvasMenuItem } from "./CanvasContextMenu.tsx";
import { SiyuanLinkDialog } from "./SiyuanLinkDialog.tsx";
import {
  arrangeFold,
  dissolveFold,
  isFoldHead,
  refoldFold,
  unfoldFold,
} from "./fold-actions.ts";
import { CARD_H, CARD_W, boardRefAtPoint as boardCardAt, insertBoardCard as makeBoardCard } from "./board-card.ts";
import {
  BLOCK_LINK_FONT_SIZE,
  EMBED_DEFAULT_HEIGHT,
  EMBED_DEFAULT_WIDTH,
  blockIdOfEmbedLink,
  blockLinkIconElementOf,
  blockLinkIconLayout,
  blockLinkTextSkeleton,
  embedPageLink,
  hasSiYuanDrag,
  isEmbeddableAllowed,
  isPluginEmbedLink,
  makeEmbeddableElement,
  parseSiYuanBlockRef,
  pluginEmbeddableAt,
  siYuanDropIds,
} from "./embeddable";
import { blockIconKeyOf, svgIconDataUrl } from "./block-icons.ts";
import { fileNameOf, stampFileName } from "./storage";
import type { BoardActions } from "./board-actions";
import { createEaBoardHandle } from "./ea-handle";
import { TextFoldOverlay } from "./TextFoldOverlay";
import type { EaBoardHandle } from "./ea-api";
import type { LoadedScene } from "./scene";

type ExcalidrawInitialData = React.ComponentProps<typeof Excalidraw>["initialData"];

/** 第二十一轮：防抖自动保存的静止判定窗口（停手约 1 秒无新变更才落盘） */
const AUTOSAVE_DELAY = 1000;

/**
 * 相机飞行时长，同时是换页节流窗：期间翻页先排队，落地后追最后一个意图。
 * 480ms 是被峰值速度反推出来的，不是审美值：easeOut 的峰值是均速的 4 倍，
 * 旧口径（260ms + easeInOut，峰值=2×均速）的每帧位移要持平，就得给到约 520ms。
 * 手感上也拖不了——easeOut 走完 95% 距离只用时长的 53%（≈254ms），后面是收边。
 */
const PRESENT_CAM_MS = 480;

/** 放映推进的来路：advance 才打字；jump/enter 只落补丁 */
type PresentNav = "advance" | "jump" | "enter";

/** 第八十六轮：划线写回 vendor 的几何补丁（x/y 不动，points 是裁过的折线） */
type DrawPatch = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** 折线（或形状临时的轮廓描迹）；形状收笔还原时不带，避免给形状塞一个空数组 */
  points?: readonly DrawPoint[];
  opacity: number;
  /** 第八十八轮：形状这一帧临时换成多边形折线，要一起写 type/polygon/roundness */
  swap?: boolean;
  /**
   * 第九十一轮：箭头/连线描线中——两端的箭头尖与肘形路由都关掉（vendor 按最后两点
   * 距离缩箭头尖、按移动笔尖重算拐角圆角，见 presentation-draw 的注释）
   */
  trace?: { flat: boolean };
  /** 收笔/中断/收尾：按快照写回原来的类型、圆角、肘形路由与两端的箭头尖 */
  restore?: {
    type: string;
    polygon?: boolean;
    roundness?: unknown;
    elbowed?: unknown;
    startArrowhead?: unknown;
    endArrowhead?: unknown;
  };
};

/**
 * 按快照把几何写回原样的补丁：折线/箭头回 points，形状回类型/圆角；
 * 描线期间改过的肘形路由与两端箭头尖也一并写回（描线时它们被临时关掉）。
 */
function restorePatchOf(el: RunElement, want: number): DrawPatch {
  const linear = el.type === "line" || el.type === "arrow";
  return {
    id: el.id,
    x: el.x,
    y: el.y,
    width: el.width ?? 0,
    height: el.height ?? 0,
    points: linear ? el.points ?? [] : undefined,
    opacity: want,
    restore: {
      type: el.type ?? "line",
      polygon: el.polygon,
      roundness: el.roundness,
      elbowed: el.elbowed,
      startArrowhead: el.startArrowhead,
      endArrowhead: el.endArrowhead,
    },
  };
}

/**
 * 元数据（customData）只改内容时 vendor 的版本号不变，而脏指纹只哈希 versionNonce——
 * 不换 nonce 的写入会被判成「没改过」，等不到自动保存（效果/页序/入片/改名都会静默丢）。
 * 这里按 vendor 的口径：真正变了的元素 +1 version、换一个新 nonce。
 * 无变化的补丁（例如把页拖回原位）直接跳过，免得多一个撤销点、白落一次盘。
 */
function freshNonce(): number {
  return Math.floor(Math.random() * 2 ** 31);
}

function sameJson(a: unknown, b: unknown): boolean {
  try {
    return JSON.stringify(a ?? {}) === JSON.stringify(b ?? {});
  } catch {
    return false;
  }
}

export type StudioProps = {
  /** 打开已有白板时的内容；新建为 null */
  initial: LoadedScene | null;
  /** 打开已有白板的 /data 路径；第二十一轮起新建也有路径（文件先行：创建即落盘） */
  initialPath: string | null;
  /** 思源强调色（设置里关掉则为 null） */
  accent: string | null;
  /** 落盘通道；只覆盖已有文件（新建在宿主侧 createBoardFile 完成）。返回 /data 路径 */
  onSave: (svgText: string, currentPath: string | null, scene?: SaveScene) => Promise<string>;
  /** 第二十六轮 T1：图片外置通道——dataURL 写成 assets/excali-media 内容寻址文件，返回引用路径 */
  saveMedia: (dataURL: string, mime: string) => Promise<string>;
  /** 第二十六轮 T6：图形点击 `siyuan:` 链接（文档 / 白板卡片）→ 宿主按协议分发 */
  onOpenDocLink: (link: string) => void;
  /** 脏状态上报：页签侧在关闭前据此弹确认，并在页签图标上亮脏点 */
  onDirtyChange: (dirty: boolean) => void;
  /** 宿主提供的提示通道（思源的 showMessage） */
  notify: (msg: string, timeout?: number) => void;
  /** 空画板是否显示引导画面（设置项，开页签时读一次） */
  showWelcome: boolean;
  /** 引导画面的「按路径打开…」 */
  onOpenExisting: () => void;
  /** 引导画面的「新建白板」 */
  onNewBoard: () => void;
  /** 2026-10-15 阶段 A：重命名前问文件名；取消返回 null（新建的命名框在宿主侧 openNew） */
  promptFileName: (suggested: string, title: string) => Promise<string | null>;
  /** 2026-10-25 紧凑文档链接：批量取块标题（宿主走内核 SQL，失败返回空映射） */
  fetchBlockMetas: (ids: string[]) => Promise<Record<string, { title: string; type: string; subtype: string }>>;
  /** 2026-10-30：「新建思源链接」对话框的文档搜索（宿主走内核 SQL，失败返回空数组） */
  searchDocs?: (keyword: string) => Promise<Array<{ id: string; title: string; path?: string }>>;
  /** 2026-10-15 阶段 A：重命名（读旧写新删旧）；返回新 /data 路径 */
  onRename: (oldPath: string, newName: string) => Promise<string>;
  /** 2026-10-15 阶段 B：图库持久化（读写 assets/excali-library.json，宿主实现） */
  loadLibraryItems: () => Promise<unknown[]>;
  saveLibraryItems: (items: unknown[]) => Promise<void>;
  /** 2026-10-16 S2：向宿主注册/注销本画板的动作窄接口（dock 驱动用；null = 卸载） */
  registerActions: (actions: BoardActions | null) => void;
  /** 2026-10-16 S2：本画板成为「当前活动」时上报（注册与每次 onChange 都会触发） */
  onBoardActive: () => void;
  /** 2026-10-16 S3：☰「运行脚本…」→ 宿主打开脚本选择器并对当前画布执行 */
  onRunScript: () => void;
  /** 第三十四轮：右缘脚本侧边栏——被固定脚本的清单（宿主解析标题；空数组 = 只有入口按钮） */
  listPinnedScripts: () => Promise<ScriptRailItem[]>;
  /** 第三十四轮：点一枚固定脚本 → 宿主对当前活动画布立即执行（opts 带 Shift/点击锚点） */
  onRunScriptFile: (name: string, opts?: ScriptRunOpts) => void;
  /** 第三十四轮：固定/取消固定（rail 右键取消、选择器右键固定）→ 宿主改设置并广播事件 */
  onPinScript: (name: string, pinned: boolean) => void;
  /**
   * 第四十一轮：竖条里的画布动作钉子清单（同步读设置；键改了靠 SCRIPT_PIN_EVENT 重拉，
   * 与固定脚本同一个广播——同一件事不该有两个事件名）。
   */
  listPinnedActions: () => RailActionId[];
  /** 第四十一轮：动作的固定/取消固定 → 宿主落 pinnedActions 并广播 */
  onPinAction: (id: RailActionId, pinned: boolean) => void;
  /** 第三十四轮·液态玻璃返工：侧边栏收起/垂直位置（视图偏好）+ 翻转回调（第三十五轮删图钉） */
  scriptRailCollapsed: boolean;
  scriptRailTop: number;
  onScriptRailCollapsedChange: (collapsed: boolean) => void;
  onScriptRailTopChange: (topPct: number) => void;
  /**
   * 第三十八轮：荧光笔配置（颜色/粗细/透明度）。语义同 scriptRailCollapsed——
   * 工具偏好，跨画板记忆；色板改完走 onHighlighterChange 落盘并广播。
   */
  highlighter: HighlighterConfig;
  onHighlighterChange: (cfg: HighlighterConfig) => void;
  /** 2026-10-17 第二十轮：☰「帮助」→ 宿主弹快捷键速查对话框 */
  onHelp: () => void;
  /**
   * 第四十四轮：AI 通道开关。getAiChannels 是宿主内存里设置的同步快照；
   * onAiChannel 落设置 + persist（agent 一栏宿主自己弹「需重载生效」提示）。
   */
  getAiChannels: () => AiChannels;
  onAiChannel: (id: ChannelId, on: boolean) => void;
  /**
   * 第八十三轮：技能分发。插件目录绝对路径（宿主用 dataDir + 插件名推导，非思源宿主为空串）；
   * hasCli 不走同步快照——集市包不带 scripts/，得问一次思源的文件接口才知道能不能跑命令。
   */
  getSkillLayout: () => Omit<SkillLayout, "hasCli">;
  probeCliSkill: () => Promise<boolean>;
  /**
   * 第八十四轮：风格包管理。列表/安装/移除/导入都走宿主（React 树不碰思源 API），
   * 面板只负责呈现磁盘真值。
   */
  styleLibrary: StyleLibraryApi;
  /**
   * 第五十三轮：演示偏好（幕布/逐条/打字机/自动前进/全屏/方向键）。
   * getPresentationSettings 在打开抽屉与进片场时各拉一次；改一项就落盘并回写。
   */
  getPresentationSettings: () => PresentationSettings;
  onPresentationSetting: <K extends keyof PresentationSettings>(key: K, value: PresentationSettings[K]) => void;
  /** 2026-10-16：网格的全局记忆值（视图偏好，打开时覆盖文件里的值；开页签时读一次） */
  gridModeEnabled: boolean;
  /** 2026-10-16：用户在画布上切换网格时回写记忆值 */
  onGridChange: (enabled: boolean) => void;
  /**
   * 第九十三轮：新增文本的默认字体——**唯一来源是插件设置页的下拉框**，
   * 开页签时读一次写进 initialData；画布内换字体不回写、也不影响别的板。
   */
  fontFamily: TextFontFamily;
  /** 第九十四轮：界面语言偏好（auto 跟随思源；☰ 里切换后写回设置） */
  uiLanguage: UiLanguage;
  onUiLanguageChange: (uiLanguage: UiLanguage) => void;
  /** ☰「复制此白板的引用」→ 宿主复制图片嵌入引用 ![标题](assets/x.svg) 写剪贴板 */
  onCopyBoardRef: () => void;
  /**
   * 2026-10-18 B'：素材库「Add to Excalidraw」落地页 URL 的取法（浏览器独立页，
   * 带 dir=图库目录参数）。喂给 Excalidraw 组件的 libraryReturnUrl——组件库面板
   * 「Browse libraries」打开的素材库站会把按钮 referrer 指向它，用户点
   * 「Add to Excalidraw」即跳回本地页面自动导入。
   * 用函数而非值：用户在设置里改了保存目录后，回到画布（窗口重新聚焦）即刷新，
   * 不会把库写进搬家前的旧目录。
   */
  getLibraryImportUrl: () => string;
  /**
   * 2026-10-19：素材库文件夹的绝对路径（宿主用 dataDir + 保存目录实时推导；
   * 非思源宿主为空串）。☰「打开素材库文件夹」与导入对话框的系统文件选择器共用。
   */
  libDirAbs: string;
  /**
   * 第四十轮：白板库目录（设置原值即可）。拖入/粘贴的路径只有落在这个目录里
   * 才认成白板——否则一段普通的 `assets/xxx.svg` 也会被变卡片，那是误伤。
   */
  boardDir: string;
  /** 第四十轮：☰「插入白板卡片…」→ 宿主弹白板选择器；返回库内引用，取消 null */
  pickBoardPath: () => Promise<string | null>;
};

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** 图库签名：条目数 + 每个条目的 id:元素数。磁盘没变就不动面板（省一次 onLibraryChange 风暴） */
function libSignature(items: unknown[]): string {
  return items
    .map((it) => {
      const o = it as { id?: unknown; elements?: unknown };
      const id = typeof o.id === "string" ? o.id : "";
      const n = Array.isArray(o.elements) ? o.elements.length : 0;
      return `${id}:${n}`;
    })
    .join(",");
}

export function StudioApp(props: StudioProps) {
  const {
    initial,
    initialPath,
    accent,
    onSave,
    saveMedia,
    onOpenDocLink,
    fetchBlockMetas,
    searchDocs,
    onDirtyChange,
    notify,
    showWelcome,
    onOpenExisting,
    onNewBoard,
    promptFileName,
    onRename,
    loadLibraryItems,
    saveLibraryItems,
    registerActions,
    onBoardActive,
    onRunScript,
    listPinnedScripts,
    onRunScriptFile,
    onPinScript,
    listPinnedActions,
    onPinAction,
    scriptRailCollapsed,
    scriptRailTop,
    onScriptRailCollapsedChange,
    onScriptRailTopChange,
    highlighter,
    onHighlighterChange,
    onHelp,
    getAiChannels,
    onAiChannel,
    getSkillLayout,
    probeCliSkill,
    styleLibrary,
    getPresentationSettings,
    onPresentationSetting,
    gridModeEnabled,
    onGridChange,
    fontFamily,
    uiLanguage,
    onUiLanguageChange,
    onCopyBoardRef,
    getLibraryImportUrl,
    libDirAbs,
    boardDir,
    pickBoardPath,
  } = props;
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [mode, setMode] = useState<ThemeMode>(() => readSiyuanThemeMode());
  /**
   * 2026-10-30：「新建思源链接」对话框的开关。
   * null = 关闭；否则是「要给哪个元素设链接」的元素 id。
   */
  const [linkDialogFor, setLinkDialogFor] = useState<string | null>(null);
  // 第四十四轮：AI 通道面板——开面板那一刻从宿主设置拉快照，切换即写回再拉
  const [aiOpen, setAiOpen] = useState(false);
  const [aiChannels, setAiChannels] = useState<AiChannels | null>(null);
  /** 第八十三轮：技能分发用的 CLI 探针结果（打开面板时问一次；默认按「没有」写文案，宁可少许诺） */
  const [cliSkill, setCliSkill] = useState(false);

  /**
   * 阶段 B：图库持久化（组件库在 ☰ 菜单里打开）。2026-10-19 抽出 applyDiskLibrary 供三处复用：
   *   ① 挂载即加载（读盘 → merge 进面板）；
   *   ② 窗口聚焦热刷新——素材库「Add to Excalidraw」落地页在外部浏览器里导入完，
   *     切回思源即合并进面板（此前只有挂载那一次读盘，已打开的页签永远是空的）；
   *   ③ ☰「刷新素材库」手动入口（多端同步完文件后的确定性刷新）。
   * merge 幂等（vendor 按元素内容去重）；磁盘没变就整个跳过，不惊动 onLibraryChange。
   */
  const libSigRef = useRef<string | null>(null);
  const libCountRef = useRef(0);
  const applyDiskLibrary = useCallback(
    async (source: "mount" | "auto" | "manual"): Promise<void> => {
      if (!api) return;
      let items: unknown[];
      try {
        items = await loadLibraryItems();
      } catch (e) {
        console.warn("[excali-studio] 读取图库失败", e);
        return;
      }
      const sig = libSignature(items);
      if (sig === libSigRef.current) return; // 磁盘没变（或本来就是空的）
      const prevCount = libCountRef.current;
      libSigRef.current = sig;
      libCountRef.current = items.length;
      if (items.length === 0) return;
      try {
        await api.updateLibrary({ libraryItems: items as never, merge: true });
        if (source === "manual") {
          notify(t("素材库已刷新，共 {n} 个条目", { n: items.length }));
        } else if (source === "auto" && items.length > prevCount) {
          notify(t("素材库已刷新，新增 {n} 个条目", { n: items.length - prevCount }));
        }
      } catch (e) {
        console.warn("[excali-studio] 图库合并失败", e);
      }
    },
    [api, loadLibraryItems, notify],
  );

  // 2026-10-18 B'：素材库落地页 URL。函数 prop 每次渲染现算 + 窗口聚焦刷新——
  // 用户在插件设置里改了保存目录后回到画布，下一次点 Browse libraries 就是新目录，
  // 不会把素材库写进搬家前的旧位置（改动保存目录是低频操作，聚焦刷新足够）。
  const [libraryImportUrl, setLibraryImportUrl] = useState(getLibraryImportUrl);
  useEffect(() => {
    let timer: number | null = null;
    const refresh = (): void => {
      setLibraryImportUrl(getLibraryImportUrl());
      // 2026-10-19：聚焦同一趟把素材库也重读合并（落地页/其他端改完文件即生效）。
      // focus/visibilitychange 常连续触发，防抖 250ms；窗口不可见时不读盘。
      if (document.visibilityState !== "visible") return;
      if (timer !== null) clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        void applyDiskLibrary("auto");
      }, 250);
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      if (timer !== null) clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [getLibraryImportUrl, applyDiskLibrary]);

  // 第三十四轮：右缘脚本侧边栏的固定清单——挂载时拉一次；宿主在固定状态变化后
  // 广播 SCRIPT_PIN_EVENT（选择器里固定的也要刷进所有已开画布），听到就重拉。
  const [pinnedScripts, setPinnedScripts] = useState<ScriptRailItem[]>([]);
  /** 第四十一轮：同一份广播也管画布动作的钉子清单（宿主同步读设置，未知 id 丢弃） */
  const [railActions, setRailActions] = useState<RailActionMeta[]>([]);
  const refreshPinned = useCallback(() => {
    listPinnedScripts()
      .then((items) => setPinnedScripts(items))
      .catch((e) => {
        console.warn("[excali-studio] 脚本侧边栏清单加载失败", e);
        setPinnedScripts([]);
      });
    try {
      setRailActions(listPinnedActions().map((id) => railActionOf(id)).filter((a): a is RailActionMeta => a !== null));
    } catch (e) {
      console.warn("[excali-studio] 画布动作清单加载失败", e);
      setRailActions([]);
    }
  }, [listPinnedScripts, listPinnedActions]);
  useEffect(() => {
    refreshPinned();
    window.addEventListener(SCRIPT_PIN_EVENT, refreshPinned);
    return () => window.removeEventListener(SCRIPT_PIN_EVENT, refreshPinned);
  }, [refreshPinned]);

  // 侧边栏视图状态（收起/位置）：真机教训——getter 读设置不会触发重渲染，
  // 点了没反应。本地 state 为准，宿主落盘后广播 RAIL_VIEW_EVENT，所有画布同步。
  const [railCollapsed, setRailCollapsed] = useState(() => scriptRailCollapsed);
  const [railTop, setRailTop] = useState(() => scriptRailTop);
  /** 脚本选择器开着：竖条整体让位（不落盘，关窗即恢复） */
  const [pickerOpen, setPickerOpen] = useState(false);
  /**
   * 2026-10-19：vendor 右缘侧栏开着（素材库 / 搜索）——竖条同贴右缘，硬叠互相挡
   * （用户实机反馈「竞合」：竖条浮在素材库面板右缘，挡面板自己的 ⋮/✕）。
   * 真源是 appState.openSidebar，handleChange 每帧跟（签名去重，零渲染成本），
   * 挂载时再按 api 现读一次兜底（场景可能带着开着的侧栏落盘）。
   */
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const sidebarOpenRef = useRef(false);
  useEffect(() => {
    if (!api) return;
    const open = !!api.getAppState().openSidebar;
    sidebarOpenRef.current = open;
    setSidebarOpen(open);
  }, [api]);
  useEffect(() => {
    const onView = (e: Event) => {
      const d = (e as CustomEvent).detail ?? {};
      if (typeof d.scriptRailCollapsed === "boolean") setRailCollapsed(d.scriptRailCollapsed);
      if (typeof d.scriptRailTop === "number") setRailTop(d.scriptRailTop);
      if (typeof d.pickerOpen === "boolean") setPickerOpen(d.pickerOpen);
    };
    window.addEventListener(RAIL_VIEW_EVENT, onView);
    return () => window.removeEventListener(RAIL_VIEW_EVENT, onView);
  }, []);

  /*
   * 第三十八轮：荧光笔状态机（两个独立维度，别混）：
   * - hl：配置（色/宽/透明），来自设置、色板改、别的画布广播，跨画板一致；
   * - hlActive：这块画布此刻拿着荧光笔。真源是 vendor 的 appState（四键 + 工具），
   *   handleChange 里按签名反推——所以用户手动在 vendor 样式条上凑出同一组四键也会点亮，
   *   脚本/智能体调 ea.highlighter() 也会点亮，不需要额外的通道。
   */
  const [hl, setHl] = useState<HighlighterConfig>(() => normalizeHighlighter(highlighter));
  const hlRef = useRef(hl);
  hlRef.current = hl;
  const [hlActive, setHlActive] = useState(false);
  const hlActiveRef = useRef(false);
  /** 上一次 onChange 看到的笔刷签名；用来去重（vendor 每帧都回调） */
  const penSigRef = useRef("");
  /** mode 的影子（handleChange 每帧跑，不能把 mode 进依赖） */
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const [dirty, setDirty] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  /** 2026-10-25 交互框：思源文档/块正拖在画布上（提示「松开以嵌入」） */
  const [dropHint, setDropHint] = useState(false);
  const [importLibOpen, setImportLibOpen] = useState(false);
  // 第四十六轮 B2 批：对标 fork TrayMenu——选中只门控底栏中段 [🎨⧉🗑]（翻转才
  // setState，拖拽每帧零成本）；面板由 🎨 真开关控制（fork toggleTrayEditMenu 同构：
  // 面板 = 开关开 且 有选中），取消选中面板自动收、开关记忆保留。
  const [hasSelection, setHasSelection] = useState(false);
  const hasSelectionRef = useRef(false);
  const [propsOpen, setPropsOpen] = useState(false);
  const propsPanelVisible = propsOpen && hasSelection;
  const propsPanelVisibleRef = useRef(false);
  const [zoomPercent, setZoomPercent] = useState(100);
  const zoomPercentRef = useRef(100);
  /** 2026-10-21 P1：图片转素材弹窗的目标图片；null = 关着 */
  const [imageToMaterialId, setImageToMaterialId] = useState<string | null>(null);

  // 2026-10-19：素材库三项动作住进面板 ⋮ 菜单（vendor 硬编码无扩展点，DOM 注入，
  // 见 library-menu-inject.ts）——☰ 主菜单不再保留这三个入口。actions 用 getter
  // 每帧现取：保存目录/桌面端能力变了也跟手，observer 不重挂。
  useEffect(() => {
    return startLibraryMenuInjection(() => ({
      onImport: () => setImportLibOpen(true),
      onRefresh: () => void applyDiskLibrary("manual"),
      onOpenFolder: () => {
        if (!openPathInFileManager(libDirAbs)) {
          notify(t("仅桌面端支持在文件管理器中打开文件夹"));
        }
      },
    }));
  }, [applyDiskLibrary, libDirAbs, notify]);

  const rootRef = useRef<HTMLDivElement | null>(null);
  /** 2026-10-30：画布容器（元素右键菜单的监听挂点） */
  const canvasRef = useRef<HTMLDivElement | null>(null);
  /**
   * 2026-10-22：多画板页签 ⇒ 工具栏按钮高亮闪烁的修复（根因是 vendor 的 radio 组名
   * 硬编码为 "editor-current-shape"，同 document 内多实例互相取消选中）。
   * 详见 radio-isolation.ts 的完整根因说明。
   *
   * 时机：vendor 的 .excalidraw 容器在 Excalidraw 挂载后才在 DOM 里，
   * 所以按 api 就绪（api 拿到时容器已渲染）再找容器。
   */
  useEffect(() => {
    if (!api) return;
    const root = rootRef.current;
    if (!root) return;
    const container = root.querySelector<HTMLElement>(".excalidraw");
    return installRadioIsolation(container);
  }, [api]);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const pathRef = useRef<string | null>(initialPath);
  const busyRef = useRef(false);
  /** 第十二轮：上次成功保存的时间戳（不触发重渲染） */
  const savedAtRef = useRef<number | null>(null);
  /** 第十二轮：onChange 的影子快照——flush 在拆 React 树前后仍能拿到场景 */
  const sceneRef = useRef<ExportScene | null>(null);
  /** 第二十一轮：防抖自动保存的定时器句柄（每次 onChange 重置；卸载/触发时清） */
  const autoSaveTimer = useRef<number | null>(null);
  /** 防抖 timer 与 ⌘S 都跑「最新」的 flush；占位初始化打破声明顺序依赖（flush 在下方定义） */
  const flushRef = useRef<() => Promise<boolean>>(async () => true);
  /**
   * 第十五轮：落盘那份（或刚打开那份）的场景指纹，脏判定的基线。
   * null = 还没建立（挂载初期 vendor 也会回调一次 onChange，那不能算用户改过）。
   */
  const baselineRef = useRef<string | null>(null);
  // 网格是「上次看到的值」，用它把 onChange 的高频回调收敛成「真的翻转了才回写设置」
  const gridRef = useRef(gridModeEnabled);
  /**
   * 第九十三轮（二次修订）：字体不再做「画布 → 设置」的记忆，字体只由设置页决定。
   * 这个 ref 只负责挂载后的一次性对表：万一 vendor 初始化把 defaultAppState 的
   * Excalifont 留在现场（initialData 被忽略之类的边角），补一次写回，保证
   * 「打开画布第一笔打出来的就是这个字体」。跑过一次就不再干预，用户在板上
   * 临时换字体不会被抢。
   */
  const fontSeededRef = useRef(false);
  /** 第二十六轮 T4：载荷里两个主题的背景槽位（打开时读一次；handleChange 里随当前主题更新） */
  const bgSlotsRef = useRef<{ light: string; dark: string }>({ light: "", dark: "" });

  /* 第九十四轮：语言是模块级查表（t() 被 500+ 处直接调用），切换只能靠外部订阅
     触发整棵引擎树重绘；同时把 langCode 传给 vendor，画布按钮也跟着换语言 */
  useSyncExternalStore(subscribeI18n, getI18nSnapshot);
  useEffect(() => {
    setUiLanguagePreference(uiLanguage);
  }, [uiLanguage]);
  const toggleUiLanguage = useCallback(() => {
    const next = currentUiLanguage() === "en_US" ? "zh_CN" : "en_US";
    setUiLanguagePreference(next);
    onUiLanguageChange(next);
  }, [onUiLanguageChange]);

  /* S3：ea 脚本引擎的画布句柄（构造逻辑在 ea-handle.ts，保持本文件无自动化字段）。
     第三十二轮：把明暗主题的读写器一并交给句柄（ea.getTheme/setTheme 的出口） */
  const eaHandle = useMemo<EaBoardHandle | null>(
    () => (api ? createEaBoardHandle(api, { getTheme: () => mode, setTheme: setMode }) : null),
    [api, mode],
  );
  /**
   * 第三十八轮：影子句柄。荧光笔的三个动作（激活/关闭/换色）都由每帧回调或用户点击触发，
   * 但不能把 eaHandle 塞进 handleChange 的依赖——它在 mode 变化时重建，会把 onChange
   * 的身份换掉，vendor 那边等于重挂监听。ref 每帧赋值，读的时候永远拿最新。
   */
  const eaHandleRef = useRef<EaBoardHandle | null>(null);
  eaHandleRef.current = eaHandle;

  /**
   * 2026-10-30：link 归一化的防抖闸。
   *
   * 「粘贴即转换」在 onChange 里改场景 ⇒ 会再触发一次 onChange ⇒ 若无闸就无限循环。
   * 用「刚改过的 link 值集合」挡住自己写的那一次（下一帧值已规范，本就不会再入选，
   * 这道闸是给同帧内的重入兜底）。
   */
  const linkNormRef = useRef<Set<string>>(new Set());

  useEffect(() => watchSiyuanThemeMode(setMode), []);

  /* 第二十六轮 T4：明暗切换时把画布背景换到另一主题的槽位（槽位没存过 = 保持现状）。
     初次挂载这 effect 也会跑一次，但 initialData 已按当时主题挑过槽位，cur === slot 直接过。
     放映中换主题（macOS 日落自动切）也要把幕布色跟着换：幕布是进片场时定格的，
     画布换了背景而幕布不动，画框外就会露出一圈另一个颜色。 */
  useEffect(() => {
    if (!api) return;
    const slot = mode === "dark" ? bgSlotsRef.current.dark : bgSlotsRef.current.light;
    if (slot === "") return;
    const cur = (api.getAppState() as unknown as { viewBackgroundColor?: string }).viewBackgroundColor;
    if (cur === slot) return;
    api.updateScene({ appState: { viewBackgroundColor: slot } as never });
    setPresentMaskColor(slot);
  }, [api, mode]);

  /* 阶段 B：图库持久化——挂载时读回合并进面板（applyDiskLibrary 定义在文件上方，
     onLibraryChange 时写盘；组件库在 ☰ 菜单里打开） */
  useEffect(() => {
    void applyDiskLibrary("mount");
  }, [applyDiskLibrary]);

  /**
   * 第四十轮：插一张白板卡片（左上角落在 at）。三条入口共用：
   * dock 行拖进画布、行菜单/☰ 菜单插入、粘贴库内路径自动转卡片。
   */
  const insertCard = useCallback(
    (ref: string, title: string, at: Point): void => {
      if (!api) return;
      makeBoardCard(api, { ref, title, at });
    },
    [api],
  );

  /** 画布动作「插入白板卡片」：宿主的选择器返回库内引用，卡片落在视口中心 */
  const insertBoardCardFlow = useCallback(async (): Promise<void> => {
    if (!api) return;
    const ref = await pickBoardPath();
    if (!ref) return;
    const c = viewportCenter(api);
    insertCard(ref, fileNameOf(ref).replace(/\.svg$/i, ""), { x: c.x - CARD_W / 2, y: c.y - CARD_H / 2 });
  }, [api, insertCard, pickBoardPath]);

  /**
   * 第四十五轮：仅外框颜色——只给非文字图元打 strokeColor 补丁。
   * 走 ea 句柄的 patchElements（CaptureUpdateAction.IMMEDIATELY，可撤销），绕开
   * vendor 属性面板的 includeBoundText——那正是「改框色把绑定文字一起染了」的根因。
   */
  const applyOutlineColor = useCallback(
    (color: string): void => {
      if (!api) return;
      const selected = Object.keys(api.getAppState().selectedElementIds ?? {});
      const ids = outlineTargets(api.getSceneElements(), selected);
      if (ids.length === 0) {
        notify(t("请先选中要改外框的图形（文字颜色不会被改动）"));
        return;
      }
      eaHandleRef.current?.patchElements(ids, { strokeColor: color });
      notify(t("已改 {n} 个外框", { n: ids.length }));
    },
    [api, notify],
  );

  /** 第四十五轮：脚本库点「仅外框颜色」→ 本画布开色板（走 BoardActions 的窄接口） */
  const [outlineRequest, setOutlineRequest] = useState(0);
  const requestOutline = useCallback((): void => setOutlineRequest((n) => n + 1), []);

  /**
   * 2026-10-21 P1：图片转笔画素材——打开前先把选区判掉。
   * 只认恰好一张图片；没内嵌 dataURL 的也别进弹窗（进去只能看到报错）。
   */
  const openImageToMaterial = useCallback((): void => {
    if (!api) return;
    const selected = Object.keys(api.getAppState().selectedElementIds ?? {});
    const target = pickImageTarget(api.getSceneElements() as unknown as ImageLike[], selected);
    const msgKey = imageTargetMessageKey(target);
    if (msgKey) {
      notify(t(msgKey));
      return;
    }
    if (target.kind !== "ok") return;
    const file = api.getFiles()[String(target.image.fileId ?? "")] as { dataURL?: string } | undefined;
    if (typeof file?.dataURL !== "string" || file.dataURL === "") {
      notify(t("这张图片没有内嵌数据，无法转换（请重新插入图片）。"));
      return;
    }
    setImageToMaterialId(target.image.id);
  }, [api, notify]);

  /*
   * 第五十三轮·批 0：演示模式。片单 = 画布上的画框（presentation-plan 是纯逻辑），
   * 页序/入片写进 frame.customData.presentation。右上角那枚 ▶ 只在「拓展功能」里
   * 钉了演示模式时出现（入口越少越好），抽屉是画布内 absolute 浮层。
   */
  const [presentOpen, setPresentOpen] = useState(false);
  /**
   * 第八十二轮：出场编排行。抽屉开着时才算签名、才重算行（关着不动 scene 也不动渲染）。
   * motionRev 是「场景里编排相关的字段变了」的计数器：行数据本身不进 React，
   * 只在签名变化时 bump，抽屉跟着宿主重算一次。
   */
  const presentOpenRef = useRef(false);
  const motionSigRef = useRef("");
  const [motionRev, setMotionRev] = useState(0);
  useEffect(() => {
    presentOpenRef.current = presentOpen;
    // 关抽屉再开：签名归零，保证重开一定重算一次（中间可能有没进签名的编辑）
    if (!presentOpen) motionSigRef.current = "";
  }, [presentOpen]);
  const [deck, setDeck] = useState<Deck>(() => ({ slides: [], hasOrdered: false }));
  const [presentSel, setPresentSel] = useState(0);
  /**
   * 面板视图记忆的命名空间：按白板路径各记各的（新建板「创建即落盘」，一般都有路径）。
   * 只影响「停在哪一页/哪个视图」，不写进白板文件。
   */
  const presentBoardKey = initialPath ?? "draft";
  /**
   * 第七十六轮：放映图状态（面板提示用）——板子上有画框之间的箭头吗？
   * 有 → 放映沿箭头走（可分叉、可绕圈）；没有 → 按片单顺序翻。
   * 跟 deck 一起在 syncDeck 里更新（onChange 每帧都跑，靠签名去重）。
   */
  const [presentGraph, setPresentGraph] = useState<GraphState>(() => ({
    kind: "linear",
    linkedIds: [],
    unlinkedIds: [],
    edgeCount: 0,
  }));
  /** 批 1E：抽屉里的偏好面板（开抽屉时从宿主设置拉一份，改一项就落一项） */
  const [presentSettings, setPresentSettings] = useState<PresentationSettings>(() =>
    normalizePresentationSettings(getPresentationSettings()),
  );
  /** 批 1A：放映游标（null = 没在放映）+ 闸门、快照。状态是异步的，闸门必须用 ref */
  const [presenting, setPresenting] = useState<Cursor | null>(null);
  const presentingRef = useRef(false);
  const presentSnapRef = useRef<{
    plans: RunPlan[];
    /** 进片场时定格的页名（HUD 用；放映中片单不会变，但别每帧重算） */
    titles: string[];
    /**
     * 第七十六轮：放映有向图（画框=节点、箭头=边）。
     * null = 板子上没有连页箭头 → 退回线性翻页（片单顺序）。
     */
    graph: SlideGraph | null;
    /** 进片场那一刻的原始 opacity：退出照它回填（画框也在内） */
    original: Map<string, number>;
    /** 批 1D：进片场那一刻的全文（含绑定文字），退出照它回填 */
    textOriginal: Map<string, string>;
    /**
     * 第八十二轮：进片场那一刻的坐标（含画框）。出场动画临时挪 x/y，
     * 退出按这张表回填——和 original/textOriginal 同一批抓，口径一致。
     */
    pose: Map<string, { x: number; y: number }>;
    scrollX: number;
    scrollY: number;
    zoom: number;
    viewModeEnabled: boolean;
    /**
     * 第七十六轮：进片场时的 frameRendering 开关原值。
     * 放映期间关掉画框的框线/名字/裁剪（成员照常渲染），退出照它还原。
     */
    frameRendering: { enabled: boolean; name: boolean; outline: boolean; clip: boolean };
    /** 批 1E：进片场定格的偏好——一场放映内不许中途换口径 */
    scrim: boolean;
    /** 第八十轮：遮罩/网格/全屏即时生效；其余项写回快照、下一步生效 */
    hideGrid: boolean;
    /** 进片场前的网格显示值：退出无条件还原（放映不改用户的视图偏好） */
    grid: boolean;
    reveal: boolean;
    /** 每页是否允许分条（页面级「整页一起出」是例外，全局开关更新时要保留它） */
    pageReveal: boolean[];
    /** 进片场那一刻的场景元素（未打 opacity 补丁）：缩略图补画时用它，避免预览停在半截 */
    thumbElements: RunElement[];
    typewriter: boolean;
    cursor: boolean;
    speed: number;
    fit: number;
    autoAdvance: number;
    /** 方向键沿边导航（Advanced Canvas 的 useDirectionalSlideNavigation） */
    directional: boolean;
    /** 进片场时是否申请过全屏（退出时要退回） */
    fullscreen: boolean;
    /** 第九十一轮：进片场定格的「自动档」类型默认（放映中改设置不追，下一场生效） */
    autoEffects: Record<string, EffectId>;
  } | null>(null);
  /**
   * 第七十六轮：导航状态是放映的**唯一真源**（页 + 页内分条 + 访问栈 + 已走边）。
   * `presenting`（Cursor）只是它给 React 看的派生视图。
   */
  const presentNavRef = useRef<NavState | null>(null);
  /** 相机飞行窗：窗内收到的换页意图先记在 pending，落地后再追 */
  const presentCamUntilRef = useRef(0);
  /** 上一次取景用的视口宽高：尺寸没变就别重新取景（否则会把飞行中的镜头重新起帧，一顿一弹） */
  const presentFitSizeRef = useRef<{ w: number; h: number } | null>(null);
  const presentPendingRef = useRef<{ nav: NavState; kind: PresentNav } | null>(null);
  /**
   * 排队意图的落地定时器：飞行窗一到就落，不再等 60ms 轮询。
   * 轮询会把连按变成「飞 480ms → 死最多 60ms → 再飞」的阶梯，观感就是转场之间卡一下。
   */
  const presentFlushTimerRef = useRef(0);
  const presentGoRef = useRef<(nav: NavState, kind?: PresentNav) => void>(() => {});
  /** 已经落到场景上的游标：算「这一步新露出谁」不能拿可能过期一帧的 state */
  const presentCurRef = useRef<Cursor | null>(null);
  /** 正在跑的打字任务（null = 没在打）；rAF 独立于相机轮询 */
  const typingRef = useRef<{
    targets: { id: string; parts: string[]; withCursor: boolean }[];
    start: number;
    speed: number;
    raf: number;
    lastSig: string;
  } | null>(null);
  /** 自动前进的截止时间（0 = 不走；打字中暂停，打完重新计时） */
  const presentDeadlineRef = useRef(0);
  /** 2026-11-08：放映中手动暂停自动前进（HUD 按钮 / P 键）；不写设置，退出即清 */
  const presentPausedRef = useRef(false);
  const [presentPaused, setPresentPaused] = useState(false);
  /**
   * 第八十轮：放映中「即时生效」的三项（遮罩 / 隐藏网格 / 全屏）。
   * 它们是观感开关，改完应当立刻看到；逐条/打字机/速度/留白只写回快照，下一步才生效。
   */
  const [presentScrim, setPresentScrim] = useState(true);
  const [presentFullscreen, setPresentFullscreen] = useState(false);
  /** 遮罩颜色 = 画布底色（进片场时定一次；放映中换主题属于极端边角，不追） */
  const [presentMaskColor, setPresentMaskColor] = useState("#ffffff");
  /**
   * 第八十轮：缩略图缓存。键 = 画框 id，值 = { 签名, data URL }。
   * 生成是异步且串行的（一次一张），签名变了才重画；抽屉开着或放映中才排队。
   */
  const [presentThumbs, setPresentThumbs] = useState<Record<string, string>>({});
  /**
   * 第八十五轮：本页编排画布的高清预览（只画当前选中页，最长边 STAGE_MAX）。
   * 和卡片缩略图共用一条串行队列与签名：同一份内容只导出两张不同尺寸。
   */
  const [presentStageThumbs, setPresentStageThumbs] = useState<Record<string, string>>({});
  const thumbCacheRef = useRef<Map<string, { sig: string; url: string }>>(new Map());
  const stageCacheRef = useRef<Map<string, { sig: string; url: string }>>(new Map());
  const thumbWantedRef = useRef<Map<string, string>>(new Map());
  /** 队列项带尺寸档：big = 本页编排画布，small = 片单卡片 */
  const thumbQueueRef = useRef<{ id: string; big: boolean }[]>([]);
  const thumbBusyRef = useRef(false);
  const thumbTimerRef = useRef<number | null>(null);
  const thumbsOnRef = useRef(false);
  /** 串行泵：一次只画一张，画完再取下一张（导出会加载字体，并发只会互相抢主线程） */
  const pumpThumbsRef = useRef<() => void>(() => {});
  /** 放映中改偏好：即时项立刻落，其余写回快照下一步生效（赋值在下面定义完处） */
  const presentLiveRef = useRef<(key: keyof PresentationSettings, value: PresentationSettings[keyof PresentationSettings]) => void>(
    () => {},
  );
  /** 动画帧里要读最新片单/底色；放进 ref，避免把整个 onChange 回调绑死在 state 上 */
  const deckRef = useRef<Deck>({ slides: [], hasOrdered: false });
  deckRef.current = deck;
  /** 防抖回调里要知道「当前选中页」，不能靠闭包里可能过期一拍的 presentSel */
  const presentSelRef = useRef(0);
  presentSelRef.current = presentSel;
  const presentBgRef = useRef<() => string>(() => "#ffffff");
  presentBgRef.current = () => {
    const raw = api?.getAppState().viewBackgroundColor;
    const bg = typeof raw === "string" ? raw : "";
    return bg || themeBgForMode(bgSlotsRef.current, modeRef.current, undefined) || themeDefaultCanvasColor();
  };
  /**
   * 全屏放映（Advanced Canvas 的 fullscreenPresentationEnabled 同款）。
   *
   * 全屏目标是**插件自己的根容器**（.exs-root）而不是 documentElement——
   * 全屏整个思源窗口会把思源自己的侧栏/Dock 一起顶掉，用户会失去返回路径。
   * 浏览器拒绝时（宿主限制/无用户手势）静默降级为窗口模式，不报错。
   * 设置里的「开始演示时全屏」与底栏 ⛶ 都走 applyFullscreen，状态只认真实的
   * fullscreenElement（用户按 Esc 退出时由 fullscreenchange 回写）。
   */
  const presentFullscreenRef = useRef(false);
  /** 全屏切换会改视口尺寸，进/退全屏后要按新视口重新取景（focusFrame 定义在后面） */
  const focusFrameRef = useRef<(frameId: string, fit?: number) => void>(() => {});
  const applyFullscreen = useCallback((on: boolean): void => {
    const root = rootRef.current;
    if (!root) return;
    const doc = root.ownerDocument;
    if (!on) {
      presentFullscreenRef.current = false;
      setPresentFullscreen(false);
      if (doc.fullscreenElement) void doc.exitFullscreen?.().catch(() => {});
      return;
    }
    const el = root as unknown as { requestFullscreen?: () => Promise<void> };
    if (typeof el.requestFullscreen !== "function" || doc.fullscreenElement) return;
    void el
      .requestFullscreen()
      .then(() => {
        presentFullscreenRef.current = true;
        setPresentFullscreen(true);
      })
      .catch(() => {
        // 降级：留在窗口模式放映，功能不受影响
        presentFullscreenRef.current = false;
        setPresentFullscreen(false);
      });
  }, []);
  const toggleFullscreen = useCallback((): void => {
    applyFullscreen(!presentFullscreenRef.current);
  }, [applyFullscreen]);
  // Esc / 宿主退出全屏：底栏那个按钮的状态得跟上，不然会一直显示「退出全屏」
  useEffect(() => {
    const doc = rootRef.current?.ownerDocument ?? document;
    const sync = (): void => {
      const isFull = !!doc.fullscreenElement;
      presentFullscreenRef.current = isFull;
      setPresentFullscreen(isFull);
      // 重新取景统一交给下面的 ResizeObserver（尺寸稳定 120ms 后）。
      // 这里是兜底：没有 ResizeObserver 的环境才退回「事件后一帧取景」。
      if (typeof ResizeObserver !== "undefined") return;
      const snap = presentSnapRef.current;
      const nav = presentNavRef.current;
      if (!snap || !nav) return;
      window.requestAnimationFrame(() => {
        const cur = presentNavRef.current;
        if (!cur) return;
        presentCamUntilRef.current = performance.now() + PRESENT_CAM_MS;
        focusFrameRef.current(snap.plans[cur.page].frameId, snap.fit);
      });
    };
    doc.addEventListener("fullscreenchange", sync);
    return () => doc.removeEventListener("fullscreenchange", sync);
  }, []);

  /**
   * 放映中画布尺寸变化 → 等尺寸稳定后重新对准当前页。
   *
   * 为什么不在 fullscreenchange 里一次性取景：macOS 的原生全屏是带过渡动画的，
   * fullscreenchange 在动画开始时触发，之后尺寸还会连着变几百毫秒；只在事件后
   * 一帧取景会对到动画中间的尺寸上，动画结束就停歪了（表现为「要点一下翻页再
   * 翻回来才居中」）。也不能读 appState 宽高：vendor 由 ResizeObserver→setState
   * 异步更新，实测尺寸变化后还要再等 1–2 帧才准。这里直接观察画布容器，
   * 停稳 120ms 再取景；focusFrame 量的也是同一块 DOM。
   *
   * 挂载只看「在不在放映」这个布尔值：presenting 是游标对象，每翻一步都会换新，
   * 拿它当依赖会在每次翻页时重挂观察器——重挂会立刻回调一次、120ms 后又把正在
   * 飞行的镜头重新起帧，观感就是「一顿一弹」。另外取景前先比视口：和上一次取景
   * 用的尺寸一样就什么都不做。
   */
  const presentActive = presenting !== null;
  useEffect(() => {
    if (!presentActive) return;
    const target = canvasRef.current;
    if (!target || typeof ResizeObserver === "undefined") return;
    let lastW = 0;
    let lastH = 0;
    let timer = 0;
    const settle = (): void => {
      timer = 0;
      const snap = presentSnapRef.current;
      // 排队中的那一页才是用户要看的（与 presentNext 的基准一致）
      const cur = presentPendingRef.current?.nav ?? presentNavRef.current;
      if (!presentingRef.current || !snap || !cur) return;
      const box = canvasRef.current?.querySelector<HTMLElement>(".excalidraw")?.getBoundingClientRect();
      const fitted = presentFitSizeRef.current;
      if (box && box.width > 0 && fitted && Math.abs(box.width - fitted.w) < 1 && Math.abs(box.height - fitted.h) < 1) {
        return;
      }
      presentCamUntilRef.current = performance.now() + PRESENT_CAM_MS;
      focusFrameRef.current(snap.plans[cur.page].frameId, snap.fit);
    };
    const ro = new ResizeObserver((entries) => {
      const r = entries[entries.length - 1]?.contentRect;
      if (!r) return;
      // 首次回调也要排一次：有的平台全屏是瞬时的（没有过渡帧），只认「尺寸变化」
      // 会一次都收不到，第一页就停在旧视口上。
      if (Math.abs(r.width - lastW) < 1 && Math.abs(r.height - lastH) < 1) return;
      lastW = r.width;
      lastH = r.height;
      window.clearTimeout(timer);
      timer = window.setTimeout(settle, 120);
    });
    ro.observe(target);
    return () => {
      ro.disconnect();
      window.clearTimeout(timer);
    };
  }, [presentActive]);
  const presentNextRef = useRef<() => void>(() => {});
  /** 键盘监听只注册一次，处理器每帧换 —— 避免每次翻页重绑 window 监听 */
  const presentKeysRef = useRef<{
    next: () => void;
    prev: () => void;
    home: () => void;
    end: () => void;
    exit: () => void;
    /** 方向键按方位走边（Advanced Canvas 的方向导航）；没图时退化成 next/prev */
    nextDir: (side: GraphSide) => void;
    /** 切全屏 */
    fullscreen: () => void;
    /** 2026-11-08：暂停/继续自动前进 */
    pause: () => void;
  } | null>(null);
  const deckSigRef = useRef("");
  /** 图状态签名（边集合 + 未连页集合）：与页序签名分开，箭头变了它才变 */
  const graphSigRef = useRef("");
  /** onChange 每帧都跑，所以按签名去重；画框挪动/改名会让签名变化，片单跟着重排 */
  const syncDeck = useCallback((elements: readonly FrameLike[]): void => {
    const next = deckOf(elements);
    const sig = deckSignature(next);
    if (sig !== deckSigRef.current) {
      deckSigRef.current = sig;
      setDeck(next);
    }
    // 图状态另算，且**不受页序签名去重约束**：签名只管页序/入片，
    // 而边来自箭头——用户画/删一根箭头时签名不变，但放映路线已经变了。
    // 所以图状态用自己的签名（边 id 集合 + 未连页集合）去重。
    const shown = visibleSlides(next);
    const frames: GraphFrame[] = shown.map((s) => ({
      id: s.id,
      x: s.x,
      y: s.y,
      width: s.w,
      height: s.h,
    }));
    /*
     * 第八十二轮：编排行的签名要**排在图状态那道 return 之前**——graphSig 不变是常态，
     * 挂它后面就等于永远不刷新。抽屉关着时压根不算（onChange 每帧都跑）。
     */
    if (presentOpenRef.current) {
      const ms = rowsSignature(elements as unknown as readonly MotionElementLike[]);
      if (ms !== motionSigRef.current) {
        motionSigRef.current = ms;
        setMotionRev((n) => n + 1);
      }
    }
    const gs = graphState(buildSlideGraph(elements as unknown as Parameters<typeof buildSlideGraph>[0], frames));
    const gsSig = `${gs.kind}|${gs.edgeCount}|${gs.linkedIds.join(",")}|${gs.unlinkedIds.join(",")}`;
    if (gsSig === graphSigRef.current) return;
    graphSigRef.current = gsSig;
    setPresentGraph(gs);
  }, []);
  /*
   * 第八十轮：演示缩略图。
   * 抽屉里的卡片与放映底栏的页码预览共用同一份缓存；生成走 vendor 的
   * `exportToCanvas({ exportingFrame })`（它按画框裁切、用画框宽高比，
   * 并自动关掉框线/画框名）。三种实时性要分清：
   * - 生成**串行**：导出要加载字体，并发只会互相抢主线程；
   * - 触发**防抖**：onChange 每帧都跑，等落笔约 320ms 再算签名；
   * - 只在抽屉开着或放映中排队（编辑时不预热几十页）。
   */
  const pumpThumbs = useCallback(async (): Promise<void> => {
    if (thumbBusyRef.current) return;
    thumbBusyRef.current = true;
    try {
      while (thumbQueueRef.current.length > 0) {
        const task = thumbQueueRef.current.shift() as { id: string; big: boolean };
        const { id, big } = task;
        const want = thumbWantedRef.current.get(id);
        if (!want) continue;
        const cache = big ? stageCacheRef.current : thumbCacheRef.current;
        const cached = cache.get(id);
        if (cached && cached.sig === want) {
          if (big) setPresentStageThumbs((prev) => (prev[id] === cached.url ? prev : { ...prev, [id]: cached.url }));
          else setPresentThumbs((prev) => (prev[id] === cached.url ? prev : { ...prev, [id]: cached.url }));
          continue;
        }
        const all = (presentSnapRef.current?.thumbElements ?? api?.getSceneElements()) as unknown as
          | (ThumbElement & Record<string, unknown>)[]
          | undefined;
        if (!all) continue;
        const frame = all.find((e) => e.id === id);
        if (!frame) continue;
        let canvas: HTMLCanvasElement;
        try {
          canvas = await exportToCanvas({
            elements: all as never,
            appState: {
              exportBackground: true,
              exportScale: 1,
              viewBackgroundColor: presentBgRef.current(),
              exportWithDarkMode: modeRef.current === "dark",
              frameRendering: { enabled: true, name: false, outline: false, clip: true },
            } as never,
            files: api?.getFiles() ?? {},
            exportingFrame: frame as never,
            exportPadding: 0,
            maxWidthOrHeight: big ? STAGE_MAX : THUMB_MAX,
          });
        } catch (e) {
          // 字体/嵌入图片的偶发失败不该打断用户操作：留占位，下次内容变化再试
          console.warn("[excali-studio] 缩略图生成失败", e);
          continue;
        }
        // 画到一半内容又变了：这张作废，队列里已有新签名的同一页
        if (thumbWantedRef.current.get(id) !== want) continue;
        const url = canvas.toDataURL("image/png");
        cache.set(id, { sig: want, url });
        if (big) setPresentStageThumbs((prev) => (prev[id] === url ? prev : { ...prev, [id]: url }));
        else setPresentThumbs((prev) => (prev[id] === url ? prev : { ...prev, [id]: url }));
      }
    } finally {
      thumbBusyRef.current = false;
    }
  }, [api]);
  pumpThumbsRef.current = () => void pumpThumbs();

  /** 算签名、补缓存命中、把缺的页排进队列；immediate = 开抽屉时别等防抖 */
  const scheduleThumbs = useCallback(
    (immediate = false): void => {
      if (thumbTimerRef.current !== null) {
        window.clearTimeout(thumbTimerRef.current);
        thumbTimerRef.current = null;
      }
      const run = (): void => {
        if (!thumbsOnRef.current) return;
        const all = (presentSnapRef.current?.thumbElements ?? api?.getSceneElements()) as unknown as
          | ThumbElement[]
          | undefined;
        if (!all) return;
        const bg = presentBgRef.current();
        const wanted = new Map<string, string>();
        for (const s of deckRef.current.slides) {
          // 空画框没有内容可裁（导出会得到空包围盒）：卡片直接用「空白页」占位
          if (s.blank) continue;
          const sig = thumbSignature(all, s.id, bg);
          if (sig !== "") wanted.set(s.id, sig);
        }
        thumbWantedRef.current = wanted;
        const sel = deckRef.current.slides[Math.min(presentSelRef.current, deckRef.current.slides.length - 1)];
        // 队列里签名已过期、或高清任务已经换了选中页的，直接丢掉（内容还在变，先不画）
        thumbQueueRef.current = thumbQueueRef.current.filter((task) => {
          const sig = wanted.get(task.id);
          if (task.big && task.id !== sel?.id) return false;
          const cache = task.big ? stageCacheRef.current : thumbCacheRef.current;
          return !!sig && cache.get(task.id)?.sig !== sig;
        });
        const push = (id: string, big: boolean): void => {
          if (thumbQueueRef.current.some((t) => t.id === id && t.big === big)) return;
          thumbQueueRef.current.push({ id, big });
        };
        for (const [id, sig] of wanted) {
          const cached = thumbCacheRef.current.get(id);
          if (cached && cached.sig === sig) {
            setPresentThumbs((prev) => (prev[id] === cached.url ? prev : { ...prev, [id]: cached.url }));
          } else {
            push(id, false);
          }
        }
        // 本页编排画布只画当前选中页：高清导出比卡片贵一个数量级，别预热整本
        const selSig = sel && !sel.blank ? wanted.get(sel.id) : undefined;
        if (sel && selSig) {
          const cached = stageCacheRef.current.get(sel.id);
          if (cached && cached.sig === selSig) {
            setPresentStageThumbs((prev) => (prev[sel.id] === cached.url ? prev : { ...prev, [sel.id]: cached.url }));
          } else {
            push(sel.id, true);
          }
        }
        pumpThumbsRef.current();
      };
      if (immediate) run();
      else thumbTimerRef.current = window.setTimeout(run, 320);
    },
    [api],
  );
  // 卸载时别让悬空的缩略图定时器去碰已拆掉的 api
  useEffect(
    () => () => {
      if (thumbTimerRef.current !== null) window.clearTimeout(thumbTimerRef.current);
    },
    [],
  );
  /** 元数据写入走正常场景更新：可撤销、会标脏、自动保存照旧落盘 */
  const applyDeckPatches = useCallback(
    (patches: DeckPatch[]): void => {
      if (!api || patches.length === 0) return;
      const byId = new Map(patches.map((p) => [p.id, p.patch]));
      let changed = false;
      const elements = api.getSceneElements().map((e) => {
        const patch = byId.get(e.id);
        if (!patch) return e;
        const before = e.customData as Record<string, unknown> | undefined;
        const custom = { ...before };
        for (const [key, value] of Object.entries(patch)) {
          custom[key] = { ...(custom[key] as Record<string, unknown> | undefined), ...value };
        }
        // 同值不写：拖回原位 / 重复点同一个选项不该白落一次盘
        if (sameJson(custom, before)) return e;
        changed = true;
        return { ...e, customData: custom, version: (e.version ?? 1) + 1, versionNonce: freshNonce() };
      });
      if (!changed) return;
      api.updateScene({
        elements: elements as never,
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
    },
    [api],
  );
  const moveDeckSlide = useCallback(
    (from: number, to: number): void => applyDeckPatches(moveSlide(deck, from, to)),
    [applyDeckPatches, deck],
  );
  const toggleDeckSlide = useCallback(
    (id: string): void => applyDeckPatches(toggleSlide(deck, id)),
    [applyDeckPatches, deck],
  );
  const toggleDeckReveal = useCallback(
    (id: string): void => applyDeckPatches(toggleSlideReveal(deck, id)),
    [applyDeckPatches, deck],
  );
  /**
   * 第八十二轮：抽屉里「这一页每条怎么出」的那份行数据。
   * 放映中不重算——这一场用的是进片场定格的 plans，中途改元数据从下一步起才生效，
   * 让抽屉和现场各说各话比让抽屉跟着变更容易看不懂。
   */
  const presentRows = useMemo<MotionRow[]>(() => {
    if (!api || !presentOpen || presenting || deck.slides.length === 0) return [];
    const s = deck.slides[Math.min(presentSel, deck.slides.length - 1)];
    if (!s) return [];
    return pageRows(api.getSceneElements() as unknown as RunElement[], s.id, presentSettings.autoEffects);
  }, [api, deck.slides, motionRev, presentOpen, presentSel, presenting, presentSettings.autoEffects]);
  /**
   * 选中页记忆：抽屉开着且不在放映时跟着选页写回。
   * 放映中跳过——那是在看片，不该把「上次编排的那页」改成最后一页。
   */
  useEffect(() => {
    if (!presentOpen || presenting) return;
    const s = deck.slides[presentSel];
    if (s) writePresentUi(presentBoardKey, { selId: s.id });
  }, [presentOpen, presenting, presentSel, deck.slides, presentBoardKey]);
  /** 编排写入和页序一样：正常场景更新（可撤销、会标脏、自动保存照旧） */
  const setRowMotion = useCallback(
    (ids: readonly string[], edit: MotionEdit): void => applyDeckPatches(setMotionPatch(ids, edit)),
    [applyDeckPatches],
  );
  /**
   * 第九十轮：抽屉里重排一次顺序 → 一次写死 1..n 步。
   * 必须合成一次 applyDeckPatches：一次重排只该是一个撤销点；
   * 原本未编步的条目在这里也就变成了显式步号（「固定顺序」同一个入口）。
   */
  const reorderRows = useCallback(
    (edits: { ids: string[]; step: number }[]): void =>
      applyDeckPatches(edits.flatMap((e) => setMotionPatch(e.ids, { step: e.step }))),
    [applyDeckPatches],
  );
  /** 第八十轮：抽屉内联改名 = 改画框名（vendor 自己的画框名，不另存一份） */
  const renameDeckSlide = useCallback(
    (id: string, name: string): void => {
      if (!api) return;
      const next = name.trim();
      let changed = false;
      const elements = api.getSceneElements().map((e) => {
        if (e.id !== id) return e;
        if (((e as { name?: string | null }).name ?? "") === next) return e;
        changed = true;
        // 改名同样只动非版本字段：不换 nonce 就进不了脏指纹（口径同 applyDeckPatches）
        return { ...e, name: next, version: (e.version ?? 1) + 1, versionNonce: freshNonce() };
      });
      if (!changed) return;
      api.updateScene({
        elements: elements as never,
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
    },
    [api],
  );
  /** 宿主设置是唯一真源；打开抽屉时拉一次，避免另一块画板改过之后这边停在上次的值 */
  const readPresentSettings = useCallback(
    (): PresentationSettings => normalizePresentationSettings(getPresentationSettings()),
    [getPresentationSettings],
  );
  const openPresentDrawer = useCallback((): void => {
    setPresentSettings(readPresentSettings());
    // 上次停在哪一页：按画框 id 找回来（页序可拖，下标会漂），镜头一起开过去——
    // 否则重开面板等于「选中的页还在，视野却留在别处」，还得再点一次页卡。
    const ui = readPresentUi(presentBoardKey);
    if (ui?.selId) {
      const idx = deckRef.current.slides.findIndex((s) => s.id === ui.selId);
      const s = idx >= 0 ? deckRef.current.slides[idx] : null;
      if (s) {
        setPresentSel(idx);
        presentSelRef.current = idx;
        window.requestAnimationFrame(() => focusFrameRef.current(s.id, presentSettings.fit));
      }
    }
    setPresentOpen(true);
    // 开抽屉就排队画缩略图（别等下一次 onChange 的防抖）
    thumbsOnRef.current = true;
    scheduleThumbs(true);
  }, [readPresentSettings, scheduleThumbs, presentBoardKey, presentSettings.fit]);
  const changePresentSetting = useCallback(
    <K extends keyof PresentationSettings,>(key: K, value: PresentationSettings[K]): void => {
      const next = normalizePresentationSettings({ ...presentSettings, [key]: value });
      if (next[key] === presentSettings[key]) return;
      setPresentSettings(next);
      onPresentationSetting(key, next[key]);
      // 放映中：观感项立刻生效；其余写回快照，下一步/下一段打字按新值走
      if (presentingRef.current) presentLiveRef.current(key, next[key]);
    },
    [onPresentationSetting, presentSettings],
  );
  /**
   * 把镜头对准画框：自算 fit（不依赖 scrollToContent——0.18.1 在嵌入环境里
   * 对「传 id / 传数组」两种分支都不稳，经常不放大，导致整块宽白板缩小显示、
   * 画框只占一角被黑幕盖住、文字看不清）。
   * 直接读 appState.width/height 算目标 scrollX/scrollY/zoom，再短 tween 平滑过去；
   * 放映补丁一律 NEVER，不进撤销栈。scrim 的 rAF 读的是同一份 live appState，洞跟着走。
   *
   * scroll 口径对齐 vendor（jut → _Me，见 engine.js）：屏幕映射是
   * `screen = (scene + scroll) * zoom`，要把场景点 cx 对准视口中线 vw/2，就得
   * `(cx + scrollX) * zoom = vw/2` ⇒ **`scrollX = vw / (2 * zoom) - cx`**。
   * 符号写反（写成 `cx - vw/(2*zoom)`）会让镜头飞到画布另一侧——上一轮就踩过：
   * 点第 2 页却把镜头甩到左边，看不到目标画框。改动这个公式前先对一眼 _Me。
   */
  const presentCamRafRef = useRef(0);
  const focusFrame = useCallback(
    (frameId: string, fit = 0.92): void => {
      if (!api) return;
      const all = api.getSceneElements();
      const frame = all.find((e) => e.id === frameId);
      if (!frame) return;
      const members = all.filter((e) => (e as { frameId?: string | null }).frameId === frameId);
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const e of [frame, ...members]) {
        if ((e as { isDeleted?: boolean }).isDeleted) continue;
        x0 = Math.min(x0, e.x);
        y0 = Math.min(y0, e.y);
        x1 = Math.max(x1, e.x + (e.width ?? 0));
        y1 = Math.max(y1, e.y + (e.height ?? 0));
      }
      const bw = x1 - x0, bh = y1 - y0;
      if (!(bw > 0) || !(bh > 0)) return;
      const st = api.getAppState();
      // 全屏切换后 vendor 的 width/height 是 ResizeObserver → setState 异步更新的，
      // fullscreenchange（或点 ⛶）后一帧读 appState 仍是旧视口：按旧视口算出的
      // zoom/scroll 会让当前页既不居中也不铺满，要翻一页再翻回来才对。
      // 直接量 vendor 容器（updateDOMRect 量的也是它），布局提交后就是真实尺寸。
      const box = canvasRef.current?.querySelector<HTMLElement>(".excalidraw")?.getBoundingClientRect();
      const vw = box && box.width > 0 ? box.width : st.width || 1200;
      const vh = box && box.height > 0 ? box.height : st.height || 800;
      presentFitSizeRef.current = { w: vw, h: vh };
      // zoom 口径同 vendor：min(可用宽/bound宽, 可用高/bound高) * viewportZoomFactor
      const zoom = Math.min((vw * fit) / bw, (vh * fit) / bh);
      const cx = x0 + bw / 2, cy = y0 + bh / 2;
      // scroll 口径同 vendor _Me：(viewport/2)/zoom - sceneCenter（**减号在前**）
      const toScrollX = vw / (2 * zoom) - cx;
      const toScrollY = vh / (2 * zoom) - cy;
      const fromScrollX = st.scrollX ?? 0;
      const fromScrollY = st.scrollY ?? 0;
      const fromZoom = st.zoom?.value || 1;
      const start = performance.now();
      if (presentCamRafRef.current) window.cancelAnimationFrame(presentCamRafRef.current);
      let first = true;
      const tick = (): void => {
        const t = Math.min(1, (performance.now() - start) / PRESENT_CAM_MS);
        // easeOutQuart（官方同款）：起步就是最快，尾巴慢慢收，不留「先愣一下」的头
        const e = 1 - Math.pow(1 - t, 4);
        const appState: Record<string, unknown> = {
          scrollX: fromScrollX + (toScrollX - fromScrollX) * e,
          scrollY: fromScrollY + (toScrollY - fromScrollY) * e,
          // zoom 走等比插值：线性插值在 0.5→1.6 这种跨度上是「先慢后猛地冲」，
          // 只有按倍数分步才是视觉上匀速的推近（官方 interpolateValue 同款）
          zoom: { value: fromZoom * Math.pow(zoom / fromZoom, e) },
        };
        // 飞行期间让 vendor 别因为 zoom 每帧在变就重建元素离屏缓存（官方动画也这么开）
        if (first || t >= 1) appState.shouldCacheIgnoreZoom = t < 1;
        api.updateScene({ appState: appState as never, captureUpdate: CaptureUpdateAction.NEVER });
        if (t < 1) {
          first = false;
          presentCamRafRef.current = window.requestAnimationFrame(tick);
        } else presentCamRafRef.current = 0;
      };
      presentCamRafRef.current = window.requestAnimationFrame(tick);
    },
    [api],
  );
  focusFrameRef.current = focusFrame;
  // 面板跳页要和放映用同一份取景系数；滑块虽然退役了，已落盘的 fit 仍要沿用，
  // 否则点页码跳过去永远是写死的 0.92（读的是快照值，见 readPresentSettings）
  const jumpToSlide = useCallback(
    (slide: Slide): void => focusFrame(slide.id, presentSettings.fit),
    [focusFrame, presentSettings.fit],
  );

  /**
   * 第八十一轮：新建一页标准画框。
   * 一次 updateScene 落地（一个撤销点），随后把镜头开过去——新页插在末页右侧、
   * 很可能在视口外，不飞过去用户会以为没插上。
   */
  const addDeckSlide = useCallback(
    (ratio: FrameRatio): void => {
      if (!api) return;
      const all = api.getSceneElements();
      const boxes = all
        .filter((e) => e.type === "frame" && !e.isDeleted)
        .map((f) => ({ x: f.x, y: f.y, width: f.width ?? 0, height: f.height ?? 0 }));
      const last = deck.slides[deck.slides.length - 1];
      const anchor = last ? { x: last.x, y: last.y, width: last.w, height: last.h } : null;
      const size = frameSizeFor(ratio, anchor);
      let at = nextFrameSpot(boxes, anchor);
      if (!at) {
        const c = viewportCenter(api);
        at = { x: Math.round(c.x - size.width / 2), y: Math.round(c.y - size.height / 2) };
      }
      const el = makeElement({
        type: "frame",
        x: at.x,
        y: at.y,
        width: size.width,
        height: size.height,
        name: t("第 {n} 页", { n: deck.slides.length + 1 }),
      });
      const id = String(el.id);
      api.updateScene({
        elements: [...all, el as never],
        appState: { selectedElementIds: { [id]: true } } as never,
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
      setPresentSel(deck.slides.length);
      window.requestAnimationFrame(() => focusFrame(id, presentSettings.fit));
      notify(t("已插入 {ratio} 画框 · {w}×{h}", { ratio, w: size.width, h: size.height }));
    },
    [api, deck.slides, focusFrame, notify, presentSettings.fit],
  );

  /** 放映补丁一律 NEVER：不进撤销栈、不产生撤销点，退出回填后画布回到放映前 */
  const applyRunPatches = useCallback(
    (patches: RunPatch[]): void => {
      if (!api || patches.length === 0) return;
      const byId = new Map(patches.map((p) => [p.id, p.opacity]));
      api.updateScene({
        elements: api.getSceneElements().map((e) => (byId.has(e.id) ? { ...e, opacity: byId.get(e.id) as number } : e)) as never,
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    },
    [api],
  );
  /** 文本补丁同样 NEVER；只动 text，width / height / originalText 原样带着（见 typewriter 头注释） */
  const applyTextPatches = useCallback(
    (patches: TextPatch[]): void => {
      if (!api || patches.length === 0) return;
      const byId = new Map(patches.map((p) => [p.id, p.text]));
      api.updateScene({
        elements: api.getSceneElements().map((e) => (byId.has(e.id) ? { ...e, text: byId.get(e.id) as string } : e)) as never,
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    },
    [api],
  );
  /**
   * 第八十二轮：出场动画的补丁写法。
   *
   * 只写 opacity + x/y，而且 x/y 一律从「进动画那一刻抓的基准」加偏移算出来——
   * 绝不写 `live.x + dx`（那会把上一帧的偏移当成真坐标累加，元素会一路飘出画框）。
   * 和 opacity 补丁同样是 NEVER：不进撤销栈、不落盘，退出按快照回填。
   */
  const applyPosePatches = useCallback(
    (patches: PosePatch[]): void => {
      if (!api || patches.length === 0) return;
      const byId = new Map(patches.map((p) => [p.id, p]));
      api.updateScene({
        elements: api
          .getSceneElements()
          .map((e) => {
            const p = byId.get(e.id);
            return p ? { ...e, opacity: p.opacity, x: p.x, y: p.y } : e;
          }) as never,
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    },
    [api],
  );
  /**
   * 第八十六轮：「划线」的几何补丁。
   * 只写裁剪后的 points + 宽高 + opacity，NEVER 与坐标补丁同一口径；
   * x/y 不挪（折线坐标相对元素原点），所以和 applyPosePatches 分开两条路，互不覆盖。
   * 第八十八轮的形状还多一步换形：擦的时候 type 临时改成 line（`polygon` 打开、圆角必须
   * 关掉——带 roundness 的 line 在 vendor 里走曲线，轮廓会糊成圆滑的绳子），收笔再写回原类型。
   * 第九十一轮的箭头/连线描线再多一步 `trace`：箭头尖、肘形路由、实线的圆角临时关掉，
   * 收笔按快照一并写回（原因见 presentation-draw 的描线注释）。
   */
  const applyDrawPatches = useCallback(
    (patches: DrawPatch[]): void => {
      if (!api || patches.length === 0) return;
      const byId = new Map(patches.map((p) => [p.id, p]));
      api.updateScene({
        elements: api
          .getSceneElements()
          .map((e) => {
            const p = byId.get(e.id);
            if (!p) return e;
            const next: Record<string, unknown> = {
              ...e,
              x: p.x,
              y: p.y,
              width: p.width,
              height: p.height,
              opacity: p.opacity,
            };
            if (p.points) next.points = p.points;
            if (p.swap) {
              next.type = "line";
              next.polygon = true;
              next.roundness = null;
            } else if (p.restore) {
              // 换回来的元素身上还留着上一帧的 points（形状本来没有这个字段），
              // 不删掉会被自动保存写进板子文件
              if (p.restore.type !== "line" && p.restore.type !== "arrow") delete next.points;
              next.type = p.restore.type;
              next.polygon = p.restore.polygon;
              next.roundness = p.restore.roundness;
              next.elbowed = p.restore.elbowed;
              next.startArrowhead = p.restore.startArrowhead;
              next.endArrowhead = p.restore.endArrowhead;
            }
            if (p.trace) {
              // 描线中：尖关掉（否则每过一次拐点缩成一丝再长回来）、肘形路由关掉
              // （否则 vendor 拿移动的笔尖重算圆角，拐角在笔尖底下撑开）；
              // 实线再关圆角走折线，虚线留着让虚线留在一条子路径里。
              next.elbowed = false;
              next.startArrowhead = null;
              next.endArrowhead = null;
              if (p.trace.flat) next.roundness = null;
            }
            return next;
          }) as never,
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    },
    [api],
  );
  /**
   * 在飞的动画：分组（错峰）+ 每个元素的基准坐标与终值 opacity。
   * 换页 / 跳页 / 退出之前都要先 finishMotion 落终态，否则中断在那一帧的元素
   * 会停在半空，而且下一次动画会把「半空的坐标」当成基准。
   */
  /** 描线覆盖层：画终态 rough 操作流的副本，遮罩带逐步揭开（见 presentation-ink） */
  const inkRef = useRef<InkHandle | null>(null);
  const motionRef = useRef<{
    raf: number;
    groups: MotionGroup[];
    /** 基准：x/y 是进动画那一刻的真坐标，el 是同一份原始元素（points 只读快照） */
    base: Map<string, { x: number; y: number; el: RunElement }>;
    target: Map<string, number>;
    /** 效果为「划线」的分组 → 可划部分的外接框；null = 这一组没有填充面，靠 trace 画 */
    draw: Map<string, DrawBox | null>;
    /** 箭头/连线的描线路径（按元素）：有它就走「沿路径长出来」，没有就淡入 */
    trace: Map<string, StrokePath | null>;
    /** 走覆盖层描线的元素（终态 rough 副本）；不在表里的 trace 元素仍走几何重渲染 */
    ink: Map<string, InkItem>;
    /** 划线进度里已经藏掉 / 已经收笔的元素：只在状态翻转那一帧写一次 */
    hidden: Set<string>;
    settled: Set<string>;
  } | null>(null);
  const finishMotion = useCallback((): void => {
    const m = motionRef.current;
    if (!m) return;
    motionRef.current = null;
    if (m.raf) window.cancelAnimationFrame(m.raf);
    inkRef.current?.clear();
    const out: PosePatch[] = [];
    const geo: DrawPatch[] = [];
    for (const [id, b] of m.base) {
      const want = m.target.get(id) ?? OPACITY_DEFAULT;
      out.push({ id, x: b.x, y: b.y, opacity: want });
      // 划线中途被打断：几何也要按快照回填，否则元素停在「擦了一半 / 画了一半」的形状
      if (isDrawableElement(b.el) || isTraceableStroke(b.el)) geo.push(restorePatchOf(b.el, want));
    }
    applyDrawPatches(geo);
    applyPosePatches(out);
  }, [applyDrawPatches, applyPosePatches]);
  /**
   * 这一拍新露出的元素起飞。返回 false = 没得动（调用方回落硬切）。
   * `together` = 整页一起出（step=-1）：错峰全部归零，那是用户明确要的「一起」。
   */
  const startMotion = useCallback(
    (ids: readonly string[], together: boolean): boolean => {
      const snap = presentSnapRef.current;
      if (!snap || !api || ids.length === 0) return false;
      const all = api.getSceneElements() as unknown as RunElement[];
      const groups = motionGroups(all as readonly MotionElementLike[], ids, together);
      if (groups.length === 0) return false;
      const live = new Map(all.map((e) => [e.id, e]));
      const base = new Map<string, { x: number; y: number; el: RunElement }>();
      const target = new Map<string, number>();
      const draw = new Map<string, DrawBox | null>();
      const trace = new Map<string, StrokePath | null>();
      const ink = new Map<string, InkItem>();
      for (const g of groups) {
        for (const id of g.ids) {
          const e = live.get(id);
          if (!e) continue;
          base.set(id, { x: e.x, y: e.y, el: e });
          target.set(id, snap.original.get(id) ?? OPACITY_DEFAULT);
        }
        if (g.effect === "draw") {
          const members = g.ids.flatMap((id) => {
            const e = live.get(id);
            return e ? [e] : [];
          });
          draw.set(g.key, drawBoxOf(members));
          for (const id of g.ids) {
            const e = live.get(id);
            if (!e || isDrawableElement(e) || !isTraceableStroke(e)) continue;
            const path = strokePathOf(e);
            // 能复刻终态 rough 操作流的走覆盖层；有填充面等复刻不了的仍走几何重渲染
            const shape = path ? inkShapeOf(e as unknown as InkElementLike) : null;
            if (path && shape) {
              ink.set(id, {
                id,
                shape,
                path,
                x: e.x,
                y: e.y,
                opacity: target.get(id) ?? OPACITY_DEFAULT,
              });
            } else {
              trace.set(id, path);
            }
          }
        }
      }
      if (base.size === 0) return false;
      const run: NonNullable<typeof motionRef.current> = {
        raf: 0,
        groups,
        base,
        target,
        draw,
        trace,
        ink,
        hidden: new Set(),
        settled: new Set(),
      };
      motionRef.current = run;
      inkRef.current?.begin([...ink.values()]);
      const start = performance.now();
      const frame = (): void => {
        if (motionRef.current !== run) return;
        const elapsed = performance.now() - start;
        const out: PosePatch[] = [];
        const geo: DrawPatch[] = [];
        let done = true;
        for (const g of run.groups) {
          const local = elapsed - g.delay;
          if (local < EFFECTS[g.effect].ms) done = false;
          const p = poseOf(g.effect, local);
          if (g.effect === "draw") {
            const box = run.draw.get(g.key) ?? null;
            for (const id of g.ids) {
              const b = run.base.get(id);
              if (!b) continue;
              const want = run.target.get(id) ?? OPACITY_DEFAULT;
              const painted = run.ink.get(id);
              if (painted) {
                // 覆盖层描线：画布元素压成透明，进度只推遮罩；收笔撤层还原，
                // 两边是同一份 rough 操作流，落定不发生任何几何变化
                if (p.o >= 1) {
                  if (!run.settled.has(id)) {
                    run.settled.add(id);
                    run.hidden.delete(id);
                    inkRef.current?.end(id);
                    geo.push(restorePatchOf(b.el, want));
                  }
                } else {
                  run.settled.delete(id);
                  inkRef.current?.reveal(id, p.o);
                  if (!run.hidden.has(id)) {
                    run.hidden.add(id);
                    out.push({ id, x: b.x, y: b.y, opacity: 0 });
                  }
                }
                continue;
              }
              // 填充面走前沿清洗扫；箭头/连线沿自己的路径长出来
              const f =
                isDrawableElement(b.el) && box
                  ? drawFrame(b.el, box, p.o, want)
                  : run.trace.get(id)
                    ? traceFrame(b.el, run.trace.get(id) as StrokePath, p.o)
                    : null;
              if (!f) {
                // 绑定文字这类没几何可动的成员：跟着淡入
                out.push({ id, x: b.x, y: b.y, opacity: Math.round(want * p.o) });
                continue;
              }
              if (f.kind === "hidden") {
                if (!run.hidden.has(id)) {
                  run.hidden.add(id);
                  out.push({ id, x: b.x, y: b.y, opacity: 0 });
                }
              } else if (f.kind === "done") {
                if (!run.settled.has(id)) {
                  run.settled.add(id);
                  run.hidden.delete(id);
                  geo.push(restorePatchOf(b.el, want));
                }
              } else {
                run.hidden.delete(id);
                run.settled.delete(id);
                geo.push({ id, ...f.geom, opacity: want });
              }
            }
            continue;
          }
          for (const id of g.ids) {
            const b = run.base.get(id);
            if (!b) continue;
            out.push({
              id,
              x: b.x + p.dx,
              y: b.y + p.dy,
              opacity: Math.round((run.target.get(id) ?? OPACITY_DEFAULT) * p.o),
            });
          }
        }
        if (geo.length > 0) applyDrawPatches(geo);
        if (!done) {
          if (out.length > 0) applyPosePatches(out);
          run.raf = window.requestAnimationFrame(frame);
          return;
        }
        // 收尾不再逐帧写，直接落终态（偏移归零、几何回原样、opacity 回元素自己的原值）
        motionRef.current = null;
        inkRef.current?.clear();
        const final: PosePatch[] = [];
        const finalGeo: DrawPatch[] = [];
        for (const [id, b] of run.base) {
          const want = run.target.get(id) ?? OPACITY_DEFAULT;
          final.push({ id, x: b.x, y: b.y, opacity: want });
          if (isDrawableElement(b.el) || isTraceableStroke(b.el)) finalGeo.push(restorePatchOf(b.el, want));
        }
        applyDrawPatches(finalGeo);
        applyPosePatches(final);
      };
      // 第一帧立刻写：否则这一拍会先闪一下全文/全显，再从头飞
      frame();
      return true;
    },
    [api, applyDrawPatches, applyPosePatches],
  );
  /**
   * 把某个游标落到场景上：纯函数算「该显示谁」，和现场比差异再写。
   *
   * 第八十二轮：拆开两种补丁——**藏起来的硬切**（一步切黑，不动画），
   * **新露出的起飞**（opacity + 临时位移，同拍按 70ms 错峰）。
   * 只有向前推进（advance/enter）才动；跳页、倒退、放映中换口径一律给终态——
   * 拖进度条时要的是「立刻到位」，不是排队飞一遍。
   */
  const presentApply = useCallback(
    (cur: Cursor, kind: PresentNav = "jump"): void => {
      const snap = presentSnapRef.current;
      if (!snap || !api) return;
      const plan = snap.plans[cur.page];
      if (!plan) return;
      finishMotion();
      const patches = buildRunPatches(
        api.getSceneElements() as unknown as RunElement[],
        plan,
        cur.step,
        snap.original,
      );
      const hide = patches.filter((p) => p.opacity === 0);
      const show = patches.filter((p) => p.opacity !== 0);
      applyRunPatches(hide);
      const ids = show.map((p) => p.id);
      // 整页一起出（无分条的页）才把错峰归零；分条页的 -1 是空拍，没有元素要错峰
      const together = plan.units.length === 0;
      if (kind === "jump" || !startMotion(ids, together)) applyRunPatches(show);
    },
    [api, applyRunPatches, finishMotion, startMotion],
  );

  const bumpAutoDeadline = useCallback((): void => {
    // 暂停中不排下一次自动推进；恢复时由 togglePresentPause 重新排期
    if (presentPausedRef.current) {
      presentDeadlineRef.current = 0;
      return;
    }
    const snap = presentSnapRef.current;
    presentDeadlineRef.current =
      snap && snap.autoAdvance > 0 ? performance.now() + snap.autoAdvance * 1000 : 0;
  }, []);

  /** 打字收尾：立刻补全所有在打的文本（打字中按 next 只补完，不翻页） */
  const finishTyping = useCallback((): void => {
    const run = typingRef.current;
    if (!run) return;
    typingRef.current = null;
    window.cancelAnimationFrame(run.raf);
    const all = api ? (api.getSceneElements() as unknown as TextElementLike[]) : [];
    applyTextPatches(buildTextPatches(all, new Map(run.targets.map((t) => [t.id, t.parts.join("")]))));
    bumpAutoDeadline();
  }, [api, applyTextPatches, bumpAutoDeadline]);

  /**
   * 给这一步新露出的文本开打字机：先清空（与 opacity 同一事件循环，不闪全文），
   * 再由独立 rAF 逐字补。返回是否真的在打（没有文本目标就交给自动前进计时）。
   */
  const startTyping = useCallback(
    (ids: readonly string[]): boolean => {
      const snap = presentSnapRef.current;
      if (!snap || !api || !snap.typewriter || ids.length === 0) return false;
      const live = api;
      const all = live.getSceneElements() as unknown as TextElementLike[];
      const targets = typingTargets(all, ids).map((t) => ({
        id: t.id,
        parts: graphemes(t.text),
        withCursor: false,
      }));
      if (targets.length === 0) return false;
      if (snap.cursor) targets[targets.length - 1].withCursor = true;
      const run: NonNullable<typeof typingRef.current> = {
        targets,
        start: performance.now(),
        speed: Math.max(TYPEWRITER_MIN_MS, snap.speed),
        raf: 0,
        lastSig: "",
      };
      typingRef.current = run;
      applyTextPatches(buildTextPatches(all, new Map(targets.map((t) => [t.id, ""]))));
      const tick = (): void => {
        if (typingRef.current !== run) return;
        const elapsed = performance.now() - run.start;
        let done = true;
        const desired = new Map<string, string>();
        for (const t of run.targets) {
          const n = Math.min(t.parts.length, Math.floor(elapsed / run.speed));
          if (n < t.parts.length) done = false;
          let text = typedPrefix(t.parts, n);
          if (t.withCursor && n < t.parts.length && cursorVisible(elapsed)) text += TYPEWRITER_CURSOR;
          desired.set(t.id, text);
        }
        if (done) {
          typingRef.current = null;
          applyTextPatches(
            buildTextPatches(
              live.getSceneElements() as unknown as TextElementLike[],
              new Map(run.targets.map((t) => [t.id, t.parts.join("")])),
            ),
          );
          bumpAutoDeadline();
          return;
        }
        const sig = [...desired].map(([id, text]) => `${id}\u0000${text}`).join("\u0001");
        if (sig !== run.lastSig) {
          run.lastSig = sig;
          applyTextPatches(
            buildTextPatches(live.getSceneElements() as unknown as TextElementLike[], desired),
          );
        }
        run.raf = window.requestAnimationFrame(tick);
      };
      run.raf = window.requestAnimationFrame(tick);
      return true;
    },
    [api, applyTextPatches, bumpAutoDeadline],
  );
  /** 取消排队落地定时器：清 pending 的每一处都要一起清，否则旧定时器会把新意图提前落地 */
  const cancelPresentFlush = (): void => {
    if (!presentFlushTimerRef.current) return;
    window.clearTimeout(presentFlushTimerRef.current);
    presentFlushTimerRef.current = 0;
  };
  /**
   * 记下一次换页意图，并把落地时刻钉在飞行窗结束那一瞬（不等 60ms 轮询）。
   * 若期间又开了新的飞行窗（全屏尺寸稳定后重取景会），定时器自己顺延——宁可晚一点落，
   * 也不要插在两段飞行中间当第三段。
   */
  const queuePresent = (nav: NavState, kind: PresentNav): void => {
    presentPendingRef.current = { nav, kind };
    cancelPresentFlush();
    const fire = (): void => {
      presentFlushTimerRef.current = 0;
      const pending = presentPendingRef.current;
      if (!pending) return;
      const left = presentCamUntilRef.current - performance.now();
      if (left > 0) {
        presentFlushTimerRef.current = window.setTimeout(fire, left);
        return;
      }
      presentPendingRef.current = null;
      presentGoRef.current(pending.nav, pending.kind);
    };
    presentFlushTimerRef.current = window.setTimeout(
      fire,
      Math.max(0, presentCamUntilRef.current - performance.now()),
    );
  };
  /**
   * 落一次导航：动镜头 + 落补丁 + 起打字。
   *
   * 第七十六轮：入参从 Cursor 改成 NavState——访问栈与「已走过的边」是导航的一部分，
   * 只靠 {page,step} 表达不了「沿图绕回」。Cursor 由 NavState 派生。
   */
  const presentGo = useCallback(
    (nav: NavState, kind: PresentNav = "jump"): void => {
      const snap = presentSnapRef.current;
      if (!snap) return;
      const prevNav = presentNavRef.current;
      const prev = prevNav ? toCursor(prevNav) : null;
      const next = toCursor(nav);
      const pageChanged = !!prev && next.page !== prev.page;
      if (pageChanged && performance.now() < presentCamUntilRef.current) {
        // 镜头还在飞：记下最后意图，飞行窗一结束就追——快速连按既不丢页，也不留空窗
        queuePresent(nav, kind);
        return;
      }
      if (pageChanged) {
        presentCamUntilRef.current = performance.now() + PRESENT_CAM_MS;
        focusFrame(snap.plans[next.page].frameId, snap.fit);
      }
      setPresenting(next);
      presentNavRef.current = nav;
      presentApply(next, kind);
      if (kind === "advance" || kind === "enter") {
        // 只有向前推进才打字；跳页 / 后退直接给全文
        const started = startTyping(newlyRevealedIds(snap.plans[next.page], prev, next));
        presentDeadlineRef.current = 0;
        if (!started) bumpAutoDeadline();
      } else {
        bumpAutoDeadline();
      }
    },
    [bumpAutoDeadline, focusFrame, presentApply, startTyping],
  );
  presentGoRef.current = presentGo;

  /** 点进度点 = 跳到那一页的**整页态**（落到最后一条，而不是只露第一条） */
  const presentJump = useCallback(
    (page: number): void => {
      const snap = presentSnapRef.current;
      const cur = presentNavRef.current;
      if (!snap || !cur) return;
      finishTyping();
      cancelPresentFlush();
      presentPendingRef.current = null;
      presentGo(navJump(snap.plans, cur, page), "jump");
    },
    [finishTyping, presentGo],
  );

  /**
   * 放映中改偏好（设置气泡里的每一次勾选/拖动都走这里）：
   * - 观感三项（遮罩 / 隐藏网格 / 全屏）**立刻**落到现场；
   * - 「逐条出场」例外地要当场重算每页计划并重落游标——它改的是页的形状，
   *   拖到下一步才生效会让面板和画面各说各话；
   * - 其余（打字机/光标/速度/自动前进/留白/方向导航）写回快照，
   *   从下一步、下一段打字或下一次镜头飞行起生效。
   * 只动本次放映的运行时；落盘由 changePresentSetting 负责。
   */
  presentLiveRef.current = (key, value): void => {
    const snap = presentSnapRef.current;
    if (!snap) return;
    switch (key) {
      case "scrim":
        setPresentScrim(value as boolean);
        return;
      case "hideGrid": {
        const hide = value as boolean;
        api?.updateScene({
          appState: { gridModeEnabled: hide ? false : snap.grid } as never,
          captureUpdate: CaptureUpdateAction.NEVER,
        });
        return;
      }
      case "fullscreen":
        applyFullscreen(value as boolean);
        return;
      case "reveal": {
        snap.reveal = value as boolean;
        snap.plans = snap.plans.map((p, i) =>
          planPage(snap.thumbElements, p.frameId, snap.reveal && snap.pageReveal[i], snap.autoEffects),
        );
        const cur = presentNavRef.current;
        if (!cur) return;
        finishTyping();
        cancelPresentFlush();
        presentPendingRef.current = null;
        // 游标 -1 在整页页是「全显」、在分条页是「空拍」——换口径后要保住眼前的画面：
        // 原本全显的页落到新计划的最后一条，别因为刚刚打开逐条就整页消失。
        const clamped = clampCursor(snap.plans, toCursor(cur));
        const step = cur.step < 0 ? lastStep(snap.plans[clamped.page]) : clamped.step;
        presentGo(fromCursor({ page: clamped.page, step }, cur), "jump");
        return;
      }
      case "autoAdvance":
        snap.autoAdvance = value as number;
        bumpAutoDeadline();
        return;
      case "typewriter":
        snap.typewriter = value as boolean;
        return;
      case "cursor":
        snap.cursor = value as boolean;
        return;
      case "speed":
        snap.speed = value as number;
        return;
      case "fit":
        snap.fit = value as number;
        return;
      case "directional":
        snap.directional = value as boolean;
        return;
      default:
        return;
    }
  };
  /*
   * 唯一 interval（60ms）：只管自动前进到点后走一步（打字中 / 飞行中 / 有排队时先不走）。
   * 排队换页的落地已经交给 queuePresent 的定时器——它钉在飞行窗结束那一瞬，
   * 用轮询落地会额外拖出最多 60ms 的空窗，连按就变成「飞一段、卡一下」。
   */
  useEffect(() => {
    if (!presenting) return;
    const timer = window.setInterval(() => {
      const now = performance.now();
      if (typingRef.current || presentPendingRef.current || presentPausedRef.current) return;
      const snap = presentSnapRef.current;
      if (!snap || snap.autoAdvance <= 0) return;
      if (now < presentCamUntilRef.current) return;
      const deadline = presentDeadlineRef.current;
      if (deadline > 0 && now >= deadline) {
        presentDeadlineRef.current = 0;
        presentNextRef.current();
      }
    }, 60);
    return () => window.clearInterval(timer);
  }, [presenting]);

  // 卸载兜底：飞行中的相机 rAF 与排队落地定时器都要归零，否则回调会打到已销毁的画布上
  useEffect(
    () => () => {
      if (presentCamRafRef.current) window.cancelAnimationFrame(presentCamRafRef.current);
      if (presentFlushTimerRef.current) window.clearTimeout(presentFlushTimerRef.current);
    },
    [],
  );

  /**
   * 进片场：先抓快照（原始 opacity / 全文 + 视口 + 视图模式 + 放映偏好），
   * 再关编辑、藏抽屉、落第一屏。不主动 flush——放映不改磁盘。
   *
   * 第七十六轮（照搬 Advanced Canvas）：
   * - **建有向图**：画框=节点、画框间的箭头=边。有边就沿边走，没有就线性翻页。
   * - **关画框渲染**：frameRendering 关掉，框线/画框名/裁剪都没了，成员照常渲染。
   *   （这是「放映全空」的根治点——不再把画框 opacity 压 0，也不清零非当前页。）
   */
  const enterPresentation = useCallback((startFrameId?: string, startStep?: number): void => {
    if (!api) return;
    const all = api.getSceneElements() as unknown as RunElement[];
    const shown = visibleSlides(deck);
    if (shown.length === 0) {
      notify(t("先画一个画框，再开始演示"));
      return;
    }
    const ps = readPresentSettings();
    const st = api.getAppState();
    // 建图：节点 = 入片页的画框；边 = 画框之间的箭头
    const frames: GraphFrame[] = shown.map((s) => ({
      id: s.id,
      x: s.x,
      y: s.y,
      width: s.w,
      height: s.h,
    }));
    const built = buildSlideGraph(all as unknown as Parameters<typeof buildSlideGraph>[0], frames);
    const graph = built.edges.length > 0 ? built : null;
    /** 页面级例外：这一页设成「整页一起出」时，全局逐条开关管不着它 */
    const pageReveal = shown.map((s) => s.reveal !== "all");
    presentSnapRef.current = {
      plans: shown.map((s, i) => planPage(all, s.id, ps.reveal && pageReveal[i], ps.autoEffects)),
      titles: shown.map((s) => t(slideTitle(s))),
      graph,
      original: snapshotOpacity(all),
      pose: snapshotPose(all),
      textOriginal: snapshotText(all as unknown as TextElementLike[]),
      scrollX: st.scrollX,
      scrollY: st.scrollY,
      zoom: st.zoom.value,
      viewModeEnabled: !!st.viewModeEnabled,
      frameRendering: {
        enabled: st.frameRendering?.enabled !== false,
        name: st.frameRendering?.name !== false,
        outline: st.frameRendering?.outline !== false,
        clip: st.frameRendering?.clip !== false,
      },
      scrim: ps.scrim,
      hideGrid: ps.hideGrid,
      grid: !!st.gridModeEnabled,
      reveal: ps.reveal,
      pageReveal,
      thumbElements: all,
      typewriter: ps.typewriter,
      cursor: ps.cursor,
      speed: ps.speed,
      fit: ps.fit,
      autoAdvance: ps.autoAdvance,
      directional: ps.directional,
      fullscreen: ps.fullscreen,
      autoEffects: { ...ps.autoEffects },
    };
    // 即时项的运行时状态：改设置立刻看得到，不改快照
    setPresentScrim(ps.scrim);
    setPresentFullscreen(false);
    setPresentMaskColor(presentBgRef.current());
    if (autoSaveTimer.current !== null) {
      window.clearTimeout(autoSaveTimer.current);
      autoSaveTimer.current = null;
    }
    if (typingRef.current) {
      window.cancelAnimationFrame(typingRef.current.raf);
      typingRef.current = null;
    }
    presentingRef.current = true;
    cancelPresentFlush();
    presentCamUntilRef.current = 0;
    presentPendingRef.current = null;
    presentNavRef.current = null;
    presentDeadlineRef.current = 0;
    // 每次开演都从「未暂停」起，暂停只是本次放映的运行时状态
    presentPausedRef.current = false;
    setPresentPaused(false);
    api.updateScene({
      appState: {
        viewModeEnabled: true,
        selectedElementIds: {},
        // 关画框渲染：框线/名字/裁剪消失，成员照常画（不再靠压 opacity 藏画框）
        frameRendering: { enabled: false, name: false, outline: false, clip: false },
        // 第八十轮：网格是编辑辅助，放映默认藏起来；退出无条件还原（见 exitPresentation）
        gridModeEnabled: ps.hideGrid ? false : !!st.gridModeEnabled,
      } as never,
      captureUpdate: CaptureUpdateAction.NEVER,
    });
    /*
     * 起点三档（第八十七轮）：页卡播放键指定的页 > 图的起点 > 片单第一页。
     * 图仍原样建——从中间页起播时后退最多回到这一页，不再补播前面的页。
     */
    const plans = presentSnapRef.current.plans;
    const at = startFrameId ? shown.findIndex((s) => s.id === startFrameId) : -1;
    const startPage = at >= 0 ? at : graph ? Math.max(0, shown.findIndex((s) => s.id === graph.start)) : 0;
    const nav = navStart(plans, graph, startPage, startStep);
    presentNavRef.current = nav;
    setPresentOpen(false);
    // 放映中底栏的页码预览也要缩略图：抽屉没来得及画完的，用进片场快照继续补
    thumbsOnRef.current = true;
    scheduleThumbs(true);
    setPresentSel(nav.page);
    focusFrame(plans[nav.page].frameId, presentSnapRef.current.fit);
    if (nav.step > 0) {
      /*
       * 第九十轮「从这一步播放」：先把前几步**无动画**落到现场，再从这一步推进。
       * 直接 presentGo(nav,"enter") 会把 0..N 全当成「新露出」一起飞进来，
       * 用户看到的是整页突然弹一下，而不是「前几步已就位、这一次走这一条」。
       */
      const before = nav.step - 1;
      presentNavRef.current = { ...nav, step: before };
      presentApply({ page: nav.page, step: before }, "jump");
      presentGo(nav, "advance");
    } else {
      presentGo(nav, "enter");
    }
    // 全屏：进片场就申请（失败静默降级为窗口模式）
    if (ps.fullscreen) applyFullscreen(true);
  }, [
    api,
    applyFullscreen,
    deck,
    focusFrame,
    notify,
    presentApply,
    presentGo,
    readPresentSettings,
    scheduleThumbs,
  ]);

  /**
   * 退片场：按快照回填 opacity + 全文 + 视口 + viewModeEnabled，然后才摘闸。
   * 回填与脱闸之间不能夹异步——onChange 同步回调时 presentingRef 还得是 true，
   * 否则那一帧的指纹会把画布判脏。
   */
  const exitPresentation = useCallback((): void => {
    const snap = presentSnapRef.current;
    if (!snap) return;
    if (typingRef.current) {
      window.cancelAnimationFrame(typingRef.current.raf);
      typingRef.current = null;
    }
    // 第八十二轮：动画还在飞就先落终态，否则回填读到的基准是「半空中的坐标」
    finishMotion();
    // 退全屏：无条件调一次，host 已经退出时会早退（状态以真实 fullscreenElement 为准）
    applyFullscreen(false);
    if (api) {
      const elems = api.getSceneElements();
      const all = elems as unknown as (RunElement & TextElementLike)[];
      const opById = new Map(buildRestorePatches(all, snap.original).map((p) => [p.id, p.opacity]));
      const textById = new Map(buildTextRestorePatches(all, snap.textOriginal).map((p) => [p.id, p.text]));
      const poseById = new Map(buildRestorePoses(all, snap.pose).map((p) => [p.id, p]));
      // 飞行中退出：先掐掉相机 rAF，否则它会在回填之后继续抢写 scroll/zoom（镜头自己飘）
      if (presentCamRafRef.current) {
        window.cancelAnimationFrame(presentCamRafRef.current);
        presentCamRafRef.current = 0;
      }
      api.updateScene({
        elements: elems.map((e) => {
          const op = opById.get(e.id);
          const text = textById.get(e.id);
          const pose = poseById.get(e.id);
          if (op === undefined && text === undefined && pose === undefined) return e;
          return {
            ...e,
            ...(op === undefined ? {} : { opacity: op }),
            ...(text === undefined ? {} : { text }),
            ...(pose === undefined ? {} : { x: pose.x, y: pose.y }),
          };
        }) as never,
        appState: {
          viewModeEnabled: snap.viewModeEnabled,
          scrollX: snap.scrollX,
          scrollY: snap.scrollY,
          zoom: { value: snap.zoom },
          // 飞行中途退出时这个闸是开着的，必须关回去，否则后续缩放不重建缓存
          shouldCacheIgnoreZoom: false,
          // 还原画框渲染开关（放映时关掉的）
          frameRendering: { ...snap.frameRendering },
          // 无条件还原网格：放映改的只是本次视图，不许写回用户偏好
          gridModeEnabled: snap.grid,
        } as never,
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    }
    cancelPresentFlush();
    presentSnapRef.current = null;
    presentPendingRef.current = null;
    presentCamUntilRef.current = 0;
    presentNavRef.current = null;
    presentDeadlineRef.current = 0;
    presentingRef.current = false;
    presentPausedRef.current = false;
    setPresentPaused(false);
    // 即时项的运行时状态归位（下次开演会按新设置重新装）
    setPresentScrim(true);
    setPresentFullscreen(false);
    setPresenting(null);
  }, [api, applyFullscreen, finishMotion]);

  /**
   * 连按时以「排队中的那一页」为基准推进，否则两次快按会被算成同一个目标。
   *
   * 第七十六轮：走图（Advanced Canvas 语义）——先走完本页分条，再沿边换页。
   * `direction` 给定时只走该方位的出边（方向键导航）。
   */
  const presentNext = useCallback(
    (direction?: GraphSide): void => {
      const snap = presentSnapRef.current;
      const cur = presentPendingRef.current?.nav ?? presentNavRef.current;
      if (!snap || !cur || !presenting) return;
      if (typingRef.current) {
        // 打字中按下一步：先把这一条打完，第二下才翻页（不会把半截字切走）
        finishTyping();
        return;
      }
      const next = navNext(snap.plans, snap.graph, cur, direction);
      if (!next) {
        exitPresentation();
        return;
      }
      presentGo(next, "advance");
    },
    [exitPresentation, finishTyping, presentGo, presenting],
  );
  const presentPrev = useCallback((): void => {
    const snap = presentSnapRef.current;
    const cur = presentPendingRef.current?.nav ?? presentNavRef.current;
    if (!snap || !cur || !presenting) return;
    finishTyping();
    const prev = navPrev(snap.plans, snap.graph, cur);
    if (prev) presentGo(prev, "jump");
  }, [finishTyping, presentGo, presenting]);
  const presentHome = useCallback((): void => {
    const snap = presentSnapRef.current;
    if (!snap) return;
    finishTyping();
    const startPage = snap.graph
      ? Math.max(0, snap.plans.findIndex((p) => p.frameId === snap.graph?.start))
      : 0;
    presentGo(navHome(snap.plans, snap.graph, presentNavRef.current ?? navStart(snap.plans, null), startPage), "jump");
  }, [finishTyping, presentGo]);
  const presentEnd = useCallback((): void => {
    const snap = presentSnapRef.current;
    if (!snap) return;
    finishTyping();
    presentGo(navEnd(snap.plans, snap.graph, presentNavRef.current ?? navStart(snap.plans, null)), "jump");
  }, [finishTyping, presentGo]);
  /**
   * 2026-11-08：放映中暂停/继续自动前进。只动运行时，不改落盘偏好——
   * 用户下次开演仍按自己设的秒数走；暂停期间手动翻页照常可用。
   */
  const togglePresentPause = useCallback((): void => {
    // 没开自动前进就没有可暂停的东西，别切出一个没有任何按钮反映的状态
    if (!(presentSnapRef.current?.autoAdvance)) return;
    const next = !presentPausedRef.current;
    presentPausedRef.current = next;
    setPresentPaused(next);
    if (next) presentDeadlineRef.current = 0;
    else bumpAutoDeadline();
  }, [bumpAutoDeadline]);

  presentNextRef.current = presentNext;

  presentKeysRef.current = presenting
    ? {
        next: () => presentNext(),
        prev: presentPrev,
        home: presentHome,
        end: presentEnd,
        exit: exitPresentation,
        // 方向键：有图且开了方向导航 → 按方位走边；否则退化成普通前进/后退
        nextDir: (side: GraphSide) => {
          const snap = presentSnapRef.current;
          if (snap?.graph && snap.directional) presentNext(side);
          else if (side === "left" || side === "top") presentPrev();
          else presentNext();
        },
        fullscreen: toggleFullscreen,
        pause: togglePresentPause,
      }
    : null;

  const startPresentation = useCallback((): void => enterPresentation(), [enterPresentation]);
  /**
   * 页卡播放键：从这个画框所在页起播（传 id 而不是下标，页序/入片变了也不会错页）。
   * 第九十轮：带 step（1 起）时从这一页的第几步起播，「从这一步播放」用它。
   */
  const startPresentationAt = useCallback(
    (id: string, step?: number): void => enterPresentation(id, step === undefined ? undefined : step - 1),
    [enterPresentation],
  );

  /** 幕布/HUD 当前页的计划；退出那一帧 presenting 先置空，不会读到已清的快照 */
  const presentPlan = presenting ? presentSnapRef.current?.plans[presenting.page] : undefined;

  /*
   * 落点分流（第五十三轮）：同一份钉子清单里，竖条只渲染 mount=rail 的，
   * 右上角那枚按钮只认 mount=top-right 且已钉住的。
   */
  const railActionsList = useMemo(() => railActions.filter((a) => railActionMount(a) === "rail"), [railActions]);
  const presentationPinned = useMemo(() => railActions.some((a) => a.id === PRESENTATION), [railActions]);
  const renderTopRightUI = useCallback(
    () =>
      presentationPinned && !presentOpen && !presenting ? (
        <button
          type="button"
          className="exs-present-fab"
          title={t("演示模式")}
          aria-label={t("演示模式")}
          onClick={openPresentDrawer}
        >
          <LineIcon d={ICON_PLAY} size={15} strokeWidth={2} />
        </button>
      ) : null,
    [openPresentDrawer, presentationPinned, presentOpen, presenting],
  );

  /** 竖条/库面板之外的入口：第四十轮起 ☰ 不再挂这一项，动作只从竖条走这条本地通道 */
  const runRailAction = useCallback(
    (id: RailActionId): void => {
      if (id === INSERT_BOARD_CARD) void insertBoardCardFlow();
      else if (id === OUTLINE_COLOR) requestOutline();
      else if (id === IMAGE_TO_MATERIAL) openImageToMaterial();
    },
    [insertBoardCardFlow, openImageToMaterial, requestOutline],
  );

  /** 第四十四轮：AI 通道面板——快照从宿主设置现拉；开关即写回（agent 一栏的重载提示在宿主侧） */
  const openAiPanel = useCallback((): void => {
    setAiChannels(getAiChannels());
    setAiOpen(true);
    // 第八十三轮：CLI 是否在位（集市包不带 scripts/）→ 提示词走命令行还是纯内置工具
    void probeCliSkill()
      .then((has) => setCliSkill(has))
      .catch(() => setCliSkill(false));
  }, [getAiChannels, probeCliSkill]);
  const toggleAiChannel = useCallback(
    (id: ChannelId, on: boolean): void => {
      onAiChannel(id, on);
      setAiChannels(getAiChannels());
    },
    [onAiChannel, getAiChannels],
  );

  /* 阶段 B：剪贴板粘贴图片（Excalidraw 只处理文本粘贴，图片走这里）。
     仅焦点在画板内时接管；其余文本仍放行给 vendor 的文本粘贴。
     第四十轮：文本分支加一条——粘的正好是白板库里的路径就换成卡片
     （从思源正文/文件管理器复制路径，落进画布就该是块能点开的板）。 */
  useEffect(() => {
    const onPaste = (e: ClipboardEvent): void => {
      if (!api) return;
      const root = rootRef.current;
      if (!root || !(e.target instanceof Node) || !root.contains(e.target)) return;
      const files = Array.from(e.clipboardData?.files ?? []);
      if (files.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        const at = viewportCenter(api);
        void (async () => {
          const n = await insertImageFiles(api, files, at);
          if (n > 0) notify(t("已插入 {n} 张图片", { n }));
        })();
        return;
      }
      const ref = boardRefFromText(e.clipboardData?.getData("text/plain") ?? "", boardDir);
      if (!ref) return;
      e.preventDefault();
      e.stopPropagation();
      const c = viewportCenter(api);
      insertCard(ref, fileNameOf(ref).replace(/\.svg$/i, ""), { x: c.x - CARD_W / 2, y: c.y - CARD_H / 2 });
      notify(t("已把路径换成白板卡片"));
    };
    window.addEventListener("paste", onPaste, true);
    return () => window.removeEventListener("paste", onPaste, true);
  }, [api, boardDir, insertCard, notify]);

  /* 阶段 B：拖放图片进画布（组件无 onDrop，监听挂根节点；dragover 必须 preventDefault 否则不触发 drop）。
     第二十轮：文档卡删除后，从文档树拖来的文档不再被接管——没有文件时就当没发生。
     第四十轮：白板库拖来的行（自定义 MIME）优先，落在指针处生成一张卡片。 */
  const onCanvasDrop = (e: React.DragEvent<HTMLDivElement>): void => {
    if (!api) return;
    // 2026-10-25 交互框·二轮：拖入改为 Obsidian 式「名字 + 链接」的紧凑文字
    // （拖 = 引用；完整嵌入大框留给 ☰「嵌入思源块…」）。思源拖拽只带自定义 MIME
    // （无 text/plain、无 files），与下面的白板卡 / 图片文件两条路互不侵占。
    const types = e.dataTransfer?.types ?? [];
    if (hasSiYuanDrag(types)) {
      e.preventDefault();
      e.stopPropagation();
      setDropHint(false);
      const ids = siYuanDropIds({
        types,
        getData: (type) => e.dataTransfer?.getData(type) ?? "",
      });
      if (ids.length === 0) {
        notify(t("拖入的不是文档或块，已忽略"));
        return;
      }
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const at = clientToScene(api, rect, e.clientX, e.clientY);
      // 文字与图标用主题强调色（--exs-accent 两态）：上游不给链接文字着色，创建时自己上
      const accent = mode === "dark" ? "#a8a5ff" : "#6965db";
      void (async () => {
        // 元数据拿不到（SQL 挂/索引延迟/数据库行）不挡插入：回退块号 + 通用图标
        const metas = await fetchBlockMetas(ids).catch(
          () => ({}) as Record<string, { title: string; type: string; subtype: string }>,
        );
        // 字体跟随：白板当前默认字体/字号（选择器选什么就是什么；读不到回落 1 / 20）
        const appState = api.getAppState() as { currentItemFontFamily?: unknown; currentItemFontSize?: unknown };
        const fontFamily = String(appState.currentItemFontFamily ?? 1);
        const fontSize = Number(appState.currentItemFontSize) || BLOCK_LINK_FONT_SIZE;
        const iconLayout = blockLinkIconLayout(fontSize);
        const cols = Math.ceil(Math.sqrt(ids.length));
        const gapY = Math.round(fontSize * 1.25) + 28;
        const stamp = Date.now().toString(36);
        const iconEls: Record<string, unknown>[] = [];
        const skeletons = ids.map((blockId, i) => {
          const meta = metas[blockId];
          const x = at.x + (i % cols) * 460;
          const y = at.y + Math.floor(i / cols) * gapY;
          const gid = `siyuan-drop-${stamp}-${i}`;
          const fileId = `icon-${stamp}-${i}`;
          // 图标 file：思源官方图标 path 按强调色着色（SVG dataURL，外置通道往返）
          api.addFiles([
            {
              id: fileId,
              dataURL: svgIconDataUrl(blockIconKeyOf(meta?.type, meta?.subtype), accent),
              mimeType: "image/svg+xml",
              created: Date.now(),
            } as never,
          ]);
          iconEls.push(
            blockLinkIconElementOf({
              id: `icon-el-${stamp}-${i}`,
              fileId,
              x,
              y: y + iconLayout.dy,
              size: iconLayout.size,
              // 不挂 link：vendor 给每个带链接的选中元素画 ↗ 角标，双挂=双角标；
              // 点击跳转由同组文字元素承担（vendor 会把组内点击落到带链接成员）
              link: null,
              groupIds: [gid],
              index: `a${i}`,
              seed: 123456789 + i,
            }),
          );
          return blockLinkTextSkeleton({
            blockId,
            title: meta?.title,
            x: x + iconLayout.textOffsetX,
            y,
            accent,
            fontFamily,
            fontSize,
          });
        });
        // vendor 公开 API：skeleton → 正规元素（量宽高/补默认字段），别手工拼字段
        const els = convertToExcalidrawElements(skeletons as never[]) as { id: unknown }[];
        // 成组：icon 与 text 同 groupIds（vendor 的 skeleton 转换不透传 groupIds，
        // 插场前补写——updateScene 的 restore 原样保留）
        els.forEach((el, i) => {
          const rec = el as Record<string, unknown>;
          rec.groupIds = [`siyuan-drop-${stamp}-${i}`];
        });
        api.updateScene({
          elements: [...api.getSceneElements(), ...(els as never[]), ...(iconEls as never[])],
          appState: {
            selectedElementIds: Object.fromEntries(
              [...els.map((el) => String(el.id)), ...iconEls.map((el) => String(el.id))].map((id) => [id, true]),
            ),
          },
        });
        notify(t("已插入 {n} 个思源链接，单击打开对应文档", { n: ids.length }));
      })();
      return;
    }
    const board = decodeBoardDrag(e.dataTransfer?.getData(BOARD_DRAG_MIME) ?? "");
    if (board) {
      e.preventDefault();
      e.stopPropagation();
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      insertCard(board.ref, board.title, clientToScene(api, rect, e.clientX, e.clientY));
      return;
    }
    const files = Array.from(e.dataTransfer?.files ?? []);
    if (files.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const at = clientToScene(api, rect, e.clientX, e.clientY);
    void (async () => {
      const n = await insertImageFiles(api, files, at);
      if (n > 0) notify(t("已插入 {n} 张图片", { n }));
      else notify(t("没有可导入的图片"));
    })();
  };

  // 脏状态上报给页签侧（✕ 拦截确认要用），destructure 后进依赖数组避免漏报
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  // initialData 只在挂载时被 Excalidraw 读一次，构造一次就固定
  const initialData = useMemo<ExcalidrawInitialData>(() => {
    const stroke = accent ? { currentItemStrokeColor: accent } : null;
    // 网格走「全局记忆」：不论新建还是打开文件都覆盖（vendor 内嵌 scene 只留 4 个
    // appState 键，其中就有 gridModeEnabled，所以文件里本来带着上一次的值——但空白板
    // 根本存不下来，且用户要的是「开一次就一直开」，故这里让记忆值赢）。
    const grid = { gridModeEnabled };
    // 第九十三轮：字体只认设置页的下拉框（vendor 对嵌入式组件不读 localStorage，
    // 见 initializeScene 的 restore(initialData, null, null)），空白板与已存板都覆盖；
    // 板里存着的旧值（如果有）被这一项盖掉，所以每次开板都是同一个起手字体
    const font = { currentItemFontFamily: fontFamily };
    // 强调色是 appState 里的项，新建画板也得包在 appState 下（直接平铺会被忽略）
    if (!initial) return { appState: { ...stroke, ...grid, ...font } } as ExcalidrawInitialData;
    // T4：按当前主题挑背景——槽位有值用槽位，否则回落载荷里的 viewBackgroundColor
    const rawState = initial.appState as unknown as Record<string, unknown>;
    const slots = readThemeBgSlots(rawState);
    bgSlotsRef.current = slots;
    const bg = themeBgForMode(slots, mode, rawState.viewBackgroundColor as string | undefined);
    return {
      elements: initial.elements as unknown as never,
      appState: { ...initial.appState, ...(stroke ?? {}), ...grid, ...font, viewBackgroundColor: bg },
      files: initial.files,
      scrollToContent: true,
    } as unknown as ExcalidrawInitialData;
  }, [initial, accent, gridModeEnabled, fontFamily, mode]);

  /**
   * 第十五轮：场景指纹。算不出来（vendor 内部抛异常）返回 null，由 dirtyFromStamp 判成脏。
   * 依赖里只有稳定导入，故本回调永不重建，可以安全放进 handleChange 的依赖数组。
   */
  const stampOf = useCallback((scene: ExportScene): string | null => {
    try {
      return sceneStampOf({
        elementsHash: hashElementsVersion(scene.elements),
        files: filesStampOf(scene.files),
        canvas: canvasBitsOf(scene.appState),
      });
    } catch {
      return null;
    }
  }, []);

  /**
   * 第十五轮：基线在拿到 api 的那一刻建立，取的是 **vendor 现场场景**而不是 `initial` prop。
   * 原因是 restore 会补齐默认 appState、repairBindings 也可能动元素版本号，拿未经归一的
   * `initial` 当基线，第一帧比较就虚判成脏——那正是本轮要消掉的误报。
   */
  useEffect(() => {
    if (!api) return;
    baselineRef.current = stampOf({
      elements: api.getSceneElements(),
      appState: api.getAppState(),
      files: api.getFiles(),
    });
  }, [api, stampOf]);

  /**
   * 第九十三轮（二次修订）：一次性对表——开板后若 vendor 现场的默认字体不是设置页那个，
   * 补一次 updateScene。正常路径 initialData 已经生效，这里是「打开第一笔就是它」的兜底；
   * `fontSeededRef` 保证只跑一次，用户随后在板上换字体不会被抢回去。
   */
  useEffect(() => {
    if (!api || fontSeededRef.current) return;
    fontSeededRef.current = true;
    if (Number(api.getAppState().currentItemFontFamily) !== fontFamily) {
      api.updateScene({ appState: { currentItemFontFamily: fontFamily } as never });
    }
  }, [api, fontFamily]);

  /**
   * 第二十一轮：防抖自动保存——画板侧唯一的保存形态。
   * handleChange 每次回调都重置定时器（拖拽每帧刷 = 松手后约 1 秒才落盘）；
   * flush 在 busy / 空 scene / 正在画一笔时会跳过本轮，后续交互会把定时器再排上，
   * 不存在「跳过即丢」。卸载时清定时器，关闭前的兜底冲刷走 tab.tsx 的 flush。
   */
  const scheduleAutoSave = useCallback(() => {
    // 批 1A：放映期间的场景带的是临时 opacity 补丁，落盘就等于把「藏了一半」写进文件
    if (presentingRef.current) return;
    if (autoSaveTimer.current !== null) window.clearTimeout(autoSaveTimer.current);
    autoSaveTimer.current = window.setTimeout(() => {
      autoSaveTimer.current = null;
      void flushRef.current();
    }, AUTOSAVE_DELAY);
  }, []);

  // 卸载即清定时器（⌘W / 右键关闭时 React 树马上被拆，悬空的 timer 会打空气 api）
  useEffect(
    () => () => {
      if (autoSaveTimer.current !== null) window.clearTimeout(autoSaveTimer.current);
    },
    [],
  );

  // vendor 的 onChange 签名是 (elements, appState, files)；第三个参数起要留给 flush 的影子快照
  const handleChange = useCallback(
    (elements: unknown, appState: AppState, files: BinaryFiles) => {
      sceneRef.current = { elements: elements as ExportScene["elements"], appState, files };
      // 批 1A：放映期间场景里的 opacity 是临时补丁，既不许判脏也不许排自动保存
      if (!presentingRef.current && !dirtyRef.current) {
        // 第十五轮：只有指纹和落盘那份不等才算改过。平移、换工具、点色板、打开后没动
        // 都会回调 onChange，过去一律置脏，于是假脏点 + 自动保存白跑一整套导出。
        // 只在「干净」态算指纹：一脏就不再多算，拖拽时每帧成本是零。
        if (dirtyFromStamp(stampOf(sceneRef.current), baselineRef.current)) {
          // 同步给 ref：dock 状态行在同一个事件循环里就能读到「刚变脏」（不等下一轮渲染）
          dirtyRef.current = true;
          setDirty(true);
        }
      }
      // 拖拽每帧都会回调，所以只在网格真的翻转时才回写设置（写一次 = 一次 saveData）。
      // 放映中网格是我们为了「隐藏网格」临时关掉的，不能当成用户偏好写回。
      const grid = !!appState.gridModeEnabled;
      if (!presentingRef.current && grid !== gridRef.current) {
        gridRef.current = grid;
        onGridChange(grid);
      }
      // 第九十三轮（二次修订）：字体单向——设置页 → 画布。这里刻意不读
      // appState.currentItemFontFamily，也不回写设置：在板上换字体只影响这一块板
      // 当前这次会话（该键 export:false，白板载荷也不收，下次打开仍按设置页的值起手）。
      // 第二十六轮 T4：当前主题的背景槽位随手跟新（ref 写入，零渲染成本）
      bgSlotsRef.current[modeRef.current] = typeof appState.viewBackgroundColor === "string" ? appState.viewBackgroundColor : "";
      /*
       * 第三十八轮：荧光笔激活态跟着 vendor 现场走（签名去重，每帧只算一次字符串比较）。
       * 两条边都要——用户在 vendor 样式条上把四键凑成荧光笔 / 跑 ea.highlighter() → 点亮；
       * 切到矩形或改了任一四键 → 熄灭，且只有「离开 freedraw」才复位成默认墨笔
       * （留在手绘里只是换色，那是用户自己在挑笔，不该被抢走）。
       */
      const tool = String(appState.activeTool?.type ?? "selection");
      const sig = `${tool}|${appState.currentItemStrokeColor}|${appState.currentItemStrokeWidth}|${appState.currentItemOpacity}|${appState.currentItemRoughness}`;
      if (sig !== penSigRef.current) {
        penSigRef.current = sig;
        const still = isHighlighter(
          {
            tool,
            color: String(appState.currentItemStrokeColor ?? ""),
            width: Number(appState.currentItemStrokeWidth ?? 0),
            opacity: Number(appState.currentItemOpacity ?? 100),
            roughness: Number(appState.currentItemRoughness ?? 1),
          },
          hlRef.current,
        );
        const was = hlActiveRef.current;
        if (was !== still) {
          hlActiveRef.current = still;
          setHlActive(still);
        }
        if (was && !still && tool !== "freedraw") {
          // 复位四键，不动工具（用户已经选了别的工具）；四键不进脏指纹，不会因此白跑保存
          eaHandleRef.current?.applyPen({ ...INK_DEFAULT, roughness: INK_ROUGHNESS });
        }
      }
      // S2：任何交互都算「这块板是当前活动的」，dock 的动作路由到它
      onBoardActive();
      // 2026-10-19：vendor 右缘侧栏（素材库/搜索）开合 → 竖条让位状态（只在翻转时渲染）
      const sidebar = appState.openSidebar != null;
      if (sidebar !== sidebarOpenRef.current) {
        sidebarOpenRef.current = sidebar;
        setSidebarOpen(sidebar);
      }
      // 第五十三轮：片单跟着场景走（签名去重，抽屉没开时也只是几个字符串比较）
      syncDeck(elements as readonly FrameLike[]);
      // 第八十轮：内容一停手就重算缩略图签名（抽屉/放映中才真的排队，见 scheduleThumbs）
      if (thumbsOnRef.current) scheduleThumbs();
      /*
       * 2026-10-30「粘贴即转换」：元素 link 字段里若是思源原生形态
       * （siyuan://blocks/… / ((id '标题')) / [标题](…)），就地改写成规范形态
       * （siyuan:block/… / siyuan:doc/…）。
       *
       * 为什么改在场景层而不是 hook vendor 的输入框：那个 input 在 vendor 的
       * portal 容器里，没有稳定 DOM 锚点（class 随版本变）。场景层一次覆盖
       * 所有入口——属性栏粘贴、脚本 setLink、拖入带链接的文字。
       * 认不出的链接（http、白板链接）一律不动，不擅自改用户的东西。
       */
      const normList = linkNormalizations(elements as ReadonlyArray<{ id?: unknown; link?: unknown }>);
      if (normList.length > 0) {
        const fresh = normList.filter((n) => !linkNormRef.current.has(`${n.id}|${n.link}`));
        if (fresh.length > 0) {
          for (const n of fresh) linkNormRef.current.add(`${n.id}|${n.link}`);
          const handle = eaHandleRef.current;
          if (handle) {
            handle.patchElementsMany(
              fresh.map((n) => ({ id: n.id, patch: { link: n.link } })),
              CaptureUpdateAction.IMMEDIATELY,
            );
          }
        }
      }
      // 第四十六轮 B2 批：选中态驱动底栏中段三键 + zoom 百分比（都只在翻转时 setState）。
      const hasSel = Object.keys(appState.selectedElementIds ?? {}).length > 0;
      if (hasSel !== hasSelectionRef.current) {
        hasSelectionRef.current = hasSel;
        setHasSelection(hasSel);
      }
      const zoomPct = Math.round((appState.zoom?.value ?? 1) * 100);
      if (zoomPct !== zoomPercentRef.current) {
        zoomPercentRef.current = zoomPct;
        setZoomPercent(zoomPct);
      }
      // 第二十一轮：每次回调都重排防抖（每帧重置 = 拖拽中不落盘、松手约 1 秒落）。
      // 放在指纹判定之外：busy/守卫跳过的轮次也靠后续交互把定时器再排上。
      scheduleAutoSave();
    },
    [onBoardActive, onGridChange, scheduleAutoSave, scheduleThumbs, stampOf, syncDeck],
  );

  /** 场景快照：优先现读 api（和既有保存链路同源），拆树后的极端场景兜到 onChange 的影子 */
  const grabScene = useCallback((): ExportScene | null => {
    if (api) {
      return { elements: api.getSceneElements(), appState: api.getAppState(), files: api.getFiles() };
    }
    return sceneRef.current;
  }, [api]);

  /**
   * 第十五轮：落盘成功后的收口——基线换成「刚写进文件那份」场景的指纹，再按现场场景复算脏。
   *
   * 先设基线、后复算，而不是直接清脏：导出是异步的，期间用户可能又画了几笔，硬清脏会把
   * 那几笔吞掉（旧代码就有这个竞态）；复算后它们仍显示未保存，下一次自动保存照常带走。
   * 也是「打开不动不再误脏」的闭环：原样保存一次后，基线与现场一致，页签回到干净态。
   */
  const applySavedBaseline = useCallback(
    (savedScene: ExportScene) => {
      const baseline = stampOf(savedScene);
      baselineRef.current = baseline;
      const current = grabScene();
      const stillDirty = dirtyFromStamp(current ? stampOf(current) : null, baseline);
      dirtyRef.current = stillDirty;
      setDirty(stillDirty);
    },
    [grabScene, stampOf],
  );

  /**
   * 立即冲刷未保存改动——防抖自动保存、⌘S 强制落盘、关页签前兜底、ea.save()
   * 共用这一条通道。没改动直接过；没路径（理论上不会了：文件先行， defensive 一下）
   * 返回 false 让调用方决定要不要弹确认。
   * - 场景在第一个 await 前同步取出：dispose 里调用时 React 树随后就被拆，取晚了 api 就不可靠；
   * - busy 时返回「当前是否干净」而不是排队——关页签等不起第二次导出，宁可让上层弹确认。
   * 第十九轮加了两道「跳过本轮」的闸（参照 Obsidian autosave 避让清单）：
   * 空画板不落盘（清板也会变脏，冲下去就是把好文件写成空的）；正在画一笔
   * （newElement）/编辑文字（editingTextElement）时不落盘。两者都保持脏态
   * 原样等下一轮防抖/交互，不是丢改动。
   */
  const flush = useCallback(async (): Promise<boolean> => {
    // 批 1A：放映中场景带临时补丁，绝不能落盘；返回「进入前是否干净」，
    // 关页签时宿主才能按真实脏态决定要不要提示（不是一律放行）。
    if (presentingRef.current) return !dirtyRef.current;
    if (busyRef.current) return !dirtyRef.current;
    if (!dirtyRef.current) return true;
    const path = pathRef.current;
    const scene = grabScene();
    if (!path || !scene) return false;
    if (scene.elements.length === 0) return false;
    if (scene.appState.editingTextElement || scene.appState.newElement) return false;
    busyRef.current = true;
    try {
      // 第二十六轮 T4：落盘的 appState 先补当前主题的背景槽位（只动载荷，不动画布）
      const sceneOut: ExportScene = {
        elements: scene.elements,
        files: scene.files,
        appState: withThemeBgSlot(
          scene.appState as unknown as Record<string, unknown>,
          modeRef.current,
          bgSlotsRef.current,
        ) as unknown as Partial<AppState>,
      };
      // 第二十六轮 T1：图片外置——载荷里的 files 换成 assets/excali-media 引用
      const svgText = await sceneToSvgText(sceneOut, { saveMedia });
      const saved = await onSave(svgText, path, sceneOut);
      pathRef.current = saved;
      savedAtRef.current = Date.now();
      applySavedBaseline(scene);
      return true;
    } catch (e) {
      // 第十九轮：自动保存在后台静默跑，写盘失败只进 console 等于悄悄丢——升级成 toast
      console.error("[excali-studio] 自动保存失败", e);
      notify(t("自动保存失败：{msg}", { msg: errText(e) }), 7000);
      return false;
    } finally {
      busyRef.current = false;
    }
  }, [applySavedBaseline, grabScene, onSave, saveMedia]);
  // 声明顺序：handleChange / ⌘S 的监听要先于它定义，经 ref 读「最新版」（saveFlowRef 同款模式）
  flushRef.current = flush;

  /* 动作窄接口注册（挂载即注册、卸载即注销）。第二十一轮起画板没有「保存」动作
     （防抖自动保存 + ⌘S 立即落盘），这里只剩宿主/脚本还要用的能力：
     getEaHandle（脚本引擎）、flush（⌘S / 关页签兜底 / ea.save()）、
     insertBoardCard（dock 把一块白板送进这块画布——落点用视口中心）、
     openOutlinePalette（第四十五轮：脚本库行 → 本画布开仅外框色板）。 */
  useEffect(() => {
    const actions: BoardActions = {
      getEaHandle: () => eaHandle,
      flush,
      insertBoardCard: (ref, title) => {
        if (!api) return;
        const c = viewportCenter(api);
        insertCard(ref, title, { x: c.x - CARD_W / 2, y: c.y - CARD_H / 2 });
      },
      setPath: (next) => {
        pathRef.current = next;
      },
      openOutlinePalette: requestOutline,
      openImageToMaterial,
      openPresentation: () => openPresentDrawer(),
    };
    registerActions(actions);
    return () => registerActions(null);
  }, [api, eaHandle, insertCard, registerActions, flush, requestOutline, openImageToMaterial, openPresentDrawer]);

  // 2026-10-15 阶段 A → 第二十一轮：自动保存从「60s 定时 + 失焦 + 切走」收敛成
  // 「防抖（handleChange 里排）+ 失焦/切走立即冲刷」。定时器在防抖上线后退役——
  // 停手 1 秒必落盘，60s 那层只是重复。blur/vis 保留：切窗不丢最近一笔。
  useEffect(() => {
    const onBlur = (): void => void flush();
    const onVis = (): void => {
      if (document.visibilityState === "hidden") void flush();
    };
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [flush]);

  /** 重命名：读旧写新删旧（宿主 onRename）。注意不清脏——新文件里是上次保存的内容，画布上的新改动仍未落盘 */
  const renameFlow = useCallback(async () => {
    if (!api || busyRef.current) return;
    if (!pathRef.current) {
      notify(t("这个画板还没有文件，无法重命名"));
      return;
    }
    busyRef.current = true;
    try {
      const name = await promptFileName(fileNameOf(pathRef.current), t("重命名白板"));
      if (!name) return;
      const saved = await onRename(pathRef.current, name);
      pathRef.current = saved;
      notify(t("已重命名为 {name}", { name: fileNameOf(saved) }));
    } catch (e) {
      notify(t("重命名失败：{msg}", { msg: errText(e) }), 7000);
    } finally {
      busyRef.current = false;
    }
  }, [api, notify, onRename, promptFileName]);

  /** 导出对话框的场景快照 */
  const getExportScene = useCallback((): ExportScene | null => {
    if (!api) return null;
    return { elements: api.getSceneElements(), appState: api.getAppState(), files: api.getFiles() };
  }, [api]);

  /**
   * 第二十八轮：Mermaid 转图元——打开 vendor 的 TTDDialog。
   * `<TTDDialog __fallback />` 常驻 children（openDialog 不是 ttd 时它自己渲染 null），
   * __fallback = 只挂 Mermaid 页、不带 AI 的 text-to-diagram 页（那个要接生成服务）。
   * 打开走 updateScene → setState 直写 appState：官方 App.updateScene 对 appState 不做
   * restore 过滤，openDialog 能安全进。（类型上的 setOpenDialog 只在 AppClassProperties
   * ——内部接口，imperative api 对象没装配这个方法，0.18.1 运行时调不到。）
   * openDialog 不在脏指纹里，开关对话框不会误报脏。
   */
  const openMermaid = useCallback(() => {
    api?.updateScene({ appState: { openDialog: { name: "ttd", tab: "mermaid" } } });
  }, [api]);

  /**
   * 第四十六轮 B2 批：底栏五键——不碰 vendor 内部，合成键盘事件走 vendor 自己的
   * action 通道（keyTest 抄 fork 源码）：⌘D=复制、Delete=删除、⌘Z=撤销、
   * ⌘⇧Z=重做、⌘(=|−|0)=放大/缩小/重置缩放（zoom 三键的 keyTest 是 code 加
   * ⌘/Shift，⌘ 已满足）。撤销栈与缩放锚点（视口中心）原生完整。
   *
   * 派发目标必须是 `.excalidraw` 容器：vendor 默认 handleKeyboardGlobally=false，
   * 它的 onKeyDown 只挂在这个容器上（React 委托）。发到 document 上的事件不会
   * 冒泡进容器，任何 action 的 keyTest 都跑不到——撤销/重做点了没反应就是这个。
   *
   * mod 默认按 ⌘/Ctrl 组合发；但 Delete 的 keyTest 明确要求「不带 ⌘」
   * （`(Backspace|Delete) && !CTRL_OR_CMD`），所以删除要 mod:false 发裸键。
   */
  const fireVendorAction = useCallback(
    (key: string, code: string, opts?: { shift?: boolean; mod?: boolean }) => {
      const isApple = /Mac|iPhone|iPad/.test(navigator.userAgent);
      const mod = opts?.mod ?? true;
      const target = rootRef.current?.querySelector<HTMLElement>(".excalidraw") ?? document;
      target.dispatchEvent(
        new KeyboardEvent("keydown", {
          key,
          code,
          metaKey: isApple && mod,
          ctrlKey: !isApple && mod,
          shiftKey: opts?.shift ?? false,
          bubbles: true,
          cancelable: true,
        }),
      );
    },
    [],
  );

  const duplicateSelection = useCallback(() => fireVendorAction("d", "KeyD"), [fireVendorAction]);
  const deleteSelection = useCallback(() => fireVendorAction("Delete", "Delete", { mod: false }), [fireVendorAction]);
  const undoSelection = useCallback(() => fireVendorAction("z", "KeyZ"), [fireVendorAction]);
  const redoSelection = useCallback(() => fireVendorAction("z", "KeyZ", { shift: true }), [fireVendorAction]);
  const zoomIn = useCallback(() => fireVendorAction("=", "Equal"), [fireVendorAction]);
  const zoomOut = useCallback(() => fireVendorAction("-", "Minus"), [fireVendorAction]);
  const zoomReset = useCallback(() => fireVendorAction("0", "Digit0"), [fireVendorAction]);

  /**
   * 第三十八轮：荧光笔的三个动作（都在 ScriptRail 里触发）。
   * 激活 = 套四键 + 切 freedraw；关闭 = 复位 vendor 默认墨笔（工具留给用户，不抢）；
   * 换色 = 只写四键并把配置交给宿主落盘（同值短路在宿主侧做）。
   * 一律走 eaHandleRef 而不是 api：笔刷进 appState 的口径和脚本/智能体同一条路，
   * 而且这依赖不能带上 eaHandle——它在 mode 变化时会重建，会把回调身份连着 handleChange 一起换掉。
   * penOptions（perfect-freehand 压感参数）官方 appState 不暴露，仍不在这层做。
   */
  const activateHighlighter = useCallback(() => {
    const cfg = hlRef.current;
    hlActiveRef.current = true;
    setHlActive(true);
    eaHandleRef.current?.applyPen({ ...cfg, roughness: HL_ROUGHNESS }, "freedraw");
  }, []);

  const deactivateHighlighter = useCallback(() => {
    hlActiveRef.current = false;
    setHlActive(false);
    eaHandleRef.current?.applyPen({ ...INK_DEFAULT, roughness: INK_ROUGHNESS });
  }, []);

  const changeHighlighter = useCallback(
    (patch: Partial<HighlighterConfig>) => {
      const next = normalizeHighlighter({ ...hlRef.current, ...patch });
      hlRef.current = next;
      setHl(next);
      // 拿着荧光笔才写 appState；关着只存配置，等下次激活再生效（不抢用户当前那支笔）
      if (hlActiveRef.current) eaHandleRef.current?.applyPen({ ...next, roughness: HL_ROUGHNESS });
      onHighlighterChange(next);
    },
    [onHighlighterChange],
  );

  /* 别的画布换了荧光笔配置 → 这块跟着换；正拿着荧光笔就顺手把四键刷上（不抢工具）。
     宿主落盘后广播，治「A 板改了色、B 板色板还显示旧的」。 */
  useEffect(() => {
    const onHlChanged = (e: Event) => {
      const next = normalizeHighlighter((e as CustomEvent).detail);
      hlRef.current = next;
      setHl(next);
      if (hlActiveRef.current) eaHandleRef.current?.applyPen({ ...next, roughness: HL_ROUGHNESS });
    };
    window.addEventListener(HIGHLIGHTER_EVENT, onHlChanged);
    return () => window.removeEventListener(HIGHLIGHTER_EVENT, onHlChanged);
  }, []);

  /**
   * 2026-10-25 大修：思源块嵌入元素的自渲染。
   * vendor 对 embeddable iframe 的 sandbox 不含 allow-same-origin（只对九个合作域名开），
   * opaque origin 里渲染页拿不到内核会话 cookie，getBlockDOM 必然 Auth failed——
   * 所以本插件 embed 前缀的链接绕开默认 iframe 自己渲染（详见 embeddable.ts 头注释）。
   * 返回 null 交回 vendor 默认渲染（普通 http(s) 网页照旧）。
   */
  const renderPluginEmbeddable = useCallback((element: { link?: unknown }) => {
    if (!isPluginEmbedLink(element.link)) return null;
    return (
      <iframe
        className="excalidraw__embeddable exs-embeddable-frame"
        src={element.link as string}
        title={t("思源块")}
        sandbox="allow-scripts allow-same-origin allow-popups allow-forms allow-downloads"
        allowFullScreen
        style={{ width: "100%", height: "100%", border: "none" }}
      />
    );
  }, []);

  /**
   * 2026-10-30：画布元素右键菜单的动作处理。
   *
   * 菜单项在 CanvasContextMenu 里注入到 vendor 菜单顶部；点中后按 id 分派：
   *   new-link         打开「新建思源链接」对话框
   *   copy-block-link  复制成思源块超链接（siyuan://blocks/…）
   *   copy-md-link     复制成 Markdown 形态（[标题](siyuan://blocks/…)）
   *   fold / unfold-group / arrange  折叠三件套（走共享的 fold-actions）
   */
  const onCanvasMenuAction = useCallback(
    (id: CanvasMenuItem["id"], targetId: string): void => {
      const handle = eaHandleRef.current;
      if (!handle) return;
      const el = handle.getElements().find((e) => e.id === targetId);
      if (!el) return;
      if (id === "new-link") {
        setLinkDialogFor(targetId);
        return;
      }
      if (id === "copy-block-link" || id === "copy-md-link") {
        const link = typeof el.link === "string" ? el.link : "";
        const target = parseSiyuanLink(link);
        if (!target) {
          notify(t("这个元素没有思源链接可复制"));
          return;
        }
        // 思源原生形态：块 → siyuan://blocks/<id>；文档 → siyuan://doc/<id>
        const native = target.kind === "block" ? `siyuan://blocks/${target.id}` : `siyuan://doc/${target.id}`;
        const text =
          id === "copy-md-link"
            ? `[${target.id}](${native})`
            : native;
        void navigator.clipboard
          ?.writeText(text)
          .then(() => notify(t("已复制块超链接")))
          .catch(() => notify(t("复制失败：浏览器拒绝了剪贴板访问"), 5000));
        return;
      }
      if (!isFoldHead(el)) return;
      if (id === "fold") {
        const n = refoldFold(handle, targetId);
        notify(n > 0 ? t("已收起 {n} 个成员", { n }) : t("这个折叠里没有可收起的成员"));
        return;
      }
      if (id === "unfold-group") {
        const n = unfoldFold(handle, targetId);
        notify(n > 0 ? t("已展开 {n} 个成员", { n }) : t("展开失败：成员可能已被删除"));
        return;
      }
      if (id === "arrange") {
        const n = arrangeFold(handle, targetId);
        notify(n > 0 ? t("已按列表排版：{n} 个成员", { n }) : t("这个折叠里还没有成员"));
      }
    },
    [notify],
  );

  /**
   * 第三十一轮：嵌入思源块——粘贴块链接/块 ID，在视口中心建 Embeddable 元素。
   * 输入框复用宿主的 promptFileName（单行文本对话框，取消返回 null）。
   * link 带创建当时的明暗主题（iframe 配色用）；插入后选中该元素，便于随手挪位。
   */
  const embedSiYuanBlock = useCallback(async () => {
    if (!api) return;
    const input = await promptFileName("", t("粘贴思源块链接或块 ID（siyuan://blocks/…）"));
    if (!input) return;
    const blockId = parseSiYuanBlockRef(input);
    if (!blockId) {
      notify(t("无法识别思源块 ID"));
      return;
    }
    const at = viewportCenter(api);
    const seed = Math.floor(Math.random() * 2 ** 31);
    const el = makeEmbeddableElement({
      id: `emb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      link: embedPageLink(blockId, mode),
      x: at.x - EMBED_DEFAULT_WIDTH / 2,
      y: at.y - EMBED_DEFAULT_HEIGHT / 2,
      width: EMBED_DEFAULT_WIDTH,
      height: EMBED_DEFAULT_HEIGHT,
      index: "a0",
      seed,
    });
    api.updateScene({
      elements: [...api.getSceneElements(), el as never],
      appState: { selectedElementIds: { [String(el.id)]: true } },
    });
    notify(t("已嵌入思源块"));
  }, [api, mode, notify, promptFileName]);

  /**
   * 第四十轮：⌘/Ctrl + 左键点白板卡片 = 打开那块白板（Obsidian 同款手感；
   * 不按键时点卡片就是普通的选中/拖动）。判据先限定「目标真是画布 canvas」，
   * 工具条、面板、脚本侧边栏都是 DOM，不会误触；命中才 stopPropagation，
   * 交回宿主的 siyuan: 链接分发（↗ 徽标点击走的是 vendor 的 onLinkOpen，同一条路）。
   */
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!api) return;
      if (event.button !== 0 || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return;
      const canvas = event.target;
      if (!(canvas instanceof HTMLCanvasElement)) return;
      const root = rootRef.current;
      if (!root || !root.contains(canvas)) return;
      const at = clientToScene(api, canvas.getBoundingClientRect(), event.clientX, event.clientY);
      const ref = boardCardAt(api.getSceneElements(), at);
      if (ref) {
        event.preventDefault();
        event.stopPropagation();
        onOpenDocLink(boardLinkOf(ref));
        return;
      }
      // 2026-10-25 交互框：⌘/Ctrl+点思源嵌入框 = 分屏打开对应文档（与白板卡片同一手势）
      const embedHit = pluginEmbeddableAt(api.getSceneElements(), at);
      if (embedHit) {
        const blockId = blockIdOfEmbedLink(embedHit.link);
        if (!blockId) return;
        event.preventDefault();
        event.stopPropagation();
        onOpenDocLink(`siyuan:block/${blockId}`);
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, [api, onOpenDocLink]);

  /* 2026-10-25 交互框：嵌入渲染页右上「在思源中打开」→ postMessage 回本层。
     渲染页与画板同源；origin 校验后转宿主 openDocLink（siyuan:block/ 形态 → 右侧分屏）。 */
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== location.origin) return;
      const data = e.data as { type?: unknown; blockId?: unknown };
      if (data?.type !== "exs-open-block" || typeof data.blockId !== "string") return;
      onOpenDocLink(`siyuan:block/${data.blockId}`);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onOpenDocLink]);

  // ⌘/Ctrl+S = 立即落盘（跳过防抖的强制保存）；⌘/Ctrl+Shift+E 导出。
  // window 捕获阶段先于一切（含 React 委托）拿到事件；只在焦点位于画板内时接管，
  // 与 Excalidraw 自己的键盘语义一致。导出这条必须抢在前面：Excalidraw 自己的
  // actionSaveAsImage 也绑在 ⌘⇧E 上，让它收到就弹它自己的导出框。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      const el = rootRef.current;
      if (!el || !(event.target instanceof Node) || !el.contains(event.target)) return;
      const key = event.key.toLowerCase();
      const hit =
        (key === "s" && !event.shiftKey && !event.altKey) || (key === "e" && event.shiftKey && !event.altKey);
      if (!hit) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      // 批 1A：放映中这两个组合键一律吞掉——保存由 flush 闸自己挡，导出也不该弹框
      if (presentingRef.current) return;
      if (key === "s") void flushRef.current();
      else setExportOpen(true);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  // 2026-12-18：macOS 思源（Electron）的编辑菜单没有绑 Cmd+Shift+V，Excalidraw 的
  // 「粘贴为单个元素」收不到系统 paste 事件（原因见 paste-single.ts）。捕获阶段兜底：
  // 吞掉原事件后异步读剪贴板文本（Electron 44+ 渲染进程没有 clipboard 模块，必须走
  // navigator.clipboard.readText()），再合成 keydown(⌘⇧V)+paste 交还 Excalidraw 原生
  // 粘贴逻辑；无文本 / 非 macOS 直接放行。合成事件 isTrusted=false，不会再次进入本监听。
  // 放映中放行（与上面两条快捷键一致不接管）。
  useEffect(() => {
    const lastPointer: PastePoint & { has: boolean } = { x: 0, y: 0, has: false };
    const onPointerMove = (event: PointerEvent) => {
      lastPointer.x = event.clientX;
      lastPointer.y = event.clientY;
      lastPointer.has = true;
    };
    window.addEventListener("pointermove", onPointerMove, true);

    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.isTrusted || event.repeat) return;
      if (!isMacHost()) return;
      const el = rootRef.current;
      if (!el || !el.isConnected) return;
      const target = event.target;
      const targetInRoot = target instanceof Node && el.contains(target);
      const editableTarget = isTextEntryTarget(target);
      // 2026-12-18 实机复测：Excalidraw autoFocus=false，焦点常在 body，target 不在画板根内，
      // 只认根内会完全漏掉兜底（见 paste-single.ts ownsPasteSingleShortcut）。
      const targetInOtherBoard =
        !targetInRoot && target instanceof Element && !!target.closest(".exs-root");
      const rootVisible =
        typeof el.getClientRects === "function" ? el.getClientRects().length > 0 : el.offsetWidth > 0;
      const ownsBoard = ownsPasteSingleShortcut({
        targetInRoot,
        targetInOtherBoard,
        editableTarget,
        rootVisible,
      });
      if (
        !ownsBoard ||
        !isPasteSingleShortcut({
          key: event.key,
          metaKey: event.metaKey,
          ctrlKey: event.ctrlKey,
          shiftKey: event.shiftKey,
          altKey: event.altKey,
          inRoot: ownsBoard,
          editableTarget,
          presenting: presentingRef.current,
        })
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const pointer = lastPointer.has ? { x: lastPointer.x, y: lastPointer.y } : null;
      const rootAtPress = el;
      void readClipboardTextForPaste().then((text) => {
        if (text === null) return;
        const root = rootRef.current;
        if (!root || root !== rootAtPress || !root.isConnected) return;
        dispatchSingleTextPaste(root, text, pointer);
      });
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("pointermove", onPointerMove, true);
    };
  }, []);

  /*
   * 面板收起 = Obsidian 卸载样式面板。vendor 面板我们只能 CSS 藏、组件仍挂载，
   * 而颜色/字体弹层的 Radix portal 挂在 .excalidraw 下（面板外），所以：
   *   ① 收起时把 vendor 的 openPopup 一并清掉（等价于卸载连带收起浮层）；
   *   ② 收起期间吞掉纯 S/G，否则 vendor 仍会置 openPopup、弹层照浮（复刻 Obsidian
   *      关 tray 后按 S 无反应）。Shift+S/G 是吸管，放行。
   */
  useEffect(() => {
    propsPanelVisibleRef.current = propsPanelVisible;
    if (propsPanelVisible || !api) return;
    if (api.getAppState().openPopup != null) {
      api.updateScene({ appState: { openPopup: null } });
    }
  }, [propsPanelVisible, api]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const el = rootRef.current;
      const swallow = swallowsStylesPopupKey({
        key: event.key,
        panelVisible: propsPanelVisibleRef.current,
        inRoot: !!el && event.target instanceof Node && el.contains(event.target),
        editableTarget: isTextEntryTarget(event.target),
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        isComposing: event.isComposing,
      });
      if (!swallow) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  /**
   * 批 1A：放映键位。只在放映中接管（presentKeysRef 非空），其余时候一行都不碰；
   * 统一在 capture 阶段吃掉，vendor 的 frame 选择/快捷键收不到。
   * 键位：→ ↓ 空格 PageDown Enter = 下一步；← ↑ PageUp Backspace = 上一步；
   * Home/End = 首页/末页；Esc = 退出。带 ⌘/Ctrl/Alt 的组合一律放行。
   */
  /**
   * 批 1A：放映键位。只在放映中接管（presentKeysRef 非空），其余时候一行都不碰；
   * 统一在 capture 阶段吃掉，vendor 的 frame 选择/快捷键收不到。
   * 键位：→ ↓ 空格 PageDown Enter = 下一步；← ↑ PageUp Backspace = 上一步；
   * Home/End = 首页/末页；Esc = 退出；F = 切全屏。带 ⌘/Ctrl/Alt 的组合一律放行。
   *
   * 第七十六轮：方向键在**有图**时按方位走边（Advanced Canvas 的方向导航：
   * 按右键走右边的出边、按 ↓ 走下边的出边），没图时就是普通的前进/后退。
   */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const keys = presentKeysRef.current;
      if (!keys) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      // 2026-11-12：本监听挂在 window 捕获阶段，此前只判「在不在放映」。
      // 放映没退出、只是切去别的页签（例如回阅读器写批注）时处理器仍然活着，
      // 于是在批注里打个 f 就会把整个思源窗口切进/切出 macOS 原生全屏。
      // 两道闸：① 输入类目标一律放行（批注、文本框、画布文字编辑都不抢）；
      //        ② 宿主根节点被页签藏起（宽为 0）时不再接管。
      if (isTextEntryTarget(event.target)) return;
      const host = rootRef.current;
      if (!host || host.offsetWidth === 0) return;
      let act: (() => void) | null = null;
      switch (event.key) {
        case "Escape":
          act = keys.exit;
          break;
        case "ArrowRight":
          act = () => keys.nextDir("right");
          break;
        case "ArrowDown":
          act = () => keys.nextDir("bottom");
          break;
        case "PageDown":
        case " ":
        case "Spacebar":
        case "Enter":
          act = keys.next;
          break;
        case "ArrowLeft":
          act = () => keys.nextDir("left");
          break;
        case "ArrowUp":
          act = () => keys.nextDir("top");
          break;
        case "PageUp":
        case "Backspace":
          act = keys.prev;
          break;
        case "Home":
          act = keys.home;
          break;
        case "End":
          act = keys.end;
          break;
        case "f":
        case "F":
          act = keys.fullscreen;
          break;
        case "p":
        case "P":
          act = keys.pause;
          break;
        default:
          return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      // 按住方向键不连翻；但仍然吃干净，免得重复事件漏给 vendor 去平移画布
      if (event.repeat) return;
      act();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  return (
    <div
      className={[
        "exs-root",
        hasSelection ? "exs-selection" : "",
        propsPanelVisible ? "exs-props-open" : "",
        presenting ? "exs-presenting" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      data-theme-mode={mode}
      ref={rootRef}
      onDragOver={(e) => {
        e.preventDefault();
        setDropHint(hasSiYuanDrag(e.dataTransfer?.types ?? []));
      }}
      onDragEnter={(e) => e.preventDefault()}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropHint(false);
      }}
      onDrop={onCanvasDrop}
    >
      {dropHint ? <div className="exs-drop-hint">{t("松开以插入思源链接")}</div> : null}
      <div className="exs-canvas" ref={canvasRef}>
        <Excalidraw
          theme={mode}
          langCode={excalidrawLangCode()}
          excalidrawAPI={setApi}
          initialData={initialData}
          onChange={handleChange}
          onLinkOpen={(element, event) => {
            // 第二十六轮 T6：`siyuan:doc/<id>` 拦下来走宿主开文档；其余链接 vendor 自理
            const link = (element as unknown as { link?: unknown }).link;
            if (typeof link !== "string" || link === "") return;
            // 2026-10-30：认全思源原生形态——`siyuan://blocks/…`（复数）、块引用
            // `((id '标题'))`、Markdown 包着的思源链接都要拦下来自己处理，
            // 否则 vendor 会拿它当外部 URL 打开（弹浏览器）。
            if (link.startsWith("siyuan:") || parseSiyuanLink(link)) {
              event.preventDefault();
              onOpenDocLink(link);
            }
          }}
          libraryReturnUrl={libraryImportUrl}
          validateEmbeddable={isEmbeddableAllowed}
          renderEmbeddable={renderPluginEmbeddable}
          renderTopRightUI={renderTopRightUI}
          onLibraryChange={(items) => {
            void saveLibraryItems(items as unknown[])
              .catch((e) => console.warn("[excali-studio] 图库保存失败", e))
              .finally(() => {
                // 记住刚存下去的那一届签名——聚焦热刷新比对的是磁盘，
                // 不记住就会把自己刚存的当成「外部新增」再合并一遍还弹一次 toast
                libSigRef.current = libSignature(items as unknown[]);
                libCountRef.current = (items as unknown[]).length;
              });
          }}
        >
          <StudioMenu
            onExport={() => setExportOpen(true)}
            onRename={() => void renameFlow()}
            onZoomToFit={() => void api?.scrollToContent()}
            onMermaid={openMermaid}
            onEmbedBlock={() => void embedSiYuanBlock()}
            onRunScript={onRunScript}
            onAiChannels={openAiPanel}
            onHelp={onHelp}
            onCopyRef={onCopyBoardRef}
            uiLanguage={currentUiLanguage()}
            onToggleUiLanguage={toggleUiLanguage}
          />
          {showWelcome ? <StudioWelcome onOpenExisting={onOpenExisting} onNewBoard={onNewBoard} /> : null}
          {/* 第二十八轮：Mermaid 转图元对话框（vendor 自带，openDialog=ttd 时自显） */}
          <TTDDialog __fallback />
        </Excalidraw>
        {/* 描线覆盖层：终态 rough 操作流的副本，收笔撤层时画布像素不变 */}
        <InkOverlay ref={inkRef} api={api} />
        {/* 2026-10-22：文本折叠圆点控制钮层（脚本「选区折叠为列表」的交互面） */}
        <TextFoldOverlay api={api} getHandle={() => eaHandleRef.current} notify={notify} />
        {/* 2026-10-30：画布元素右键菜单（「思源动作」注入到 vendor 菜单顶部） */}
        <CanvasContextMenu
          containerRef={canvasRef}
          getElements={() => (api ? api.getSceneElements() : []) as never}
          getSelectedIds={() => {
            const st = api?.getAppState();
            return new Set(Object.keys((st?.selectedElementIds ?? {}) as Record<string, boolean>));
          }}
          onAction={onCanvasMenuAction}
        />
        {/* 批 1B：幕布 + HUD 住在画布里，含块跟画布走（不用 fixed） */}
        {presenting && presentPlan ? (
          <PresentationStage
            api={api}
            plan={presentPlan}
            titles={presentSnapRef.current?.titles ?? []}
            frameIds={presentSnapRef.current?.plans.map((p) => p.frameId) ?? []}
            thumbs={presentThumbs}
            page={presenting.page}
            mask={presentScrim}
            maskColor={presentMaskColor}
            settings={presentSettings}
            onSetting={changePresentSetting}
            autoAdvance={presentSnapRef.current?.autoAdvance ?? 0}
            paused={presentPaused}
            onPrev={presentPrev}
            onNext={() => presentNext()}
            onTogglePause={togglePresentPause}
            fullscreen={presentFullscreen}
            onToggleFullscreen={toggleFullscreen}
            onJump={presentJump}
            onExit={exitPresentation}
          />
        ) : null}
      </div>
      {/*
        第四十六轮 B2 批：底栏（对标 fork TrayMenu 的 flex 流）。中段 [🎨⧉🗑] 与
        ↶↷ 同住一条 pill（exs-bottom-bar 本体），按钮出现时 pill 自然长宽、zoom
        pill 被推走——无绝对定位魔法 margin；🎨 是面板真开关（fork toggleTrayEditMenu
        同构），⧉/🗑/↶/↷/缩放全走合成键盘事件的 vendor action 通道。
      */}
      <div className="exs-bottom-dock">
        <div className="exs-bottom-bar">
          <div className="exs-sel-group">
            <button
              type="button"
              className={propsOpen ? "exs-bar-btn exs-bar-btn--on" : "exs-bar-btn"}
              title={t("样式面板")}
              aria-pressed={propsOpen}
              onClick={() => setPropsOpen(!propsOpen)}
            >
              <LineIcon strokeWidth={2} d={ICON_PALETTE} size={16} />
            </button>
            <button type="button" className="exs-bar-btn" title={t("复制")} onClick={duplicateSelection}>
              <LineIcon strokeWidth={2} d={ICON_DUPLICATE} size={16} />
            </button>
            <button type="button" className="exs-bar-btn" title={t("删除")} onClick={deleteSelection}>
              <LineIcon strokeWidth={2} d={ICON_DELETE} size={16} />
            </button>
          </div>
          <button type="button" className="exs-bar-btn" title={t("撤销")} onClick={undoSelection}>
            <LineIcon strokeWidth={2} d={ICON_UNDO} size={16} />
          </button>
          <button type="button" className="exs-bar-btn" title={t("重做")} onClick={redoSelection}>
            <LineIcon strokeWidth={2} d={ICON_REDO} size={16} />
          </button>
        </div>
        <div className="exs-zoom-pill">
          <button type="button" className="exs-bar-btn" title={t("缩小")} onClick={zoomOut}>
            <LineIcon strokeWidth={2} d={ICON_MINUS} size={16} />
          </button>
          <button type="button" className="exs-zoom-reset" title={t("重置缩放")} onClick={zoomReset}>
            {zoomPercent}%
          </button>
          <button type="button" className="exs-bar-btn" title={t("放大")} onClick={zoomIn}>
            <LineIcon strokeWidth={2} d={ICON_PLUS} size={16} />
          </button>
        </div>
      </div>
      {/*
        第三十四轮：右缘脚本侧边栏（对标 Obsidian 固定按钮到侧边栏；样式见 .exs-script-rail）。
        第三十八轮：荧光笔也住这儿——竖条顶部一枚按钮，色板是它的不占位浮层。
        右上角的 PenRail 条同时退役：四支墨水笔 vendor 铅笔工具已覆盖，常驻六枚反而挤。
      */}
      <ScriptRail
        pinned={pinnedScripts}
        actions={railActionsList}
        railCollapsed={railCollapsed}
        pickerOpen={pickerOpen}
        sidebarOpen={sidebarOpen}
        railTop={railTop}
        highlighter={hl}
        hlActive={hlActive}
        onOpenPicker={onRunScript}
        onRunScript={onRunScriptFile}
        onUnpin={(name) => onPinScript(name, false)}
        onRunAction={runRailAction}
        onUnpinAction={(id) => onPinAction(id, false)}
        onToggleRailCollapsed={() => onScriptRailCollapsedChange(!railCollapsed)}
        onRailTopChange={onScriptRailTopChange}
        onActivateHighlighter={activateHighlighter}
        onDeactivateHighlighter={deactivateHighlighter}
        onHighlighterChange={changeHighlighter}
        outlineRequest={outlineRequest}
        onOutlineColor={applyOutlineColor}
      />
      {presentOpen && !presenting ? (
        <PresentationDrawer
          deck={deck}
          graph={presentGraph}
          thumbs={presentThumbs}
          stageThumbs={presentStageThumbs}
          boardKey={presentBoardKey}
          settings={presentSettings}
          onSetting={changePresentSetting}
          selected={Math.min(presentSel, Math.max(0, deck.slides.length - 1))}
          onSelect={(i) => {
            setPresentSel(i);
            presentSelRef.current = i;
            const s = deck.slides[i];
            if (s) jumpToSlide(s);
            // 高清本页预览只认选中页：换页立刻排队，别等下一次场景变化的防抖
            scheduleThumbs(true);
          }}
          onMove={moveDeckSlide}
          onAddSlide={addDeckSlide}
          onToggle={toggleDeckSlide}
          onToggleReveal={toggleDeckReveal}
          rows={presentRows}
          onRowMotion={setRowMotion}
          onReorder={reorderRows}
          onRename={renameDeckSlide}
          onStart={startPresentation}
          onStartAt={startPresentationAt}
          onClose={() => {
            setPresentOpen(false);
            // 抽屉关了又没在放映：不必再为缩略图排期（下次打开会立刻补）
            if (!presentingRef.current) thumbsOnRef.current = false;
          }}
        />
      ) : null}
      {exportOpen ? (
        <ExportDialog
          getScene={getExportScene}
          baseName={fileNameOf(pathRef.current || stampFileName())}
          onClose={() => setExportOpen(false)}
          notify={notify}
        />
      ) : null}
      {importLibOpen ? (
        <LibraryImportDialog api={api} onClose={() => setImportLibOpen(false)} notify={notify} libDirAbs={libDirAbs} />
      ) : null}
      {imageToMaterialId ? (
        <ImageToMaterialDialog
          api={api}
          imageId={imageToMaterialId}
          onClose={() => setImageToMaterialId(null)}
          notify={notify}
        />
      ) : null}
      {aiOpen && aiChannels ? (
        <AiChannelsPanel
          channels={aiChannels}
          onToggle={toggleAiChannel}
          onClose={() => setAiOpen(false)}
          skill={{ ...getSkillLayout(), hasCli: cliSkill }}
          styleLibrary={styleLibrary}
          notify={notify}
        />
      ) : null}
      {/* 2026-10-30：「新建思源链接」对话框（粘贴链接 / 搜文档） */}
      {linkDialogFor ? (
        <SiyuanLinkDialog
          onClose={() => setLinkDialogFor(null)}
          notify={notify}
          searchDocs={searchDocs}
          initialLink={(() => {
            const el = eaHandleRef.current?.getElements().find((e) => e.id === linkDialogFor);
            return typeof el?.link === "string" ? el.link : null;
          })()}
          onConfirm={(canonical, label) => {
            const handle = eaHandleRef.current;
            if (!handle) return;
            handle.patchElements([linkDialogFor], { link: canonical }, CaptureUpdateAction.IMMEDIATELY);
            void label;
          }}
        />
      ) : null}
    </div>
  );
}
