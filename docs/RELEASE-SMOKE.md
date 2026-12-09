# Packaged desktop release smoke checklist

Use the exact release-candidate commit and actual installers on Windows, macOS, and Linux. Record OS, architecture, asset name, candidate SHA, and Pass / Fail / Not run for each row. A successful cross-build or a running process alone is not a desktop smoke pass.

| Step | Expected result |
| --- | --- |
| Verify the asset against `SHA256SUMS.txt`, then install and launch it. | The checksum matches, the window renders, and About displays the candidate version. |
| Upgrade a disposable workspace from the previous version. | Saved connections, subscriptions, templates, and preferences remain available. |
| Use a local test broker on both MQTT 3.1.1 and 5.0. Save a connection; publish and subscribe to a test topic; restart the app. | The subscriber receives the expected payload and the connection remains available after restart. |
| Stop the local broker, edit subscriptions during auto-reconnect, then start the broker again. | The latest filters are active; removed filters no longer receive messages. |
| In a separate workspace, start a simulator and exercise merge and overwrite restore. | Scoped rules retain the correct connection after restore, overwrite creates a safety snapshot, and simulated clients stop before their workspace is replaced. |
| Check the update path if signed assets and the matching prior build are available. | The prior build can install the expected update and restart into the candidate version. Mark this Not run if signing is unavailable. |

Use test payloads and disposable workspaces only. Do not publish the draft until required rows have evidence and the draft target matches the verified candidate commit.

## GitHub release procedure

1. Merge the release-prep PR to `main` after CI passes. Confirm the version is consistent in the app and `package.json`.
2. From that `main` commit, manually run the **Release** workflow with **Keep GitHub Release as draft** enabled. Do not push a version tag first: tag pushes trigger automatic publication.
3. Check the three build jobs and the checksum job. Download the actual draft assets and run the checks above before publishing. Verify the draft targets the candidate commit; do not let a moved `main` silently change that target.
