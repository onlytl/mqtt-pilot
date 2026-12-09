## Install and connect {#quickstart}

**1. Install MQTT Pilot.** On the [download page](../download/), choose the package for your computer’s operating system and processor. Not sure which one to pick? See [which installer to choose](../faq/#install).

**2. Start a test broker.** If you already have a test broker, use its connection settings. Otherwise, [install Mosquitto 2.x](https://mosquitto.org/download/) and run this in a terminal:

```sh
mosquitto -p 1883 -v
```

Run it without a configuration file. [This Mosquitto mode](https://mosquitto.org/documentation/migrating-to-2-0/#listener-without-configuration) allows password-free connections only from the same computer. Keep the terminal open while testing. If port 1883 is already in use, use 18883 in both the command and the connection settings.

**3. Connect and subscribe.** Create a connection named **Local test**. For the Mosquitto command above, choose protocol `mqtt://`, host `127.0.0.1`, port `1883`, MQTT version **5.0**, and authentication **None**. Select **Test Connection**, save, then connect. Add and enable the subscription `demo/#`; leave **No Local** off for this test.

**4. Publish and check.** Open the publisher. Set the topic to `demo/telemetry`, choose JSON, and publish the payload below with QoS **0** and Retain off.

```json
{"deviceId":"demo-01","temperature":24.8,"humidity":51,"online":true}
```

**What you should see:** The message list shows one **Published** record and one **Received** record for `demo/telemetry`. Expand the received record to confirm it contains `"temperature":24.8`.

**If it doesn’t work:** If the connection test fails, check that Mosquitto is running and that the host and port match. If you only see the published record, check that `demo/#` is enabled, **No Local** is off, and the message list isn’t filtered. See the [FAQ](../faq/#no-messages) for more help. For a remote broker, continue to [TLS and WebSocket settings](#connections).

## Connections and subscriptions {#connections}

- Use `mqtt://` for MQTT over TCP or `mqtts://` for MQTT over TLS. For `ws://` and `wss://`, use a broker’s WebSocket listener and its exact path, for example `wss://broker.example.invalid/mqtt` with the host and path replaced by your test broker’s settings. A WebSocket endpoint is not the same as a plain MQTT listener.
- For TLS, keep server certificate validation on. Load the broker’s CA if it uses a private CA. If the broker requires mutual TLS, add the client certificate and its matching private key. The address should match a hostname listed on the server certificate.
- Configure protocol version, keep-alive, connection timeout, automatic reconnect and Last Will by connection. MQTT 5.0 has Clean Start and Session Expiry; MQTT 3.1.1 uses Clean Session.
- Create folders for connections and subscriptions; use aliases and color tags to keep similar topic filters distinct. In subscription filters, `+` matches one level and `#` matches the remaining levels. The publish topic must be a concrete topic, not a filter.

## Inspect messages {#messages}

- In the message toolbar, narrow the stream by direction, time range, text, regular expression or JSONPath. For the quickstart payload, use `$.temperature` in JSONPath mode to find messages that contain that field. Export the filtered results as JSON or CSV. Review exported payloads before sharing.
- Expand a message to inspect its payload. Compare its JSON fields with the preceding message on the same topic or with a pinned baseline. To see a trend, send several messages with different numeric values on the same topic, then open the time-series chart and select a field such as `temperature`.
- The **Topic Tree** reflects messages the client has already seen, not all topics on the broker. Select a leaf to inspect the most recent payload, MQTT 5.0 properties and message history for that topic.
- The broker metrics panel subscribes to `$SYS/#`. If it stays empty, check that the broker publishes those topics and your connection has permission to subscribe.

## Publishing and shared templates {#publishing}

The publisher validates JSON and also accepts plain text. Set QoS 0, 1 or 2 and choose whether to retain the message. MQTT 5.0 additionally supports properties including Message Expiry, Response Topic, Correlation Data, User Properties and Topic Alias.

Save a reusable topic and payload in the global template library. The same template can be used on different connections and imported or exported as JSON. Always check the active connection before loading and running a template.

For a short scheduled test, publish to `demo/telemetry`, choose an interval of **2,000 ms** and a count of **5**, and start the schedule with the template below. The first message is sent immediately; subsequent ones wait for the configured interval. A count of `0` runs continuously until stopped, disconnected or interrupted by a publish error. Use a finite count while testing.

```text
{"deviceId":"demo-01","seq":{{seq}},"temperature":{{randomInt(22,27)}},"at":"{{isoTime}}"}
```

## Automation and device simulation {#automation}

### Auto-reply and alerts

Open **Automation & Simulator** in the message toolbar and add an automatic reply on your test connection. Set its trigger filter to `demo/cmd/ping`, the reply topic to `demo/reply/ping`, and the payload to `{"ok":true}`. For this fixed-topic example, disable the option to use the incoming MQTT 5.0 Response Topic. Keep a subscription to `demo/#`, then publish `{"requestId":"demo-001"}` to `demo/cmd/ping`. The broker sends the request back to the matching subscription; the rule can then publish the reply. Keep request and reply topics distinct so a reply cannot match its own trigger.

Rules may be scoped to a connection or applied globally. In addition to the topic filter, you can match text, a regular expression or a JSON field. Set a cooldown if repeated messages should not trigger repeated actions. Alerts use matching conditions too: create a separate alert rule for a topic such as `demo/alerts/#`, send a test message that satisfies its condition, and check the trigger log for the result.

### Simulate multiple clients

Keep the host connection pointed at your test broker and switch to the simulator. Start with **3 clients**, the ID prefix `demo-device-`, a **3,000 ms** publish interval, a count of **5 per device**, and a short startup stagger such as **500 ms**. Under the `demo/#` subscription, you should see messages on separate device topics. Check online clients, published messages and errors before raising the load, and stop the run when done.

Topic template:

```text
demo/devices/{{deviceId}}/telemetry
```

Payload template:

```text
{"deviceId":"{{deviceId}}","seq":{{seq}},"temperature":{{randomInt(22,27)}}}
```

## Backups and restore {#backups}

- In **Settings → Data**, import or export workspace JSON or create a local snapshot. Scheduled local snapshots use retention limits by count and total size.
- Before restoring, create a fresh snapshot. Choose merge to keep the current workspace and add backed-up data, or replace to restore the snapshot as the workspace. **Replacing clears current local message history**. Export important messages separately before replacing.
- In **Settings → Cloud Sync**, configure WebDAV or S3-compatible storage, test the connection, and manage uploads and restores from the remote snapshots.
- Treat workspace exports and snapshots as private: they can contain broker credentials. Do not attach them, private keys, or unsanitized logs to public issues. Keep backups in a location you control.

## Updates and support {#support}

Open **Settings → About** to view the installed version, bundled changelog or check for updates.

- **Connection test fails:** Check the protocol, port, host, and credentials. For TLS, check the trust chain, the certificate’s hostnames and the validity period. For WebSockets, check the listener and path.
- **Connected but no messages:** Check that the subscription is enabled, the topic matches, and the broker permits both publish and subscribe. Clear any stream filters. When testing with the same client, check MQTT 5.0 No Local.
- **No automatic reply:** Confirm the rule is enabled and applies to this connection. The app must receive a message that matches the rule’s topic and payload conditions; check cooldown, trigger log and permission to publish to the reply topic.

[Open a GitHub issue](https://github.com/onlytl/mqtt-pilot/issues) with your OS, app version, steps to reproduce and the expected and actual behavior. Remove credentials, certificates and identifying payloads from anything you share.
