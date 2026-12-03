"""座具：沙发、扶手椅、长凳、单椅、吧凳。

所有尺寸单位为米，坐标原点在**底面中心**，+Z 为正面（靠背在 -Z 侧）。
"""

from __future__ import annotations

from ..dsl import PI, box, cyl, legs4, merge, sweep, ring_profile
from .registry import item

LEG_H = 0.10


def _sofa(width: float, depth: float, height: float, seats: int, arm: float = 0.16) -> list[dict]:
    """沙发：腿 + 底座 + 整宽靠背 + 两侧扶手 + 分块坐垫 + 分块靠垫。"""

    base_h = 0.22
    base_top = LEG_H + base_h
    back_d = 0.16
    back_h = max(height - base_top, 0.2)
    inner_w = max(width - 2 * arm, 0.3)
    cushion_w = inner_w / seats - 0.02
    cushion_h = 0.14
    seat_z = 0.04

    parts: list[dict] = []
    parts += legs4("leg", width, depth, LEG_H, inset=0.10, radius=0.022, material="wood")
    parts.append(box("base", (width, base_h, depth), (0, LEG_H + base_h / 2, 0), "fabric"))
    parts.append(
        box("back", (width, back_h, back_d), (0, base_top + back_h / 2, -depth / 2 + back_d / 2), "fabric")
    )
    for index, sx in enumerate((-1, 1)):
        parts.append(
            box(
                f"arm_{index}",
                (arm, 0.42, depth),
                (sx * (width / 2 - arm / 2), base_top + 0.21, 0),
                "fabric",
            )
        )
    for index in range(seats):
        offset = (index - (seats - 1) / 2) * (inner_w / seats)
        parts.append(
            box(
                f"cushion_{index}",
                (cushion_w, cushion_h, depth - 0.20),
                (offset, base_top + cushion_h / 2, seat_z),
                "fabric",
            )
        )
        parts.append(
            box(
                f"pillow_{index}",
                (cushion_w, min(0.34, back_h * 0.68), 0.10),
                (offset, base_top + 0.20, -depth / 2 + back_d + 0.05),
                "accent",
            )
        )
    return parts


def _armchair(width: float, depth: float, height: float) -> list[dict]:
    """单人扶手椅：比沙发窄，扶手只到座面以上 0.34。"""

    base_h = 0.20
    base_top = LEG_H + base_h
    back_d = 0.15
    back_h = max(height - base_top, 0.2)
    arm = 0.14
    inner_w = max(width - 2 * arm, 0.24)

    parts: list[dict] = []
    parts += legs4("leg", width, depth, LEG_H, inset=0.07, radius=0.02, material="wood")
    parts.append(box("base", (width, base_h, depth), (0, LEG_H + base_h / 2, 0), "fabric"))
    parts.append(
        box("back", (width, back_h, back_d), (0, base_top + back_h / 2, -depth / 2 + back_d / 2), "fabric")
    )
    for index, sx in enumerate((-1, 1)):
        parts.append(
            box(
                f"arm_{index}",
                (arm, 0.34, depth),
                (sx * (width / 2 - arm / 2), base_top + 0.17, 0),
                "fabric",
            )
        )
    parts.append(
        box("cushion", (inner_w, 0.13, depth - 0.18), (0, base_top + 0.065, 0.03), "fabric")
    )
    parts.append(
        box("pillow", (inner_w, 0.30, 0.09), (0, base_top + 0.26, -depth / 2 + back_d + 0.045), "accent")
    )
    return parts


@item(
    "sofa_three",
    "三人沙发",
    "furniture",
    tags=("沙发", "客厅", "布艺", "坐具", "sofa"),
    footprint=(2.10, 0.82, 0.92),
    source_item="couch-medium",
)
def build_sofa_three() -> list[dict]:
    return _sofa(2.10, 0.92, 0.82, 3)


@item(
    "sofa_two",
    "双人沙发",
    "furniture",
    tags=("沙发", "客厅", "布艺", "坐具", "sofa"),
    footprint=(1.62, 0.80, 0.88),
    source_item="couch-small",
)
def build_sofa_two() -> list[dict]:
    return _sofa(1.62, 0.88, 0.80, 2)


