# 17TRACK 查询导出扩展

Chrome / Edge 扩展：在 [t.17track.net](https://t.17track.net/en) 打开**右侧抽屉**，支持：

1. 粘贴多个追踪号，自动按每批最多 **40** 个分批查询，并实时显示进度  
2. 页面已有结果时，一键「导出当前页」  
3. 输出 **汇总** + **异常**（状态异常，或近 3 天无更新；已签收不因「无更新」进异常）

导出格式：

- Excel（`汇总` / `异常` 两个 sheet）  
- CSV（两个文件）  
- 抽屉内表格  
- 一键复制 Markdown / 纯文本  

## 安装（开发者模式）

1. 打开 Chrome 或 Edge  
2. 地址栏进入 `chrome://extensions` 或 `edge://extensions`  
3. 打开右上角 **开发者模式**  
4. 点击 **加载已解压的扩展程序**  
5. 选择本目录：`17track-export-ext`  

## 使用

1. 在扩展管理页对本扩展点 **重新加载**
2. 打开 [https://t.17track.net/en](https://t.17track.net/en)（或点击扩展后自动打开）
3. 点击工具栏扩展图标 → 弹出面板会尝试打开右侧抽屉；也可再点「打开右侧抽屉」
4. 在抽屉中：
   - **粘贴追踪号** → **开始查询并导出**（>40 自动分批，有进度）
   - 或 **导出当前页**
5. 查看汇总/异常，下载 Excel、CSV，或复制 Markdown/文本

## 异常规则

进入「异常」需满足任一：

- 状态为 Alert / Undelivered / Expired / Not found，或详情含 Package Exception / Canceled  
- 最近更新距今 ≥ 3 天（**Delivered** 除外）

## 说明

- 仅解析网页 DOM，不调用 17TRACK 付费 API  
- 站点改版可能导致解析失败，届时需更新 `lib/parse.js`  
- 本扩展不处理登录账号同步  

## 目录

```
manifest.json
background.js
content/drawer.js|css|content.js
lib/parse.js|classify.js|format.js|export.js
vendor/xlsx.mini.min.js
icons/
```
