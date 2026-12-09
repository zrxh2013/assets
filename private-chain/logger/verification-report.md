# Logger 合约部署与事件读取验证报告

**验证对象**：`Logger.sol`（`event Log(address indexed sender, string data)` + `log(string)`）
**验证网络**：本地 TRON 私链（java-tron GreatVoyage-v4.7.5）
**验证日期**：2026-12-10
**结论**：✅ 全部通过，含节点重启后的持久化验证

---

## 一、合约与编译

| 项目 | 结果 |
|------|------|
| 源文件 | `logger/Logger.sol` |
| 编译器 | solc 0.8.21（optimizer 开启，runs=200） |
| 字节码 | 374 字节 |
| ABI 条目 | 2（1 事件 + 1 函数） |
| 事件定义 | `Log(address indexed sender, string data)` |
| 函数定义 | `log(string data)` nonpayable |

---

## 二、链上执行记录

| 项目 | 值 |
|------|-----|
| 部署者 / 调用者 | `TFuRdgLbf87XbDVnoThfCzk4jkxnwsYg1t`（创世账户） |
| **合约地址** | `TSD23XSBLN685izkmbdkvXSLXnhiCDvcLv` |
| 合约 hex | `41b21eb06d453dddc58c5bb8c77072e77ef335aa60` |
| 部署 txID | `6ca5aebb8a9371ca5ee0d749ca529e23742f66414987f4e12b756354980c9590` |
| 部署区块 | #4 |
| 部署消耗 | 69,109 energy，6.9109 TRX |
| 调用 txID | `c10f08ce7e2ff12802470504663758ea08ebe436c7bdf998377e4b4e0f7e3a78` |
| 调用区块 | #7 |
| 调用消耗 | 3,515 energy，0.3515 TRX |

写入的事件内容：

```json
{"type":"LOGGER_TEST","v":1,"msg":"事件读取验证","sha256":"0xabababababababababababababababababababababababababababababababab","ts":1796838570}
```

---

## 三、事件读取四项校验

| # | 校验项 | 实测结果 | 结论 |
|---|--------|----------|------|
| 1 | 收据 `log.address` 归属本合约 | `b21eb06d453dddc58c5bb8c77072e77ef335aa60` | ✅ 匹配 |
| 2 | `topics[0]` = 事件签名哈希 | `0738f4da267a110d810e6e89fc59e46be6de0c37b1d5cd559b267dc3688e74e0` | ✅ 与 `keccak256("Log(address,string)")` 一致 |
| 3 | `topics[1]` 还原 indexed sender | `TFuRdgLbf87XbDVnoThfCzk4jkxnwsYg1t` | ✅ 等于实际调用方 |
| 4 | `data` 段 ABI 解码还原原文 | 与写入 JSON 逐字一致 | ✅ 一致 |

**关键技术细节**：TRON 交易收据中的 `log.address` 是 **20 字节裸地址（40 hex），不含 `41` 前缀**，与 `contract_address` 字段（含 `41` 前缀）比对时必须先去前缀，否则误判为不匹配。

Solidity 节点（18091）复查：`receipt.result = SUCCESS`，log 条数 1，energy_usage_total 3515，与 FullNode 一致。

---

## 四、持久化验证（节点重启）

| 步骤 | 结果 |
|------|------|
| 停止节点进程 | 完成 |
| 重新启动同一数据目录 | 完成，端口 18090 / 18091 恢复监听 |
| 读取重启前写入的交易 `c10f08ce...` | ✅ HTTP 200 |
| 区块号 | #7（保持原值） |
| log 条数 | 1 |
| topic0 | 与重启前完全一致 |
| data 解码 | 与重启前逐字一致 |

**结论**：事件数据落盘于 `output-directory`，节点重启不丢失，可随时按 txID 复查。

---

## 五、过程中修复的环境问题

| 问题 | 处理 |
|------|------|
| `start.sh` 的 `JAVA8_HOME` 指向不存在的 `temurin-8.0.502+7` | 改为实际安装的 `temurin-8.0.504+1` |
| `FullNode.jar` 缺失 | 下载 GreatVoyage-v4.7.5（136 MB） |
| `nohup &` 启动的节点随 shell 退出被回收 | 改用托管后台任务运行 |
| TronWeb 6.x 请求返回 405 | fullNode(18090) / solidityNode(18091) / eventServer 分开配置 |
| 密钥文件 address 与 privateKey 不匹配 | 以私钥推导地址为准：`TXAs6fY3edGtfvXxnTCJHXj6XTcHnt9aBz` |

---

## 六、风险与限制（必须知悉）

1. **沙箱重置会清空链数据**。本次验证中工作区被重置一次，`output-directory` 回到初始状态、区块高度归零、下载的 jar 与 node_modules 丢失，历史合约与事件不可恢复。私链数据不具备长期存证效力。
2. **后台任务有约 10 分钟时限**，节点到点会被回收，再次验证需重启。
3. **私链数据外部不可查**。TronScan / TronGrid 公网无法访问本私链的 txID 与合约地址。
4. **该合约无写入权限控制**，任何地址均可调用 `log()` 写入任意内容，不能作为"仅授权方可存证"的依据。

---

## 七、Nile 测试网待办

Nile 部署脚本已就绪，仅缺测试币：

```bash
NETWORK=nile node logger/deploy-and-test.js
```

水龙头 `https://nileex.io/join/getJoinPage` 的领取接口为 `POST /join/getTestCoin`，参数为 `accountAddress` + `turnstileResponse`，**含 Cloudflare Turnstile 人机验证，无法自动化**，需人工在可联网浏览器中领取至 `TXAs6fY3edGtfvXxnTCJHXj6XTcHnt9aBz`（≥50 TRX）。

Nile 部署成功后可额外验证 TronGrid 公网事件 API：

```
GET https://nile.trongrid.io/v1/contracts/{合约地址}/events?event_name=Log
```

这是私链无法提供的"公网可查询"环节。

---

## 八、复现方式

```bash
# 1. 启动节点（Java 8）
$JAVA8_HOME/bin/java -jar tron-node/FullNode.jar -c tron-node/config.conf --witness

# 2. 部署并验证
cd /workspace/private-chain
NETWORK=private node logger/deploy-and-test.js
```

结果自动写入 `logger/logger-private-result.json`，含四项校验布尔值与解码后的原文。
