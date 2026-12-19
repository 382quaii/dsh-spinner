// forge-canvas（P5-v2）：只读可视化画布的视图模型 + 矢量几何 / 四向引脚 / 正交路由。
export {
  buildCanvasModel,
  computeLayers,
  nodeCategory,
  nodeBadges,
  portListFromSchema,
  textHints,
  NODE_WIDTH,
  NODE_HEIGHT,
  COLUMN_WIDTH,
  COLUMN_GAP,
  ROW_GAP,
  LAYOUT_PADDING,
  CANVAS_MODEL_VERSION
} from "./model.js";
export {
  SHAPE_SPECS,
  SHAPE_BY_CATEGORY,
  SHAPE_LABELS,
  SIDES,
  SIDE_NORMAL,
  SIDE_LABELS,
  WIRE_COLORS,
  WIRE_LABELS,
  WIRE_STROKE,
  WIRE_DASH,
  wireColorKey,
  edgeWireMeta,
  shapePath,
  pinAnchor,
  routeAllEdges,
  roundedOrthoPath,
  ROUTE_STUB,
  ROUTE_PAD,
  ROUTE_BEND_COST
} from "./geometry.js";
