## Install and connect {#quickstart}

Download a package for your platform and CPU architecture from [GitHub Releases](https://github.com/onlytl/mqtt-pilot/releases/latest). Windows has an installer and a portable ZIP, macOS has a DMG, and Linux has AppImage, DEB, and RPM packages.

1. Create a connection in the **Connections** sidebar. For a broker already running locally, use `mqtt://127.0.0.1:1883`. Enter the broker credentials if authentication is required.
2. Select **Test Connection** to check the endpoint and credentials, then save and connect.
3. Add a subscription with the filter `demo/#`. Publish the following JSON to `demo/telemetry` and confirm that the stream shows both the outgoing and incoming message.

```json
{"deviceId":"sensor-01","temperature":24.8,"online":true}
```

## Connections and subscriptions {#connections}

- Connect over `mqtt://`, `mqtts://`, `ws://`, or `wss://`. TLS supports a custom CA, client certificate, and private key. For WebSockets, use the path configured by your broker.
- Configure the protocol version, keep alive, connection timeout, reconnect interval, and Last Will by connection. MQTT 5.0 uses Clean Start and Session Expiry Interval. MQTT 3.1.1 uses Clean Session.
- Use folders to organize connections and subscriptions, and add aliases and color tags. Use `+` for one topic level and `#` for multiple levels in a subscription filter. Publish to a concrete topic.

## Inspect messages {#messages}

- Filter the stream by direction, time range, text, regular expression, or JSONPath. Export the filtered results as JSON or CSV.
- Open a message to inspect its payload. Compare fields against the previous message for that topic or a pinned baseline. Plot numeric JSON fields in a time-series chart to see changes over time.
- The **Topic Tree** groups messages seen by the client. Select a topic to inspect its latest payload, MQTT 5.0 properties, and recent history.
- The broker metrics panel subscribes to `$SYS/#`. If the panel stays empty, check whether the broker publishes system topics and whether your account can subscribe to them.

## Publishing and shared templates {#publishing}

- The publisher supports JSON validation, plain text, QoS 0/1/2, and Retain. For MQTT 5.0 you can set Message Expiry Interval, Response Topic, Correlation Data, User Properties, and Topic Alias.
- Save frequently used topics and payloads to the shared template library. Templates work across connections and can be imported and exported as JSON.
- Use variables such as `{{seq}}`, `{{isoTime}}`, and `{{randomInt(20,30)}}` in topics and payloads. Set a publish interval and count. A count of `0` publishes continuously until stopped or disconnected.

## Automation and device simulation {#automation}

Open **Automation & Simulator** in the message toolbar. Start with the command ACK preset to test a request and response, then adjust the topic filter, payload conditions, cooldown, and reply content. Rules can also trigger alerts, and results appear in the execution log.

In the simulator, set a client count, client ID prefix, topic and payload templates, publish interval, and per-device message count. Stagger client startup with a ramp-up interval and monitor connections, publishes, and errors during the run.

## Backups and restore {#backups}

- In **Settings → Data**, import or export workspace JSON or create a manual snapshot. Scheduled snapshots can be retained by count and total size.
- Merge or replace the workspace from a snapshot. Replacing the workspace clears current local message history. Protect exports and snapshots that contain connection credentials.
- In **Settings → Cloud Sync**, configure a WebDAV or S3-compatible destination. Test the connection, then upload, download, or restore remote snapshots.

## Updates and support {#support}

Open **Settings → About** to view the installed version and bundled changelog or check for updates. When reporting a problem, copy the support information and include steps to reproduce it. [Open a GitHub issue](https://github.com/onlytl/mqtt-pilot/issues)