@item(
    "armchair",
    "单人扶手椅",
    "furniture",
    tags=("扶手椅", "休闲椅", "客厅", "armchair"),
    footprint=(0.86, 0.86, 0.88),
    source_item="livingroom-chair",
)
def build_armchair() -> list[dict]:
    return _armchair(0.86, 0.88, 0.86)


@item(
    "lounge_chair",
    "休闲躺椅",
    "furniture",
    tags=("躺椅", "休闲椅", "lounge"),
    footprint=(0.78, 0.78, 0.86),
    source_item="lounge-chair",
)
def build_lounge_chair() -> list[dict]:
    """后仰座面 + 高靠背：用倾斜的盒体表达，不追求布料褶皱。"""

    parts: list[dict] = []
    parts += legs4("leg", 0.72, 0.80, 0.14, inset=0.06, radius=0.022, material="wood")
    parts.append(box("seat", (0.72, 0.12, 0.72), (0, 0.22, 0.04), "fabric", rot=(0.06, 0, 0)))
    parts.append(box("back", (0.72, 0.52, 0.12), (0, 0.50, -0.32), "fabric", rot=(0.20, 0, 0)))
    for index, sx in enumerate((-1, 1)):
        parts.append(box(f"arm_{index}", (0.10, 0.24, 0.70), (sx * 0.31, 0.34, 0.03), "fabric"))
    return parts


@item(
    "bench",
    "长凳",
    "furniture",
    tags=("长凳", "餐椅", "bench"),
    footprint=(1.80, 0.45, 0.42),
    source_item="bench",
)
def build_bench() -> list[dict]:
    """木条座面：3 条板 + 4 条腿 + 一根横撑。"""

    width, depth, height = 1.80, 0.42, 0.45
    parts: list[dict] = []
    parts += legs4("leg", width, depth, height - 0.05, inset=0.05, radius=0.028, material="wood")
    plank = (depth - 0.02) / 3
    for index in range(3):
        z = -depth / 2 + plank / 2 + index * plank + 0.01 * (index - 1)
        parts.append(box(f"plank_{index}", (width, 0.045, plank - 0.015), (0, height - 0.0225, z), "wood"))
    parts.append(
        cyl("stretcher", 0.02, width - 0.16, (0, height * 0.35, 0), "wood", segments=12, rot=(0, 0, PI / 2))
    )
    return parts


def _chair(width: float, depth: float, height: float, seat_h: float) -> list[dict]:
    """通用靠背椅：4 腿 + 座板 + 靠背框 + 两根竖挡。"""

    seat_t = 0.045
    parts: list[dict] = []
    parts += legs4("leg", width, depth, seat_h, inset=0.045, radius=0.022, material="wood")
    parts.append(box("seat", (width, seat_t, depth), (0, seat_h - seat_t / 2, 0), "wood"))
    back_h = max(height - seat_h, 0.15)
    parts.append(
        box("back_rail", (width, 0.09, 0.04), (0, height - 0.045, -depth / 2 + 0.06), "wood")
    )
    for index, sx in enumerate((-1, 1)):
        parts.append(
            box(
                f"back_post_{index}",
                (0.04, back_h, 0.04),
                (sx * (width / 2 - 0.045), seat_h + back_h / 2, -depth / 2 + 0.06),
                "wood",
            )
        )
    parts.append(
        box("back_panel", (width - 0.13, back_h * 0.5, 0.02), (0, seat_h + back_h * 0.55, -depth / 2 + 0.06), "wood")
    )
    return parts


@item(
    "dining_chair",
    "餐椅",
    "furniture",
    tags=("餐椅", "椅子", "dining", "chair"),
    footprint=(0.45, 0.90, 0.50),
    source_item="dining-chair",
)
def build_dining_chair() -> list[dict]:
    return _chair(0.45, 0.50, 0.90, 0.44)


