"""床类：单人床、双人床、上下铺、悬浮地台床和翼背软包床。"""

from __future__ import annotations

from math import sin

from ..dsl import box, legs4
from .registry import item


def _bed(
    width: float,
    depth: float,
    height: float,
    *,
    pillows: int = 2,
    quilt: bool = True,
    headboard_h: float | None = None,
    leg_h: float = 0.12,
) -> list[dict]:
    """床架 + 床垫 + 床头板 + 枕头 + 被子。

    `depth` 是床长方向（Z），床头在 -Z 侧，与物品"正面 +Z"的约定一致。
    """

    frame_h = 0.16
    mattress_h = 0.22
    frame_top = leg_h + frame_h
    head_h = headboard_h if headboard_h is not None else height
    edge = 0.05

    parts: list[dict] = []
    parts += legs4("leg", width, depth, leg_h, inset=0.07, radius=0.028, material="wood")
    # 床架四边板
    parts.append(box("frame_l", (edge, frame_h, depth), (-width / 2 + edge / 2, leg_h + frame_h / 2, 0), "wood"))
    parts.append(box("frame_r", (edge, frame_h, depth), (width / 2 - edge / 2, leg_h + frame_h / 2, 0), "wood"))
    parts.append(box("frame_f", (width - edge * 2, frame_h, edge), (0, leg_h + frame_h / 2, depth / 2 - edge / 2), "wood"))
    parts.append(box("frame_b", (width - edge * 2, frame_h, edge), (0, leg_h + frame_h / 2, -depth / 2 + edge / 2), "wood"))
    parts.append(box("mattress", (width - 0.08, mattress_h, depth - 0.10), (0, frame_top + mattress_h / 2, 0), "fabric"))
    # 床头板
    parts.append(
        box("headboard", (width, head_h - leg_h, 0.07), (0, leg_h + (head_h - leg_h) / 2, -depth / 2 - 0.02), "wood")
    )
    # 枕头
    pillow_w = (width - 0.20) / max(pillows, 1) - 0.06
    for index in range(pillows):
        x = (index - (pillows - 1) / 2) * ((width - 0.20) / max(pillows, 1))
        parts.append(
            box(f"pillow_{index}", (pillow_w, 0.11, 0.32), (x, frame_top + mattress_h + 0.055, -depth / 2 + 0.42), "fabric")
        )
    if quilt:
        quilt_len = depth * 0.66
        parts.append(
            box(
                "quilt",
                (width - 0.06, 0.055, quilt_len),
                (0, frame_top + mattress_h + 0.028, depth / 2 - quilt_len / 2 - 0.04),
                "accent",
            )
        )
    return parts


@item("single_bed", "单人床", "furniture", tags=("床", "单人床", "bed"), footprint=(1.08, 0.60, 2.14), source_item="single-bed")
def build_single_bed() -> list[dict]:
    return _bed(1.08, 2.14, 0.60, pillows=1)


@item("double_bed", "双人床", "furniture", tags=("床", "双人床", "bed"), footprint=(1.52, 0.71, 2.00), source_item="double-bed")
def build_double_bed() -> list[dict]:
    return _bed(1.52, 2.00, 0.71, pillows=2)


@item("bunk_bed", "上下铺", "furniture", tags=("床", "上下铺", "bunk"), footprint=(1.00, 1.55, 2.00), source_item="bunkbed")
def build_bunk_bed() -> list[dict]:
    """四根角柱 + 上下两层床板 + 上层护栏 + 侧边爬梯。"""

    width, depth, height = 1.00, 2.00, 1.55
    post = 0.06
    lower_y = 0.28
    upper_y = 1.05
    parts: list[dict] = []
    for index, (sx, sz) in enumerate(((-1, -1), (1, -1), (-1, 1), (1, 1))):
        parts.append(
            box(
                f"post_{index}",
                (post, height, post),
                (sx * (width / 2 - post / 2), height / 2, sz * (depth / 2 - post / 2)),
                "wood",
            )
        )
    for level, y in enumerate((lower_y, upper_y)):
        parts.append(box(f"deck_{level}", (width - post, 0.05, depth - post), (0, y, 0), "wood"))
        parts.append(box(f"mattress_{level}", (width - 0.10, 0.14, depth - 0.14), (0, y + 0.095, 0), "fabric"))
    # 上层护栏（前侧 + 两端）
    parts.append(box("guard_front", (width - post, 0.28, 0.04), (0, upper_y + 0.28, depth / 2 - post), "wood"))
    parts.append(box("guard_back", (width - post, 0.28, 0.04), (0, upper_y + 0.28, -depth / 2 + post), "wood"))
    # 爬梯：两根立杆 + 4 根横档
    ladder_x = width / 2 - post - 0.02
    for index, sz in enumerate((depth / 2 - 0.42, depth / 2 - 0.18)):
        parts.append(box(f"ladder_rail_{index}", (0.035, upper_y, 0.035), (ladder_x, upper_y / 2, sz), "wood"))
    for index in range(4):
        rung_y = 0.20 + index * 0.24
        parts.append(box(f"rung_{index}", (0.035, 0.03, 0.30), (ladder_x, rung_y, depth / 2 - 0.30), "wood"))
    return parts


LINEN = {
    "materialClass": "fabric",
    "surfacePattern": "linen",
    "roughness": 0.86,
    "metallic": 0.0,
    "albedo": 1.0,
    "lightingCondition": "D65_noon",
    "sheen": 0.28,
}
IVORY_LINEN = {**LINEN, "baseColor": [0.87, 0.81, 0.70]}
OAK = {
    "baseColor": [0.45, 0.25, 0.10],
    "surfaceFamily": "wood",
    "roughness": 0.48,
    "metallic": 0.0,
    "albedo": 1.0,
    "lightingCondition": "D65_noon",
}


