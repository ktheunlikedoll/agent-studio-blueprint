#!/usr/bin/env python3
"""Writes tests/visual/fixtures/payload-synthetic-t1.json: a SYNTHETIC T1 (orthogonal) payload, v1 shape.

Renderer QA only. This is NOT a claim about any real tier outcome: no shipped config produces T1 (config-full
forced to T1 falls through to T2). Every name here is fictional. Coordinates are internally consistent and
checked by the asserts at the bottom (arms end on bars, stations sit on lanes, hops sit on real crossings).

    python3 tests/visual/fixtures/make_synthetic_t1.py
"""
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "payload-synthetic-t1.json")

LANE_X0, LANE_X1 = 224, 800
LANES = {"R1": 48, "R2": 144, "R3": 240}
HEADER_Y = {"R1": 24, "R2": 120, "R3": 216}

# Stations: id, route, identity, model, express, tick x, label (side, x, y, w, h, text) or None (list only), arms.
STATIONS = [
    dict(id="alpha-kit.alpha-ledger", route="R1", identity="alpha-ledger", model="model-y-mini-3", express=False,
         x=376, label=("above", 384, 8, 72, "alpha-ledger"), arms=["R1|alpha-kit.alpha-ledger|I2"]),
    dict(id="alpha-kit.alpha-quill", route="R1", identity="alpha-quill", model="model-x-deep-2", express=True,
         x=560, label=("above", 568, 8, 72, "alpha-quill"), arms=["R1|alpha-kit.alpha-quill|I1"]),
    dict(id="beta-forge.beta-anvil", route="R2", identity="beta-anvil", model="model-x-deep-2", express=False,
         x=256, label=("below", 264, 152, 64, "beta-anvil"), arms=[]),
    dict(id="beta-forge.beta-bellows", route="R2", identity="beta-bellows", model="model-x-fast-1", express=False,
         x=512, label=("below", 520, 152, 80, "beta-bellows"), arms=["R2|beta-forge.beta-bellows|I1"]),
    dict(id="delta-lab.delta-assay", route="R3", identity="delta-assay", model="model-x-fast-1", express=False,
         x=432, label=("below", 440, 248, 64, "delta-assay"), arms=["R3|delta-lab.delta-assay|I2"]),
    dict(id="delta-lab.delta-probe", route="R3", identity="delta-probe", model="model-y-mini-3", express=False,
         x=608, label=None, arms=[]),  # list only: no room on the line (counted in labels_in_list)
]

ARMS = [
    dict(id="R1|alpha-kit.alpha-quill|I1", route="R1", station="alpha-kit.alpha-quill", to="I1",
         path=[[560, 56], [560, 96], [640, 96]], angles=[90, 0]),
    dict(id="R2|beta-forge.beta-bellows|I1", route="R2", station="beta-forge.beta-bellows", to="I1",
         path=[[512, 136], [512, 112], [640, 112]], angles=[90, 0]),
    dict(id="R1|alpha-kit.alpha-ledger|I2", route="R1", station="alpha-kit.alpha-ledger", to="I2",
         path=[[376, 56], [376, 192], [720, 192]], angles=[90, 0]),
    dict(id="R3|delta-lab.delta-assay|I2", route="R3", station="delta-lab.delta-assay", to="I2",
         path=[[432, 232], [432, 216], [720, 216]], angles=[90, 0]),
    dict(id="R1|lane|I2", route="R1", station=None, to="I2",
         path=[[784, 48], [784, 96], [720, 96]], angles=[90, 0]),
    dict(id="R3|lane|I2", route="R3", station=None, to="I2",
         path=[[752, 240], [752, 200], [720, 200]], angles=[90, 0]),
]

