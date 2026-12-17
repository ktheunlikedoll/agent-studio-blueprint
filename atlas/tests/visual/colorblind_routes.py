#!/usr/bin/env python3
"""ROUTE PALETTE — colourblind-safety validator (P4 amendment v2, user authority 2026-12-01).

The P4 amendment ("hue carries identity AND state") gives each route R1-R8 a per-department
colour on the dark substrate #151514. This tool is the amendment's measured evidence gate:

  1. CONTRAST      every route colour >= 3.0:1 vs the substrate (WCAG 1.4.11 non-text floor;
                   the shipped set targets >= 3.05 for render margin).
  2. NO COLLISION  every route colour keeps >= 15 dE (CIEDE2000) from the two state hues
                   (run #5FBF86, block #E0704F) and from ink / ink-2, measured in FULL
                   TRICHROMACY and under deuteranopia and protanopia simulation
                   (Machado et al. 2009, severity 1.0 — full dichromacy subsumes the milder
                   anomalous trichromacies).
  3. ADJACENCY     adjacent lanes (R1-R2, ..., R7-R8 — lanes stack vertically, so lane order is
                   spatial order) stay >= 18 dE apart under EVERY vision type.
  4. DISTINCTNESS  global pairwise minimum >= 9 dE under every vision type (all 28 pairs);
                   trichromatic pairwise minimum >= 10 (normal-vision hue distinctness).

  Identity is never colour-alone: the R-numeral headers, terminus names and legend carry
  identity in ink; colour is reinforcement (P4 amendment: labels stay ink).

Reads the eight tokens from web/src/styles/theme.css (--color-route-1 .. --color-route-8).
Prints the measured table. Exit 0 = PASS, 1 = FAIL.
"""
from __future__ import annotations

import os
import re
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))
THEME = os.path.join(REPO, "web", "src", "styles", "theme.css")

SUBSTRATE = "#151514"
INK = "#ECEBE6"
INK2 = "#9A9A94"
RUN = "#5FBF86"
BLOCK = "#E0704F"

FLOOR_CONTRAST = 3.0
FLOOR_RESERVED = 15.0   # dE vs run/block/ink/ink-2, every vision type
FLOOR_ADJACENT = 18.0   # dE, adjacent lanes, every vision type
FLOOR_GLOBAL = 9.0      # dE, all pairs, every vision type
FLOOR_TRICH = 10.0      # dE, all pairs, normal vision

# Machado et al. 2009 (M3, severity 1.0): full dichromacy. Anomalous trichromacy
# (protanomalia/deuteranomalia) interpolates between these matrices and the identity,
# so the severity-1.0 gate is the worst case and covers the anomalous forms.
DEUTAN = np.array([[0.367322, 0.860646, -0.227970],
                   [0.280085, 0.672501, 0.047413],
                   [-0.011820, 0.042940, 0.968881]])
PROTAN = np.array([[0.152286, 1.052583, -0.204868],
                   [0.114503, 0.786281, 0.099216],
                   [-0.003882, -0.048116, 1.051998]])

M_RGB2XYZ = np.array([[0.4124564, 0.3575761, 0.1804375],
                      [0.2126729, 0.7151522, 0.0721750],
                      [0.0193339, 0.1191920, 0.9503041]])
WHITE = M_RGB2XYZ @ np.ones(3)


def hex2rgb(h: str) -> np.ndarray:
    h = h.lstrip("#")
    return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], dtype=float)


def srgb_lin(c):
    c = np.asarray(c, dtype=float) / 255.0
    return np.where(c <= 0.04045, c / 12.92, np.where(c > 0, ((np.abs(c) + 0.055) / 1.055) ** 2.4, c))


def luminance(rgb) -> float:
    r, g, b = srgb_lin(rgb)
    return float(0.2126 * r + 0.7152 * g + 0.0722 * b)


def contrast(a, b) -> float:
    la, lb = luminance(a), luminance(b)
    return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)


def rgb_to_lab_batch(rgbs):
    lin = srgb_lin(rgbs)
    xyz = lin @ M_RGB2XYZ.T
    f = np.where(xyz / WHITE > 0.008856,
                 np.cbrt(np.abs(xyz / WHITE)) * np.sign(xyz / WHITE),
                 7.787 * xyz / WHITE + 16 / 116)
    return np.stack([116 * f[:, 1] - 16, 500 * (f[:, 0] - f[:, 1]), 200 * (f[:, 1] - f[:, 2])], axis=1)


