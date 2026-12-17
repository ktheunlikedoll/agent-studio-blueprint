// Canvas barrel. The shell mounts AtlasCanvas in MapFrame's canvas slot, only when payload.geometry is non-null.
export { AtlasCanvas } from "./AtlasCanvas";
export { NoDrawing } from "./NoDrawing";
export type { AtlasCanvasProps } from "./AtlasCanvas";
export { buildCanvasModel, armD, laneD, HOP_GAP, HIT_MIN } from "./model";
export type { CanvasModel } from "./model";