BARS = [
    dict(id="I1", kind="skill", name="syn-skill-01", provenance="skills/syn-skill-01/SKILL.md",
         segment=dict(x1=640, y1=48, x2=640, y2=144), label=dict(x=648, y=88, w=40, h=16, text="I1 · 2"),
         users=["alpha-kit.alpha-quill", "beta-forge.beta-bellows"],
         arms=["R1|alpha-kit.alpha-quill|I1", "R2|beta-forge.beta-bellows|I1"]),
    dict(id="I2", kind="mcp", name="syn-mcp-02", provenance="mcp/syn-mcp-02",
         segment=dict(x1=720, y1=48, x2=720, y2=240), label=dict(x=728, y=64, w=48, h=16, text="I2 · 2"),
         users=["alpha-kit.alpha-ledger", "delta-lab.delta-assay"],
         arms=["R1|alpha-kit.alpha-ledger|I2", "R3|delta-lab.delta-assay|I2", "R1|lane|I2", "R3|lane|I2"]),
]

ROUTES = [
    dict(id="R1", order=1, kind="dept", terminus="alpha-kit", empty=False),
    dict(id="R2", order=2, kind="dept", terminus="beta-forge", empty=False),
    dict(id="R3", order=3, kind="dept", terminus="delta-lab", empty=False),
    dict(id="R4", order=4, kind="dept", terminus="epsilon-ops", empty=True),
]

# Contract addendum #2 (2026-12-01): per-arm hop breaks. The arm yields at every crossing it makes with a
# higher-precedence mark (lanes > bars > arms by payload order). Here the R1 station arm crosses lane R2 at
# x=376, so the ARM carries the break; the lane is continuous (its hops_station entry is a crossing registry).
HOPS_ARM = {"R1|alpha-kit.alpha-ledger|I2": [dict(x=376, y=136, **{"with": "R2"}, kind="lane")]}
HOPS_STATION = {"R2": [dict(x=376, by="arm", ref="R1|alpha-kit.alpha-ledger|I2"), dict(x=720, by="bar", ref="I2")]}
HOPS_LANE = {"R2": [dict(x=720, by="bar", ref="I2")]}


def mix(models):
    counts = {}
    for m in models:
        counts[m] = counts.get(m, 0) + 1
    return " · ".join(f"{m} {counts[m]}" for m in sorted(counts))


