---
trigger: always_on
description: 本项目强制规则：生成、新增或导出任何树木、植被或农场作物必须默认携带并验证生长动画效果（Q弹连续生长 / 农场六阶段自然发育+MG多动画栈+三通道雕刻PBR）。
---

# 植物与农场作物强制生长动画规则

在本项目（`foliage-mass-prototype` / Vegetation Studio）中，无论是通过源码新增/修改生成器与预设，还是通过工作台 / `vegetation-studio` MCP 工具生成与导出资产，**任何树木、灌木、花草、藤蔓、水底植物、粘土植物或农场作物都必须默认携带生长动画效果**：

1. **树木 / 灌木 / 藤蔓 / 水底植物 / 粘土植物 / 画线造树 / AI 树 / 场景群落**：
   - 默认启用 **Q 弹连续生长动画**（`preset: 'bouncy-build'`，`12` 个相对形态键 + `Root` 单骨骼蒙皮）：
     - 木本骨架/茎秆走拓扑因果推进 `SpineWoodBinding` 或自适应逐环扫掠 `TubeSweepBinding`（零悬浮断枝、藤蔓紧贴宿主零缩弦穿模、粘土树干平滑拔高）；
     - 叶片/花果/粘土云团走 `ComponentPopBinding`（校准 `<1%` 弹性过冲、黄金角 `137.5°` 级联、3D Rodrigues 顶点与法线同步旋转、每帧 `0` 字节分配）。
2. **农场阶段作物（`kind === 'crop'`）**：
   - 默认启用 **六阶段自然植物学发育 + 五层 Q 弹 MG 节奏 +《桃花岛》级 1024×1024 三通道雕刻 PBR 多动画栈**（`preset: 'farm-stages'` + `stageExportMode: 'multi-clip'`）：
     - 单文件默认（`mode: 'merged'`）内嵌成熟态（Stage 4）`SkeletalMesh` + `Root` 与每颗果实独立子骨骼 `Bone_Fruit_01..0N`（果蒂轴心，供引擎单骨骼隐藏/缩放采摘）+ `30` 个共享形态键 + `6` 段命名动画栈（`01_Sprout`..`06_FullLifecycle`）+ `Root` 浮点曲线（`Stage`/`Ripeness`/`Wither`）；`mode: 'separate'` 自动拆分为 `Crop_Body + Fruit_01..0N` 独立子网格，`stageExportMode: 'picked-fruit'` 一键导出原点接地成熟单果掉落物；
     - 严格遵守：**下胚轴锁定漂移 `< 1.5 mm`**、**子叶老化脱落**、**单曲面移动 UV 分界 $F_s(u,v)$ 原位枯黄卷垂零缩回**、**干净 `y = 0` 根颈接地（攀援蔬菜 Stage 2 Q 弹扎入杉木桩）**、**直接输出解析光滑毛绒法线（禁止 `computeVertexNormals()`）**。
3. **强制验收与导出默认行为**：
   - `tree_export_glb`、`scene_export_glb`、`clay_export_glb`、全工作台导出弹窗 `#glb-opt-growth` 及代码级 `exportAnimatedPlantGlb` 均已默认开启生长动画导出；非经用户显式要求静态网格，**严禁**关闭生长动画交付静态死态植物。
   - 新增任何预设或物种必须通过 `createPlantGrowthRig` / `tree_growth_control({ action: 'probe' })` 校验（`nanCount === 0`、`restMaxResidual === 0`）并通过 `tests/growth.test.ts` 全预设契约测试。
   - 新增或修改任何农场作物（`kind === 'crop'`）必须接入 `src/tree/crop-architecture.ts` 七大植物学体制（`CROP_BAUPLANS` + `resolveStylizedLeafBudget` + `planRosetteLeafMosaic` + `relaxCropSpatialLayout` + `applyCropSpatialColorHierarchy`），并通过 `auditCropSpatialQuality` 空间美学门禁（`severeCollisionPairs === 0`、充足顶视负空间留白、3D 高度错落分层、3/4 英雄视窗挂果无遮挡、零小叶悬空断离、圆瓣花 12 顶点风车叠压零菱形折纸感）。
   - 完整算法细节见 [`docs/growth-animation-algorithm.md`](../../docs/growth-animation-algorithm.md)。