@item(
    "office_chair",
    "办公椅",
    "furniture",
    tags=("办公椅", "转椅", "office", "chair"),
    footprint=(0.62, 1.08, 0.62),
    source_item="office-chair",
)
def build_office_chair() -> list[dict]:
    """五星脚 + 气杆 + 座板 + 靠背：五个支脚用矩形截面扫掠。"""

    parts: list[dict] = []
    for index in range(5):
        angle = 2 * PI * index / 5
        import math

        tip = (0.30 * math.cos(angle), 0.055, 0.30 * math.sin(angle))
        parts.append(
            sweep(
                f"foot_{index}",
                [[-0.022, -0.022], [0.022, -0.022], [0.022, 0.022], [-0.022, 0.022]],
                [(0, 0.11, 0), tip],
                "metal",
                closed=True,
                caps=True,
            )
        )
        parts.append(cyl(f"caster_{index}", 0.028, 0.055, (tip[0], 0.028, tip[2]), "metal", segments=12))
    parts.append(cyl("gas_lift", 0.028, 0.34, (0, 0.11 + 0.17, 0), "metal", segments=16))
    parts.append(box("seat", (0.50, 0.08, 0.48), (0, 0.48, 0), "fabric"))
    parts.append(box("back", (0.46, 0.52, 0.06), (0, 0.78, -0.22), "fabric", rot=(0.10, 0, 0)))
    parts.append(box("armrest_l", (0.05, 0.04, 0.26), (-0.25, 0.60, 0.02), "metal"))
    parts.append(box("armrest_r", (0.05, 0.04, 0.26), (0.25, 0.60, 0.02), "metal"))
    return parts


@item(
    "stool_bar",
    "吧凳",
    "furniture",
    tags=("吧凳", "凳子", "stool"),
    footprint=(0.38, 1.00, 0.38),
    source_item="stool",
)
def build_stool() -> list[dict]:
    """圆座 + 四腿 + 踏圈。"""

    parts: list[dict] = []
    parts += legs4("leg", 0.34, 0.34, 0.72, inset=0.02, radius=0.020, material="wood")
    parts.append(cyl("top", 0.19, 0.06, (0, 0.75, 0), "wood", segments=24))
    parts.append(cyl("ring", 0.16, 0.02, (0, 0.26, 0), "metal", radius_top=0.17, segments=16))
    return parts


@item(
    "bentwood_chair", "曲木餐椅", "furniture",
    tags=("椅子", "餐椅", "曲木", "胡桃木", "chair", "dining"),
    extra_materials={
        "walnut": {"baseColor": [0.35, 0.17, 0.077], "surfaceFamily": "wood",
                   "roughness": 0.41, "metallic": 0, "albedo": 1, "lightingCondition": "D65_noon"},
        "ply_edge": {"baseColor": [0.51, 0.30, 0.13], "surfaceFamily": "wood",
                     "roughness": 0.53, "metallic": 0, "albedo": 1, "lightingCondition": "D65_noon"},
        "seatcloth": {"baseColor": [0.23, 0.32, 0.25], "materialClass": "fabric", "surfacePattern": "linen",
                      "roughness": 0.87, "metallic": 0, "albedo": 1, "lightingCondition": "D65_noon", "sheen": 0.28},
    },
)
def build_bentwood_chair() -> list[dict]:
    """弧形薄木靠背、锥形木腿和略退入座框的亚麻坐垫。"""
    parts = [
        box("seat_frame", (0.487, 0.041, 0.46), (0, 0.423, 0), "walnut", bevel=0.018),
        box("seat_pad", (0.452, 0.054, 0.428), (0, 0.458, 0.005), "seatcloth", bevel=0.025),
    ]
    for index, sign in enumerate((-1, 1)):
        for side, z in (("front", 0.17), ("rear", -0.166)):
            parts.append(cyl(f"leg_{index}_{side}", 0.014, 0.418, (sign * 0.174, 0.209, z),
                             "walnut", radius_top=0.024, segments=24))
        parts.append(
            box(f"back_upright_{index}", (0.038, 0.335, 0.041), (sign * 0.158, 0.579, -0.206),
                "walnut", rot=(-0.25, 0, 0), bevel=0.007)
        )

    # 水平截面保留 18 mm 实厚，越靠上两翼越外展，边缘略向身体方向收拢。
    sections = []
    for y, half_width, z, bend, thickness in (
        (0.672, 0.187, -0.238, 0.027, 0.012),
        (0.684, 0.204, -0.240, 0.034, 0.020),
        (0.737, 0.226, -0.253, 0.046, 0.020),
        (0.791, 0.235, -0.264, 0.051, 0.020),
        (0.841, 0.230, -0.275, 0.050, 0.020),
        (0.857, 0.211, -0.277, 0.043, 0.012),
    ):
        front = []
        rear = []
        for index in range(17):
            u = (index - 8) / 8
            x = round(half_width * u, 5)
            curve = z + bend * u**2
            front.append([x, round(curve + thickness / 2, 5)])
            rear.append([x, round(curve - thickness / 2, 5)])
        sections.append({"height": y, "profile": {"outer": [*front, *reversed(rear)]}})
    parts.append({"id": "curved_back", "type": "solid", "kind": "loft", "sections": sections,
                  "smoothAngle": 0.30, "material": "ply_edge"})
    return parts