def build():
    arms_by_route_station = {s["id"]: s for s in STATIONS}
    routes_out = []
    for r in ROUTES:
        rid = r["id"]
        members = [s for s in STATIONS if s["route"] == rid]
        members.sort(key=lambda s: s["identity"])
        empty = r["empty"]
        stations_out = []
        for s in members:
            y = LANES[rid]
            tick = dict(x=s["x"], y0=y - 8, y1=y + 8)
            label = None
            if s["label"] is not None:
                side, lx, ly, lw, text = s["label"]
                label = dict(side=side, x=lx, y=ly, w=lw, h=32, text=text)
            stations_out.append(dict(
                id=s["id"], identity=s["identity"], model=s["model"], thinking="standard", express=s["express"],
                provenance=f"synthetic:{rid}/{s['identity']}.md#package", list_only=s["label"] is None,
                tick=tick, label=label, arms_station=s["arms"],
            ))
        arms_lane = [a["id"] for a in ARMS if a["route"] == rid and a["station"] is None]
        lane = None if empty else dict(y=LANES[rid], x0=LANE_X0, x1=LANE_X1)
        header = None if empty else dict(x=24, y=HEADER_Y[rid], w=200, h=48)
        routes_out.append(dict(
            id=rid, order=r["order"], kind=r["kind"], terminus=r["terminus"], empty=empty,
            station_count=len(members), express_count=sum(1 for s in members if s["express"]),
            model_mix_line="no agents" if empty else mix([s["model"] for s in members]),
            stations=stations_out, lane=lane, header=header,
            hops_station=HOPS_STATION.get(rid, []), hops_lane=HOPS_LANE.get(rid, []), arms_lane=arms_lane,
        ))
    bars_out = []
    for b in BARS:
        seg = b["segment"]
        route_of = {s["id"]: s["route"] for s in STATIONS}
        bars_out.append(dict(
            id=b["id"], agent_count=len(b["users"]), dept_count=len({route_of[u] for u in b["users"]}),
            kind=b["kind"], name=b["name"], provenance=b["provenance"], segment=seg,
            label=dict(x=b["label"]["x"], y=b["label"]["y"], w=b["label"]["w"], h=b["label"]["h"], text=b["label"]["text"]),
            arms=b["arms"],
        ))
    arms_out = []
    for a in ARMS:
        arms_out.append(dict(
            id=a["id"], **{"from": dict(route=a["route"], station=a["station"])}, to=a["to"],
            path=a["path"], angles=a["angles"], hops=HOPS_ARM.get(a["id"], []),
        ))
    agents = len(STATIONS)
    outline = dict(
        routes=[dict(id=r["id"], station_ids=[s["id"] for s in STATIONS if s["route"] == r["id"]]) for r in ROUTES],
        bars=[dict(id=b["id"], station_ids=sorted(b["users"])) for b in BARS],
    )
    payload = dict(
        meta=dict(schema="pi-atlas.payload/v1", hash_struct="synthetic-t1-struct-0001", hash_full="synthetic-t1-full-0001",
                  generated_at="2026-12-01T09:00:00Z", config_home_label="config", tier="T1", tier_reason="forced-t1-qa"),
        counts=dict(agents=agents, builtins=0, skills=1, mcp_servers=1, express=sum(1 for s in STATIONS if s["express"]),
                    bars_drawn=len(BARS), bars_total=len(BARS)),
        geometry=dict(
            units="px", grid_px=8, width=960, height=288, column_order="baseline", bar_columns=2, labels_in_list=1,
            arm_sets=dict(
                station=dict(arms=4, routed=4, crossings_avg=0, crossings_max=0, bends_max=1, expansions_max=0, hops=2),
                lane=dict(arms=2, routed=2, crossings_avg=0, crossings_max=0, bends_max=1, expansions_max=0, hops=1),
            ),
            crossings=dict(station=[], lane=[]),
        ),
        routes=routes_out,
        bars=bars_out,
        arms=arms_out,
        omissions=dict(who_commands_whom=True, single_dept_skills=0, single_dept_mcp=0, unused=0, bars_capped=0,
                       unreadable_files=0, labels_in_list=1),
        verification=dict(parity=dict(status="matches", matched=agents, mismatches=[], reason=None),
                          unreadable=[], warnings=[], infos=[], errors=[]),
        live=dict(status="absent", at=None, states={}, unmatched=0),
        outline=outline,
    )
    return payload


def check(p):
    """Invariants the renderer relies on. Fails loudly if the synthetic geometry drifts."""
    bars = {b["id"]: b for b in p["bars"]}
    arms = {a["id"]: a for a in p["arms"]}
    for a in p["arms"]:
        end = a["path"][-1]
        seg = bars[a["to"]]["segment"]
        assert end[0] == seg["x1"] and seg["y1"] <= end[1] <= seg["y2"], f"arm {a['id']} does not meet its bar"
        for (x0, y0), (x1, y1), ang in zip(a["path"], a["path"][1:], a["angles"]):
            assert (y0 == y1) == (ang == 0) and (x0 == x1) == (ang == 90), f"arm {a['id']} has a diagonal or a wrong angle"
    for r in p["routes"]:
        if r["lane"] is None:
            continue
        for s in r["stations"]:
            if s["tick"] is not None:
                assert s["tick"]["y0"] == r["lane"]["y"] - 8 and s["tick"]["y1"] == r["lane"]["y"] + 8, s["id"]
    for rid, hops in HOPS_STATION.items():
        y = LANES[rid]
        for h in hops:
            if h["by"] == "arm":
                a = arms[h["ref"]]
                xs = [pt[0] for pt in a["path"]]
                assert min(xs) < h["x"] < max(xs) or h["x"] == a["path"][0][0], f"hop {h} is not on arm {h['ref']}"


if __name__ == "__main__":
    payload = build()
    check(payload)
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, indent=2, ensure_ascii=False)
        fh.write("\n")
    print("wrote", OUT, "routes", len(payload["routes"]), "bars", len(payload["bars"]), "arms", len(payload["arms"]))
