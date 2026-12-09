## 定时发送五条消息 {#scheduled-publish}

选择本机或隔离的测试 Broker，连接成功后再开始。如果还没发过消息，可先看[首次收发步骤](../docs/#quickstart)。

1. 订阅 `tutorial/schedule/#`。用同一 MQTT 5.0 客户端收发时，不要开启 **No Local**。
2. 打开发布区。主题填 `tutorial/schedule/telemetry`，QoS 选 **0**，关闭 Retain。把下面的载荷模板粘贴进去，保留双花括号。
3. 打开定时发布设置，间隔填 **2,000 ms**，次数填 **5**，然后开始定时发送。观察发布计数与消息列表。

```text
{"deviceId":"sample-01","seq":{{seq}},"temperature":{{randomInt(22,27)}},"at":"{{isoTime}}"}
```

**预期结果：**第一条立即发出，之后约每两秒一条。五条发布记录的 `seq` 为 **1 到 5**，温度在 **22 到 27** 之间，并带有 ISO 格式的时间戳。订阅匹配时，Broker 也会把每条消息发回当前客户端。将方向筛选为「发布」即可单独核对五条出站记录；任务完成后自动停止。

[下载定时发送示例 JSON](../assets/examples/scheduled-publish.json)。这是参数参考，不是工作区导入文件；打开后把各字段的值填入发布区。

## 收到请求后自动回复 {#request-auto-reply}

请用测试 Broker。本例的触发条件是订阅**实际收到**请求，只有发布草稿或请求没到达订阅时，都不会触发规则。

1. 订阅 `tutorial/reply/#`。同一客户端收发测试时，保持 **No Local** 关闭。
2. 打开**自动化与仿真 → 规则**，新建并启用一条仅对当前连接生效的自动应答规则。触发主题填 `tutorial/reply/request`，匹配任意载荷，回复主题填 `tutorial/reply/response`。本例用固定回复主题，关闭优先使用 MQTT 5.0 Response Topic 的选项。回复 QoS 选 **0**，保持 Retain 关闭。
3. 回复载荷填 `{"ok":true,"requestId":"test-001"}`。在发布区使用 QoS 0、关闭 Retain，向 `tutorial/reply/request` 发布下面的请求：

```json
{"requestId":"test-001","action":"ping"}
```

**预期结果：**客户端收到 Broker 发回的请求后，向 `tutorial/reply/response` 发布 `{"ok":true,"requestId":"test-001"}`。当前订阅也匹配回复主题，因此列表中还会多一条收到的回复。「触发日志」会记录成功结果。另向 `tutorial/reply/other` 发布消息，应当不会触发这条规则。请求和回复使用不同主题，避免回复再次命中自己的触发条件。测试结束后可关闭该规则。

[下载请求与回复示例 JSON](../assets/examples/request-auto-reply.json)。这不是规则或工作区导入文件，分别取出 `requestPayload` 和 `replyPayload` 的内容，填到对应编辑框即可。

## 批量模拟三台设备 {#batch-simulation}

仅在自己控制或有授权的测试 Broker 上运行。模拟客户端会向所选 Broker 建立真实连接，不要在生产连接上做这个练习。

1. 连接测试 Broker，订阅 `tutorial/sim/+/telemetry`。
2. 打开**自动化与仿真 → 多设备模拟**。设备并发数填 **3**，客户端 ID 前缀填 `tutorial-sim-`，发送间隔填 **2,000 ms**，每台发送 **4 条**，错峰启动填 **1,000 ms**；QoS 选 **0**，关闭 Retain。如果这些客户端 ID 已被占用，先改用别的前缀。
3. 填入下面两段主题和载荷模板后启动。先看发送数和错误数，再在**主题拓扑树**中查看实际收到的主题。

```text
tutorial/sim/{{deviceId}}/telemetry
```

```text
{"deviceId":"{{deviceId}}","seq":{{seq}},"humidity":{{randomInt(45,55)}}}
```

**预期结果：**三台设备的 ID 分别以 **001**、**002**、**003** 结尾，每台各有一个主题。测试正常时，模拟器总共发送 **12 条**，每台四条，各自的 `seq` 从 **1 到 4**，错误数为零。达到发送上限后，各模拟客户端会断开连接。如果计数不足，检查 Broker 的连接与发布权限、客户端 ID 是否重复，以及消息筛选条件。

[下载多设备模拟示例 JSON](../assets/examples/batch-simulation.json)。这是参数参考，不是工作区导入文件；将字段的值填入面板即可，示例不包含任何凭据或 Broker 地址。