@item(
    "cantilever_chair", "悬臂皮面椅", "furniture",
    tags=("椅子", "悬臂椅", "皮面", "chair", "cantilever"),
    extra_materials={
        "steel_tube": {"baseColor": [0.52, 0.57, 0.60], "surfaceFamily": "metal", "surfacePattern": "brushed",
                       "roughness": 0.26, "metallic": 0.86, "albedo": 1, "lightingCondition": "D65_noon"},
        "cognac": {"baseColor": [0.43, 0.19, 0.088], "materialClass": "clearcoat", "clearcoat": 0.14,
                   "clearcoatRoughness": 0.56, "roughness": 0.52, "metallic": 0, "albedo": 1,
                   "lightingCondition": "D65_noon"},
        "welt": {"baseColor": [0.24, 0.095, 0.045], "roughness": 0.68, "metallic": 0,
                 "albedo": 1, "lightingCondition": "D65_noon"},
    },
)
def build_cantilever_chair() -> list[dict]:
    """两条连续弯钢管从底部支起坐面，皮垫边缘露出细滚边。"""
    parts = []
    path_yz = [
        (0.022, -0.225), (0.022, 0.158), (0.028, 0.188), (0.046, 0.211),
        (0.074, 0.225), (0.102, 0.229), (0.342, 0.208), (0.385, 0.196),
        (0.405, 0.174), (0.414, 0.142), (0.414, -0.163),
        (0.426, -0.196), (0.451, -0.215), (0.484, -0.223), (0.830, -0.275),
    ]
    for index, x in enumerate((-0.217, 0.217)):
        parts.append(sweep(f"cantilever_{index}", ring_profile(0.014, 24),
                           [(x, y, z) for y, z in path_yz], "steel_tube"))
        for end, z in (("front", 0.147), ("rear", -0.187)):
            parts.append(box(f"glide_{index}_{end}", (0.033, 0.012, 0.038), (x, 0.006, z), "screen", bevel=0.004))
    parts.extend([
        box("seat_welt", (0.470, 0.029, 0.432), (0, 0.432, -0.005), "welt", bevel=0.013),
        box("seat_pad", (0.468, 0.064, 0.430), (0, 0.458, -0.005), "cognac", bevel=0.030),
        box("back_welt", (0.475, 0.317, 0.047), (0, 0.709, -0.239), "welt", rot=(-0.15, 0, 0), bevel=0.021),
        box("back_pad", (0.469, 0.311, 0.072), (0, 0.712, -0.214), "cognac", rot=(-0.15, 0, 0), bevel=0.034),
    ])
    return parts


