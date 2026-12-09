## Which installer should I choose? {#install}

Open the [download page](../download/) and select your **computer’s** operating system and processor. Windows and Linux usually call their 64-bit x86 build **x64** or **amd64**; choose **arm64** for an ARM computer. For a Mac, check **About This Mac**: choose Apple silicon for an Apple chip, or Intel for an Intel processor. Compare the downloaded file’s SHA-256 with the value on the download page before installing.

## Does MQTT Pilot run or discover a broker? {#broker-discovery}

No. MQTT Pilot is a client: add a connection with the host, protocol and port given by the broker administrator. It does not automatically find brokers on your network. The **Topic Tree** shows topics seen in messages that reach the client, not a broker-wide list of available topics. To see traffic on more topics, add the permitted filters you need.

## Why does Test Connection fail? {#connection-auth-tls}

Check the host, port and transport first. A plain MQTT listener is not a WebSocket listener, and a WebSocket URL also needs the path configured on the broker. If the connection reaches the broker but authentication fails, confirm the account, password and client ID policy. For TLS, check the hostname, validity dates and trusted CA; if the broker requires mutual TLS, check the client certificate and matching key. Keep certificate verification enabled rather than bypassing it. See [Connections and subscriptions](../docs/#connections).

## I’m connected. Why is the message list empty? {#no-messages}

Confirm the subscription is enabled and the broker allows it. Compare the published topic against the filter, then clear any direction, time-range or text filters in the message stream. For a test using the same MQTT 5.0 client to publish and receive, turn off that subscription’s **No Local** option. If another client with the same client ID is connecting, use a unique ID. For a clean check, follow [the first publish walkthrough](../docs/#quickstart).

## Why do timestamps look different after export? {#time-and-export}

In the current exports, `timestamp` is a human-readable time in the computer’s local timezone, whereas `timestampMs` is Unix time in milliseconds, suitable for comparison across timezones. The JSON export’s `exportedAt` is UTC and ends in `Z`. A device timestamp inside a payload is separate from the message record time. Check the active topic scope and filters before exporting; the export contains the selected results, not necessarily every message.

## Is it safe to share workspace backups or exports? {#backup-privacy}

Treat them as private. Workspace snapshots can include connection details and credentials; message exports can reveal topics, client activity and payloads. Open a GitHub issue with a minimal, redacted example rather than a real backup, certificate or unedited message export. Before a **replace** restore, take a fresh snapshot and separately export any messages you need: replace clears local message history. Read [Backup and restore](../docs/#backups).