def simulate_batch(rgbs, M):
    lin = srgb_lin(rgbs)
    sim = np.clip(lin @ M.T, 0, 1)
    srgb = np.where(sim <= 0.0031308, sim * 12.92,
                    1.055 * np.power(np.abs(sim), 1 / 2.4) * np.sign(sim) - 0.055)
    return np.clip(srgb * 255, 0, 255)


def ciede2000_vec(L1s, L2s):
    """Vectorised CIEDE2000 over (N,3) Lab arrays."""
    L1, a1, b1 = L1s[:, 0], L1s[:, 1], L1s[:, 2]
    L2, a2, b2 = L2s[:, 0], L2s[:, 1], L2s[:, 2]
    C1 = np.hypot(a1, b1)
    C2 = np.hypot(a2, b2)
    Cbar = (C1 + C2) / 2
    G = 0.5 * (1 - np.sqrt(Cbar ** 7 / (Cbar ** 7 + 25 ** 7 + 1e-30)))
    a1p, a2p = (1 + G) * a1, (1 + G) * a2
    C1p = np.hypot(a1p, b1)
    C2p = np.hypot(a2p, b2)
    with np.errstate(invalid="ignore"):
        h1p = np.where((a1p == 0) & (b1 == 0), 0.0, np.degrees(np.arctan2(b1, a1p)) % 360)
        h2p = np.where((a2p == 0) & (b2 == 0), 0.0, np.degrees(np.arctan2(b2, a2p)) % 360)
    dLp = L2 - L1
    dCp = C2p - C1p
    dhp = h2p - h1p
    dhp = np.where(dhp > 180, dhp - 360, dhp)
    dhp = np.where(dhp < -180, dhp + 360, dhp)
    dhp = np.where(C1p * C2p == 0, 0.0, dhp)
    dHp = 2 * np.sqrt(C1p * C2p) * np.sin(np.radians(dhp) / 2)
    Lbp = (L1 + L2) / 2
    Cbp = (C1p + C2p) / 2
    hsum = h1p + h2p
    hdiff = np.abs(h1p - h2p)
    hbp = np.where(C1p * C2p == 0, hsum,
                   np.where(hdiff <= 180, hsum / 2,
                            np.where(hsum < 360, (hsum + 360) / 2, (hsum - 360) / 2)))
    T = (1 - 0.17 * np.cos(np.radians(hbp - 30)) + 0.24 * np.cos(np.radians(2 * hbp))
         + 0.32 * np.cos(np.radians(3 * hbp + 6)) - 0.20 * np.cos(np.radians(4 * hbp - 63)))
    dtheta = 30 * np.exp(-(((hbp - 275) / 25) ** 2))
    Rc = 2 * np.sqrt(Cbp ** 7 / (Cbp ** 7 + 25 ** 7 + 1e-30))
    Sl = 1 + (0.015 * (Lbp - 50) ** 2) / np.sqrt(20 + (Lbp - 50) ** 2)
    Sc = 1 + 0.045 * Cbp
    Sh = 1 + 0.015 * Cbp * T
    Rt = -np.sin(np.radians(2 * dtheta)) * Rc
    return np.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh))


def dE(lab1, lab2) -> float:
    return float(ciede2000_vec(np.asarray(lab1, float)[None, :], np.asarray(lab2, float)[None, :])[0])


def read_route_tokens() -> list[tuple[int, str]]:
    with open(THEME, encoding="utf-8") as fh:
        css = fh.read()
    found = {}
    for name, value in re.findall(r"--color-route-(\d):\s*(#[0-9a-fA-F]{6})\b", css):
        found[int(name)] = value.upper()
    if sorted(found) != list(range(1, 9)):
        missing = sorted(set(range(1, 9)) - set(found))
        raise SystemExit(f"FAIL: route tokens missing from theme.css: {missing} "
                         f"(expected --color-route-1 .. --color-route-8)")
    return [(i, found[i]) for i in range(1, 9)]


