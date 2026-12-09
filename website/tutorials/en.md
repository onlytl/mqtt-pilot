## Send five messages on a schedule {#scheduled-publish}

Use a local or isolated test broker and an active connection. See [Install and connect](../docs/#quickstart) if you have not sent your first message yet.

1. Subscribe to `tutorial/schedule/#`. If using the same MQTT 5.0 client to publish and receive, leave **No Local** off.
2. Open the publisher. Set the topic to `tutorial/schedule/telemetry`, QoS to **0**, and Retain to **off**. Paste the payload template below, including the double braces.
3. Open the scheduled publishing controls. Set **2,000 ms** and **5 messages**, then start. Watch the publish counter and the message list.

```text
{"deviceId":"sample-01","seq":{{seq}},"temperature":{{randomInt(22,27)}},"at":"{{isoTime}}"}
```

**Expected:** The first publish is immediate, then four more follow at roughly two-second intervals. Five outgoing records show sequence numbers **1 through 5**, an ISO timestamp and temperatures between **22 and 27**. With a matching subscription, the broker sends a received copy of each message back to you. Filter by **Published** to count just the five outbound records. The schedule ends on its own.

[Download the schedule example JSON](../assets/examples/scheduled-publish.json). This is a reference recipe, not a workspace import. Open it in a text editor and copy the field values into the publisher.

## Reply automatically to a test request {#request-auto-reply}

Use a test broker. This example uses an incoming message to trigger a rule; it does not reply to a publishing draft or to a message that never reaches the subscription.

1. Subscribe to `tutorial/reply/#` with **No Local** off for this same-client test.
2. Open **Automation & Simulator → Rules**. Create and enable an **automatic reply** rule for the current connection. Set the trigger filter to `tutorial/reply/request`, match any payload, and set the reply topic to `tutorial/reply/response`. Disable the option to use the incoming MQTT 5.0 Response Topic for this fixed-topic example. Set the reply QoS to **0** and leave Retain off.
3. Fill the rule’s reply payload with `{"ok":true,"requestId":"test-001"}`. In the publisher, send this request to `tutorial/reply/request` with QoS 0 and Retain off:

```json
{"requestId":"test-001","action":"ping"}
```

**Expected:** The app receives the request from the broker, then publishes `{"ok":true,"requestId":"test-001"}` to `tutorial/reply/response`. The response also appears as a received record because this subscription matches both topics. The **Logs** tab shows a successful trigger. Sending a message to `tutorial/reply/other` should not trigger this rule. Keep the request and response topics distinct so the reply cannot trigger itself. Disable the rule after testing.

[Download the request and reply example JSON](../assets/examples/request-auto-reply.json). This is not a rule or workspace import. Use its `requestPayload` and `replyPayload` objects in their respective editors.

## Run three simulated clients {#batch-simulation}

Use only a broker you control or an authorized test broker. Simulated clients make real connections to the configured broker. Do not run this on a production connection.

1. Connect the app to the test broker and subscribe to `tutorial/sim/+/telemetry`.
2. Open **Automation & Simulator → Simulator**. Set **3 devices**, the client ID prefix `tutorial-sim-`, an interval of **2,000 ms**, **4 messages per device**, and a total startup ramp-up of **1,000 ms**. Set QoS **0** and Retain **off**. Use a different prefix if one of those client IDs is already in use.
3. Enter the topic template and payload template below and start the simulation. Check the simulator’s published and error counters, then open **Topic Tree** to inspect the resulting topics.

```text
tutorial/sim/{{deviceId}}/telemetry
```

```text
{"deviceId":"{{deviceId}}","seq":{{seq}},"humidity":{{randomInt(45,55)}}}
```

**Expected:** The three device IDs end in **001**, **002** and **003**, with a separate topic for each. In a healthy test run the simulator publishes **12 messages**, four per client, with `seq` from **1 to 4** independently for each device. The error count should stay at zero. The simulator disconnects the clients when they finish. If any counter is lower than expected, check the broker’s connection and publish permissions, client ID collisions and message filters.

[Download the simulator example JSON](../assets/examples/batch-simulation.json). This is a reference recipe, not a workspace import. Paste the values into the simulator; the example includes no credentials or broker address.
