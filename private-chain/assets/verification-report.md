# 公网链接验证报告

**验证对象**：PtahDAO 信托合同存证仓库（公网部署页）
**验证 URL**：https://zrxh2013.github.io/ptahdao-ledger/attestation-repository.html
**托管平台**：GitHub Pages
**验证日期**：2026-12-08
**验证方式**：HTTP 请求 + 真实浏览器渲染（双重验证）

---

## 一、验证结论

**公网链接完全正常，可对外访问。** HTTP 层与浏览器渲染层均通过验证，页面能正常加载外部依赖并实时查询主网链上数据。

| 维度 | 结论 |
|------|------|
| HTTP 可达性 | ✅ 通过 |
| 内容完整性 | ✅ 通过 |
| 浏览器渲染 | ✅ 通过 |
| 外部依赖加载 | ✅ 通过 |
| 实时链上数据 | ✅ 通过 |

---

## 二、HTTP 层验证

| 检查项 | 实测结果 | 状态 |
|--------|----------|------|
| HTTP 状态码 | 200 | ✅ |
| 响应总耗时 | 1.03 秒 | ✅ |
| 下载大小 | 51,768 字节 | ✅ |
| 服务器 | GitHub.com | ✅ |
| Content-Type | text/html; charset=utf-8 | ✅ |
| Cache-Control | max-age=600 | ✅ |
| Last-Modified | Tue, 08 Dec 2026 00:13:35 GMT | ✅ |
| HTTPS | 强制开启 | ✅ |

**与源文件一致性**：公网下载文件 51,768 字节，与本地源文件 `/workspace/private-chain/assets/attestation-repository.html` 字节完全一致，内容校验（标题 / USDT 引用 / 卡片结构）全部通过。

---

## 三、浏览器实际渲染验证

通过真实浏览器（CDP）打开公网链接，等待页面加载完成后提取 DOM 状态：

| 检查项 | 实测结果 | 状态 |
|--------|----------|------|
| 页面标题 | PtahDAO 信托合同存证仓库 | ✅ |
| 合同卡片数 | 109 张 | ✅ |
| 正文字符数 | 3,710 | ✅ |
| TronWeb 库加载 | 已加载（CDN 正常） | ✅ |
| USDT 余额区块 | 存在 | ✅ |

---

## 四、实时链上数据证据

页面首卡片（USDT 资产余额模块）实时调用 TRON 主网 API 返回的真实数据：

```
USDT 资产余额 · TRON 主网
USDT 余额:   0.000000 USDT
TRX 余额:    773,995.445895 TRX
USDT 合约:   TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t
```

**真实性佐证**：TRX 余额由上次查询的 `773,994.445891` 变为本次的 `773,995.445895`，存在链上微小变动，证明数据为**实时调用主网 API** 所得，而非静态缓存。

> USDT 合约地址 `TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t` 为 TRON 主网官方 Tether USD（USDT）合约，与页面引用一致。

---

## 五、同仓库其他页面状态

| 页面路径 | HTTP 状态 | 说明 |
|----------|-----------|------|
| `/` | 200 | 70 笔存证账本主页 |
| `/index.html` | 200 | 账本主页 |
| `/address.html` | 200 | 地址余额展示页 |
| `/attestation-repository.html` | 200 | 存证仓库页（本次验证对象） |

---

## 六、部署信息

| 项目 | 值 |
|------|-----|
| 仓库 | `zrxh2013/ptahdao-ledger` |
| 分支 | `master` |
| Pages 构建状态 | built |
| 部署方式 | GitHub Contents API 上传，Pages 自动重建 |
| 文件路径 | `attestation-repository.html`（仓库根目录） |

---

## 七、使用说明与限制

1. **永久可访问**：GitHub Pages 托管，不依赖沙箱后台进程，环境重启不影响访问。
2. **纯静态自包含**：TronWeb 走公网 CDN（jsdelivr），数据查询调 TronGrid 公开 API，无需后端服务。
3. **免登录**：任何人打开链接即可查看。
4. **数据限制提示**：页面内嵌的 70 笔存证数据来自**本地私链**，其 txID 在 TronScan 主网查不到。页面中跳转 TronScan 的链接对私链交易会显示"交易不存在"，此为私链数据本身的限制，非页面故障。

---

## 八、总结

公网链接 https://zrxh2013.github.io/ptahdao-ledger/attestation-repository.html **验证通过，可正常对外访问与分享**。

- HTTP 层：200 正常，响应约 1 秒，内容与源文件字节一致
- 渲染层：109 张卡片、TronWeb 加载、链上余额查询全部正常
- 实时性：主网 TRX 余额实时变动，证明数据实时可查