def main() -> int:
    failures: list[str] = []
    tokens = read_route_tokens()
    names = [f"R{i}" for i, _ in tokens]
    rgbs = [hex2rgb(v) for _, v in tokens]

    vision = {
        "trichromatic": None,
        "deuteranopia": DEUTAN,
        "protanopia": PROTAN,
    }
    lab_by_vision = {}
    for vname, M in vision.items():
        if M is None:
            lab_by_vision[vname] = rgb_to_lab_batch(np.array(rgbs))
        else:
            lab_by_vision[vname] = rgb_to_lab_batch(simulate_batch(np.array(rgbs), M))

    reserved = {"run": RUN, "block": BLOCK, "ink": INK, "ink-2": INK2}
    reserved_lab = {}
    for k, v in reserved.items():
        r = hex2rgb(v)[None, :]
        reserved_lab[k] = {
            "trichromatic": rgb_to_lab_batch(r)[0],
            "deuteranopia": rgb_to_lab_batch(simulate_batch(r, DEUTAN))[0],
            "protanopia": rgb_to_lab_batch(simulate_batch(r, PROTAN))[0],
        }

    print("1. Contrast vs substrate #151514 (WCAG 1.4.11 non-text floor 3.0)")
    for (i, hx), rgb in zip(tokens, rgbs):
        c = contrast(rgb, hex2rgb(SUBSTRATE))
        ok = c >= FLOOR_CONTRAST
        print(f"   R{i} {hx}  {c:5.2f}:1  {'ok' if ok else 'FAIL'}")
        if not ok:
            failures.append(f"R{i} contrast {c:.2f} < {FLOOR_CONTRAST}")
    print()

    print("2. Collision margins vs state hues + ink (dE2000, min over trich/deutan/protan)")
    for (i, hx), _ in zip(tokens, rgbs):
        margins = {}
        for k in reserved:
            for vname in vision:
                m = dE(lab_by_vision[vname][i - 1], reserved_lab[k][vname])
                margins[(k, vname)] = m
        worst_k = min(margins, key=margins.get)
        w = margins[worst_k]
        ok = w >= FLOOR_RESERVED
        print(f"   R{i} {hx}  worst {w:5.1f} dE vs {worst_k[0]} ({worst_k[1]})  {'ok' if ok else 'FAIL'}")
        if not ok:
            failures.append(f"R{i} reserved margin {w:.1f} < {FLOOR_RESERVED} (vs {worst_k[0]}, {worst_k[1]})")
    print()

    print("3. Adjacent lanes (spatial order R1-R2 .. R7-R8), dE2000 per vision type")
    for vname in vision:
        labs = lab_by_vision[vname]
        adjs = [dE(labs[i], labs[i + 1]) for i in range(7)]
        ok = min(adjs) >= FLOOR_ADJACENT
        cells = "  ".join(f"{names[i]}-{names[i+1]} {a:5.1f}" for i, a in enumerate(adjs))
        print(f"   {vname:<12} {cells}  {'ok' if ok else 'FAIL'}")
        if not ok:
            failures.append(f"{vname}: adjacent dE min {min(adjs):.1f} < {FLOOR_ADJACENT}")
    print()

    print("4. Global pairwise minima (all 28 pairs)")
    for vname in vision:
        labs = lab_by_vision[vname]
        D = np.zeros((8, 8))
        for i in range(8):
            for j in range(i + 1, 8):
                D[i, j] = D[j, i] = dE(labs[i], labs[j])
        vals = D[np.triu_indices(8, 1)]
        g = float(vals.min())
        worst_pair = (names[int(np.argmin(vals) // 8)], names[int(np.argmin(vals) % 8)])
        floor = FLOOR_GLOBAL if vname != "trichromatic" else FLOOR_TRICH
        ok = g >= floor
        print(f"   {vname:<12} min {g:5.1f} dE ({worst_pair[0]}/{worst_pair[1]})  {'ok' if ok else 'FAIL'}")
        if not ok:
            failures.append(f"{vname}: global dE min {g:.1f} < {floor}")
    print()

    print("   Full pairwise table (dE2000, worst vision type per pair):")
    worst = np.zeros((8, 8))
    for vname in vision:
        labs = lab_by_vision[vname]
        for i in range(8):
            for j in range(i + 1, 8):
                worst[i, j] = worst[j, i] = min(worst[i, j], dE(labs[i], labs[j]))
    header = "        " + " ".join(f"{n:>6}" for n in names)
    print(header)
    for i in range(8):
        print(f"   {names[i]:<4} " + " ".join(f"{worst[i, j]:6.1f}" for j in range(8)))
    print()

    if failures:
        print("FAIL:")
        for f in failures:
            print(f"   - {f}")
        return 1
    print("PASS: route palette meets the colourblind-safety gates (contrast, reserved, adjacent, global).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