def _bed_linen(width: float, depth: float, deck_top: float) -> list[dict]:
    """独立床垫、围边、枕芯和垂被，颜色由每款床的材质配置。"""
    top = deck_top + 0.20
    parts = [
        box("mattress", (width, 0.20, depth), (0, deck_top + 0.10, 0), "ivory", bevel=0.044),
        box("mattress_border", (width + 0.004, 0.012, depth + 0.004),
            (0, deck_top + 0.061, 0), "binding", bevel=0.005),
    ]
    for index, sign in enumerate((-1, 1)):
        parts.append(
            box(f"pillow_{index}", (width * 0.36, 0.133, 0.40),
                (sign * width * 0.24, top + 0.061, -depth * 0.34), "ivory",
                rot=(0.12, sign * 0.085, 0), bevel=0.061)
        )
    # 先让布面越过床垫边缘，再向下垂，给边缘的插值曲线留出余量。
    columns = (-1, -0.98, -0.95, -0.89, -0.66, -0.35, 0, 0.35, 0.66, 0.89, 0.95, 0.98, 1)
    rows = (0, 0.18, 0.43, 0.66, 0.84, 0.92, 0.95, 0.98, 1)
    grid: list[list[list[float]]] = []
    for v in rows:
        row = []
        for u in columns:
            side = max(0, (abs(u) - 0.95) / 0.05)
            foot = max(0, (v - 0.95) / 0.05)
            y = 0.027 + 0.007 * sin(u * 16 + v * 7) - 0.145 * max(side**2, 0.82 * foot**2)
            row.append([
                round((width / 2 + 0.073) * u, 5),
                round(y, 5),
                round(depth * (0.565 * v - 0.065) + 0.08 * v + 0.006 * sin(u * 7 + v), 5),
            ])
        grid.append(row)
    parts.append({
        "id": "quilt", "type": "primitive", "shape": "surface", "position": [0, top, 0],
        "controlGrid": grid, "segments": 44, "material": "quilt",
    })
    parts.append(box("folded_border", (width - 0.11, 0.027, 0.12), (0, top + 0.032, -depth * 0.04),
                     "binding", bevel=0.013))
    return parts


@item(
    "oak_platform_bed", "橡木悬浮床", "furniture",
    tags=("床", "双人床", "地台床", "橡木", "bed", "platform"),
    extra_materials={
        "oak": OAK,
        "recess": {**OAK, "baseColor": [0.14, 0.065, 0.034], "roughness": 0.64},
        "ivory": IVORY_LINEN,
        "binding": {**LINEN, "baseColor": [0.31, 0.34, 0.22]},
        "quilt": {**LINEN, "baseColor": [0.19, 0.28, 0.21], "side": "double"},
    },
)
def build_oak_platform_bed() -> list[dict]:
    """内退底座托起薄平台，床头用开放的竖向橡木格栅。"""
    parts = [
        box("recessed_plinth", (1.31, 0.154, 1.64), (0, 0.077, 0), "recess", bevel=0.007),
        box("oak_deck", (1.88, 0.133, 2.16), (0, 0.217, 0), "oak", bevel=0.012),
        box("head_rail", (1.88, 0.052, 0.09), (0, 0.885, -1.006), "oak", bevel=0.007),
        box("head_base", (1.83, 0.052, 0.074), (0, 0.337, -1.006), "oak", bevel=0.005),
    ]
    for index in range(23):
        x = (index - 11) * 0.076
        parts.append(box(f"slat_{index}", (0.045, 0.51, 0.058), (x, 0.61, -1.006), "oak", bevel=0.004))
    parts.extend(_bed_linen(1.66, 1.99, 0.282))
    return parts


@item(
    "wingback_bed", "翼背软包床", "furniture",
    tags=("床", "双人床", "翼背", "软包", "bed", "wingback"),
    extra_materials={
        "upholstery": {**LINEN, "baseColor": [0.63, 0.48, 0.32]},
        "ivory": IVORY_LINEN,
        "binding": {**LINEN, "baseColor": [0.70, 0.51, 0.42]},
        "quilt": {**LINEN, "baseColor": [0.48, 0.23, 0.15], "side": "double"},
    },
)
def build_wingback_bed() -> list[dict]:
    """米驼色竖绗床头，侧翼向床面收拢，床架露出短木脚。"""
    parts = legs4("foot", 1.88, 2.10, 0.105, inset=0.12, radius=0.041, segments=20)
    parts.extend([
        box("upholstered_frame", (1.89, 0.238, 2.17), (0, 0.222, 0), "upholstery", bevel=0.042),
        box("headboard", (1.88, 1.04, 0.15), (0, 0.68, -1.035), "upholstery", bevel=0.060),
    ])
    for index, sign in enumerate((-1, 1)):
        parts.append(
            box(f"wing_{index}", (0.16, 0.91, 0.36), (sign * 0.895, 0.717, -0.92),
                "upholstery", rot=(0, -sign * 0.24, 0), bevel=0.062)
        )
    for index in range(9):
        x = (index - 4) * 0.185
        parts.append(box(f"channel_{index}", (0.18, 0.89, 0.092), (x, 0.687, -0.937),
                         "upholstery", bevel=0.042))
    parts.extend(_bed_linen(1.72, 1.96, 0.338))
    return parts
