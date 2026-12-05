# TikTok 巴西站选品协同应用

## 设计方向

- 移动优先设计，大按钮、单手可操作
- 明亮简洁风格，商品卡片清晰展示关键信息
- 三态判定（要/弃/待定）用鲜明色彩区分：绿色=要，红色=弃，黄色=待定，灰色=未处理
- 电脑端同样可用，响应式布局

## 功能模块

### 后端模块
- `selection` 模块：批次管理、Excel 上传解析、商品查询、判定、进度统计、导出

### 前端页面
- 首页 `/`：批次列表 + 上传按钮
- 选品页 `/selection/:batchId`：商品卡片流 + 判定按钮 + 进度 + 跳转 + 导出

## 数据表

- `batches`：批次（文件名、地区 region、商品总数、状态、创建时间）
- `products`：商品（所属批次、22列字段、decision 判定状态、sort_index 排序）

## 判定状态

- `untouched`：未处理
- `keep`：要
- `discard`：弃
- `pending`：待定

## 双视图模式

- **逐个精选（默认）**：单列卡片流，底部固定操作栏，index 聚焦模式（currentIndex 驱动当前商品），判定后自动前进到下一个；手机端唯一模式
- **批量初筛**：仅宽屏（lg 及以上）显示，3-4 列网格卡片，多选勾选 + 批量加待定/批量弃 + 全选本页/清空选择
- 视图切换按钮仅宽屏可见，窄屏完全隐藏批量模式入口

## 关键设计决策

1. **无登录匿名使用**：RLS 允许 anon 角色读写所有数据，所有手机看到同一份实时数据
2. **商品链接提取 product id**：从 `https://www.tiktok.com/view/product/{id}?...` 中提取 id，构造 `https://shop.tiktok.com/view/product/{id}?source=agency&region=br`
3. **过滤规则**：类目以"保健"或"食品饮料"开头、或含"健康"的商品不入库；该规则仅对「郑和数据」格式生效，Kalodata 导出全量入库
4. **导入格式兼容**：
   - 工作表选择不取第一个 sheet，而是找表头含「商品名称/商品标题」且行数 > 1 的工作表（Kalodata 导出带 Intro 说明页）
   - 表头归一化：匹配前去掉末尾单位括号并去空格，`价格(¥)`/`成交金额(¥)` 可匹配到 `价格`/`成交金额`；归一化后重名的列不参与归一化匹配，避免 `售价` 与 `售价(BRL)` 互相误配
   - Kalodata 专用别名（检出 `Kalodata详情页链接`/`TikTok链接`/`日期范围+达人数量` 时启用）：`TikTok链接`→商品链接、`类目`、`销量`→总销量、`达人数量`、`成交金额`；同时从 `?id=` 提取商品 ID
   - 价格按币种展示：Kalodata 为 `¥` 存 `price` 且 `price_brl` 留空，前端 `formatPrice` 优先展示带货币符号的值；推荐分价格解析同时兼容 `R$` 与 `¥`
   - 类目分隔符统一为 ` - `（Kalodata 导出的 `>` 会转换）
4. **分页方式**：基于 sort_index 的偏移分页，支持跳转到指定商品序号
5. **进度实时性**：每次判定后刷新进度，操作后立即 fetchProgress
6. **手机端聚焦模式**：currentIndex 状态驱动当前商品，判定后自动前进，接近末尾自动加载下一页，底部操作栏始终对应正确商品
7. **批量判定接口**：单条 SQL UPDATE + inArray 批量更新，单次上限 500 个
8. **批次地区（只读，自动识别）**：`batches.region` 存 `br/mx/us/sea/other/mixed`（空 = 未标注），`batches.region_source` 记来源 `sheet/filename/price`；取值、中文标签与来源文案统一在 `shared/api.interface.ts`（`BATCH_REGIONS` / `BATCH_REGION_LABELS` / `BATCH_REGION_SOURCES` / `BATCH_REGION_SOURCE_LABELS` / `getBatchRegionLabel`）。判定逻辑集中在 `server/modules/selection/region-detect.ts`，顺序：① 表格「地区」列（别名：地区 / 国家/地区 / 站点 / 国家 / Country / Region）全表一致 → 该值；② 出现多种地区 → `mixed`（混合地区）；③ 无地区列 → 按文件名识别（BR/巴西/Brasil、MX/墨西哥/Mex/México、US/USA/美国、TH/VN/ID/PH/MY 及对应国名 → sea）；④ 均无 → 未标注。**地区不可手动修改**：无 PATCH 接口，`BatchRegionTag` 为静态只读标签（锁图标 + hover 提示来源），首页批次卡片与选品页顶部共用。导出文件名带地区前缀（`巴西_批次名_要.xlsx`），前端从响应 `Content-Disposition` 取文件名。
9. **排序（默认/推荐）**：单列视图与批量初筛视图都必须把排序模式透传到 `getProducts` 的 `sort` 参数（`recommend` 时带 `sort=recommend`，默认不带），排序切换时重置到第 1 页并回到顶部；卡片角标始终显示真实 `sortIndex`，推荐态额外在序号左侧显示评分角标