@item(
    "linen_sectional_sofa", "亚麻转角沙发", "furniture",
    tags=("沙发", "转角沙发", "贵妃位", "亚麻", "sofa", "sectional"),
    extra_materials={
        "linen_body": {"baseColor": [0.56, 0.47, 0.36], "materialClass": "fabric", "surfacePattern": "linen",
                       "roughness": 0.87, "metallic": 0, "albedo": 1, "lightingCondition": "D65_noon", "sheen": 0.31},
        "linen_seat": {"baseColor": [0.72, 0.64, 0.52], "materialClass": "fabric", "surfacePattern": "linen",
                       "roughness": 0.89, "metallic": 0, "albedo": 1, "lightingCondition": "D65_noon", "sheen": 0.29},
        "olive_pillow": {"baseColor": [0.28, 0.32, 0.17], "materialClass": "fabric", "surfacePattern": "linen",
                         "roughness": 0.88, "metallic": 0, "albedo": 1, "lightingCondition": "D65_noon", "sheen": 0.25},
    },
)
def build_linen_sectional_sofa() -> list[dict]:
    parts = []
    seat_center_z = -0.361
    for index, (x, depth) in enumerate(((-0.87, 0.98), (0, 0.98), (0.87, 1.73))):
        center_z = seat_center_z + (depth - 0.98) / 2
        parts.extend([
            box(f"plinth_{index}", (0.756, 0.071, depth - 0.15), (x, 0.0355, center_z), "wood", bevel=0.013),
            box(f"base_{index}", (0.865, 0.24, depth), (x, 0.185, center_z), "linen_body", bevel=0.056),
            box(f"seat_{index}", (0.85, 0.14, depth - 0.14), (x, 0.374, center_z + 0.049),
                "linen_seat", bevel=0.062),
            box(f"back_{index}", (0.862, 0.57, 0.175), (x, 0.531, seat_center_z - 0.408), "linen_body",
                rot=(-0.08, 0, 0), bevel=0.065),
            box(f"back_pad_{index}", (0.83, 0.415, 0.161), (x, 0.607, seat_center_z - 0.27), "linen_seat",
                rot=(-0.17, 0, 0), bevel=0.073),
        ])
    for index, x in enumerate((-1.278, 1.278)):
        parts.append(box(f"arm_{index}", (0.205, 0.38, 0.86), (x, 0.423, seat_center_z - 0.047), "linen_body", bevel=0.069))
    parts.append(box("pillow", (0.385, 0.38, 0.132), (-0.98, 0.622, seat_center_z - 0.159),
                     "olive_pillow", rot=(-0.23, -0.18, 0.17), bevel=0.062))
    return parts


@item(
    "leather_frame_sofa", "木框皮面沙发", "furniture",
    tags=("沙发", "双人沙发", "胡桃木", "皮面", "sofa"),
    extra_materials={
        "walnut_frame": {"baseColor": [0.25, 0.12, 0.056], "surfaceFamily": "wood", "roughness": 0.43,
                         "metallic": 0, "albedo": 1, "lightingCondition": "D65_noon"},
        "saddle": {"baseColor": [0.43, 0.216, 0.108], "materialClass": "clearcoat", "clearcoat": 0.13,
                   "clearcoatRoughness": 0.52, "roughness": 0.54, "metallic": 0, "albedo": 1, "lightingCondition": "D65_noon"},
        "welt": {"baseColor": [0.21, 0.087, 0.040], "roughness": 0.63, "metallic": 0, "albedo": 1,
                 "lightingCondition": "D65_noon"},
    },
)
def build_leather_frame_sofa() -> list[dict]:
    parts = [
        box("deck", (1.78, 0.068, 0.745), (0, 0.291, 0.005), "walnut_frame", bevel=0.012),
        box("back_crossrail", (1.80, 0.094, 0.059), (0, 0.629, -0.336), "walnut_frame", bevel=0.012),
    ]
    for index, sign in enumerate((-1, 1)):
        for end, z in (("front", 0.30), ("rear", -0.344)):
            parts.append(box(f"leg_{index}_{end}", (0.063, 0.57, 0.063), (sign * 0.883, 0.285, z),
                             "walnut_frame", bevel=0.008))
        parts.extend([
            box(f"arm_{index}", (0.106, 0.062, 0.792), (sign * 0.883, 0.572, -0.017), "walnut_frame", bevel=0.023),
            box(f"seat_seam_{index}", (0.817, 0.023, 0.651), (sign * 0.416, 0.346, 0.034), "welt", bevel=0.011),
            box(f"seat_{index}", (0.818, 0.142, 0.65), (sign * 0.416, 0.406, 0.035), "saddle", bevel=0.064),
            box(f"back_{index}", (0.818, 0.412, 0.155), (sign * 0.416, 0.601, -0.263), "saddle",
                rot=(-0.16, 0, 0), bevel=0.065),
        ])
    return parts
