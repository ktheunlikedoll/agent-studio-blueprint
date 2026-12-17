/*
 * Chrome-side types, reconciled to payload v1 (FROZEN after G5; the contract lives in
 * src/shared/payload.ts, owned by tech-director). Every type here is a TYPE-ONLY re-export:
 * chrome has no runtime import of the contract, and the shell maps nothing. Chrome adds only
 * view-local types (LiveHeader). Chrome never fetches, derives or lays out.
 */
import type {
  Payload,
  PayloadLiveStatus,
  PayloadResourceKind,
  PayloadRouteKind,
  PayloadStationState,
  PayloadTier,
} from "../../../src/shared/payload";

export type {
  Payload,
  PayloadArm,
  PayloadArmHop,
  PayloadBar,
  PayloadBarLabel,
  PayloadBox,
  PayloadCounts,
  PayloadGeometry,
  PayloadHop,
  PayloadLane,
  PayloadLive,
  PayloadLiveSession,
  PayloadMeta,
  PayloadOmissions,
  PayloadOutline,
  PayloadParity,
  PayloadRoute,
  PayloadStation,
  PayloadStationLabel,
  PayloadTick,
  PayloadVerification,
} from "../../../src/shared/payload";

/** The chrome payload IS payload v1. */
export type ChromePayload = Payload;
export type Tier = PayloadTier;
export type RouteKind = PayloadRouteKind;
export type StationState = PayloadStationState;
export type ResourceKind = PayloadResourceKind;
/** Payload v1 live status union: absent | present | error | snapshot. (No "unavailable" in v1.) */
export type HerdrStatus = PayloadLiveStatus;

/** Header live-status slot. Exactly one of these renders one fixed string. */
export type LiveHeader =
  | { kind: "running" }
  | { kind: "not-running" }
  | { kind: "error" }
  | { kind: "snapshot"; at: string };
