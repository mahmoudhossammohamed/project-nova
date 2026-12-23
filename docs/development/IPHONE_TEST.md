# Test on your own iPhone from Windows

No Mac and no paid Apple account needed. GitHub Actions builds an **unsigned** iOS app, your PC signs it with a
free Apple ID, and the app talks to the API running on your PC over Wi-Fi.

Limits of a free Apple ID: the app stops opening after **7 days** (install it again), at most **3** sideloaded apps
per device, and no paid capabilities such as push notifications or universal (`https://`) links.

This plain-HTTP setup is for testing on your own home network only. Production builds use HTTPS.

## What you need

- Windows 10/11 with Git, Node.js 22 or newer and this repository.
- PostgreSQL and Redis (step 3).
- An iPhone with iOS 15 or later on the **same Wi-Fi** as the PC, a USB cable and an Apple ID.

Run all commands in PowerShell **from the repository root**.

## 1. Find the PC's Wi-Fi IP

```powershell
$ip = (Get-NetIPAddress -InterfaceAlias 'Wi-Fi' -AddressFamily IPv4).IPAddress
$ip
```

(Or run `ipconfig` and read _IPv4 Address_ under _Wireless LAN adapter Wi-Fi_.) Below, `<PC-IP>` means this address.

## 2. Configure `.env`

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
```

Set these values (`.env` is git-ignored; never commit it):

```ini
API_PUBLIC_URL=http://<PC-IP>:3000
APP_PUBLIC_URL=http://<PC-IP>:3000
DEMO_PASSWORD=<at least 8 characters, with a letter and a digit>
```

The API builds every video, thumbnail and upload URL from `API_PUBLIC_URL`. If it stays `localhost`, the phone
cannot load any media. Keep `HOST=0.0.0.0`. If `services/api/.env` exists, its values override the root file.

## 3. Start PostgreSQL and Redis

Use one of these.

**A. Docker Desktop** – the defaults in `.env.example` already match:

```powershell
docker compose up -d postgres redis
```

**B. Portable servers without Docker** – if this PC has the `nova-local-infra` folder in your user profile (it is
not part of the repository):

```powershell
& "$env:USERPROFILE\nova-local-infra\start.ps1"
```

It listens on other ports, so also set these in `.env` (the database password is in that folder's `setup-db.js`).
The separate database, Redis index and queue prefix keep phone testing apart from your other work:

```ini
DATABASE_URL=postgresql://nova:<database password>@localhost:5433/nova_phone?schema=public
REDIS_URL=redis://localhost:6380/3
QUEUE_PREFIX=novaphone
```

## 4. Install, build and prepare the database

Do this once, and again after pulling new code.

```powershell
winget install --id Gyan.FFmpeg -e   # once; then open a new terminal and check: ffmpeg -version
npm ci
npm run build -w @nova/shared-contracts -w @nova/storage -w @nova/api -w @nova/video-worker
npm run prisma:migrate:deploy -w @nova/api
npm run prisma:seed -w @nova/api
```

## 5. Start the API and the video worker

Each in its own terminal, from the repository root. Leave both running.

```powershell
npm run start:prod -w @nova/api
```

```powershell
node --env-file=.env services/video-worker/dist/main.js
```

(`npm run dev` for the worker reads only `services/video-worker/.env`, not the root file.)

## 6. Seed demo users and videos

In a third terminal:

```powershell
npm run seed:phone -w @nova/api
```

This creates `demo.creator` and `demo.viewer` (password: your `DEMO_PASSWORD`) and uploads three short generated
clips through the API. The video worker processes them. It is safe to run again.

## 7. Check from the PC

```powershell
curl.exe http://<PC-IP>:3000/health/ready      # API
curl.exe http://127.0.0.1:3100/health          # video worker
ffprobe "<one of the URLs printed by seed:phone>"
```

Both `curl.exe` calls must report `"status":"ok"`, and `ffprobe` must list video and audio streams.

## 8. Allow port 3000 on private networks only

The checks above run on the PC itself, so they pass even while the firewall blocks the phone. In PowerShell
**as Administrator**:

```powershell
Get-NetConnectionProfile    # your home Wi-Fi must show NetworkCategory : Private
New-NetFirewallRule -DisplayName "Nova API (private)" -Direction Inbound -Protocol TCP -LocalPort 3000 -Profile Private -Action Allow
```

If your home Wi-Fi shows `Public`, run `Set-NetConnectionProfile -InterfaceAlias 'Wi-Fi' -NetworkCategory Private`
first. Never do that on a public hotspot.

Windows may already have rules for `node.exe` itself, created by the installer or by a Windows Defender Firewall
prompt. They apply whatever the rule above says, so open `wf.msc` → _Inbound Rules_ and look for _Node.js_ and
_Node.js JavaScript Runtime_:

- An **Allow** rule with profile `All` or `Public` also opens the API on public networks. **Disable** it.
- A **Block** rule (a prompt was closed or cancelled) wins over the rule above and stops the phone. **Disable** it.

If the prompt appears again, allow **Private networks** only.

Now open `http://<PC-IP>:3000/health/ready` in **Safari on the iPhone**. Do not continue until it shows
`"status":"ok"`.

To remove the rule when you finish testing:

```powershell
Remove-NetFirewallRule -DisplayName "Nova API (private)"
```

## 9. Build the IPA on GitHub

The API address is compiled into the app.

On GitHub open **Actions → ios-test-build → Run workflow** and enter `http://<PC-IP>:3000` as `api_base_url`. Or
with the GitHub CLI:

```powershell
gh workflow run ios-test-build.yml -f api_base_url="http://${ip}:3000"
gh run list --workflow ios-test-build.yml --limit 1     # note the run ID
gh run watch <run-id>
gh run download <run-id> -n nova-test-ipa -D "$env:USERPROFILE\Downloads\nova"
```

You get `nova-test.ipa`. If you download the artifact in the browser instead, unzip it first. It is kept for 7 days.

- GitHub shows the **Run workflow** button only once the workflow file is on the default branch (`main`). To build
  from another branch, use the CLI and add `--ref <branch>` to `gh workflow run`; the branch must already have run
  the workflow once, for example through a pull request.
- Pull requests that change the workflow also build an IPA, but with a placeholder address: it cannot reach your PC.
- In a public repository, the address you enter is visible in the run log and inside the downloadable artifact.
  A home-network address is not reachable from the internet, but never put a secret in this field.

## 10. Install on the iPhone with Sideloadly

1. On Windows, install **iTunes and iCloud from apple.com**, not the Microsoft Store versions (uninstall those).
2. Install [Sideloadly](https://sideloadly.io). It is a third-party tool that asks for your Apple ID password, so
   consider using a separate Apple ID for testing.
3. Connect the iPhone by USB, unlock it and tap **Trust**.
4. In Sideloadly, drag in `nova-test.ipa`, choose the device, enter your Apple ID and press **Start**.
5. On the iPhone: **Settings → Privacy & Security → Developer Mode** → on, then restart the phone.
6. **Settings → General → VPN & Device Management** → your Apple ID → **Trust**.
7. Open the app and tap **Allow** when it asks to find devices on your local network. If the first screen fails to
   load while the question is showing, retry.
8. Sign in as `demo.viewer` with your `DEMO_PASSWORD`. The feed shows the three demo videos.

## Later runs

- After 7 days, install the same IPA again with the same Apple ID.
- If the PC's IP changes, update `.env`, restart the API and the worker, and build a new IPA. A DHCP reservation in
  your router avoids this.
- Stop the servers with `Ctrl+C`, then `docker compose stop` or `& "$env:USERPROFILE\nova-local-infra\stop.ps1"`.

## Troubleshooting

| Problem                                  | Check                                                                                          |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Safari on the phone cannot open the API  | Same Wi-Fi (guest networks often isolate devices), step 8, no VPN on phone or PC.              |
| Safari works but the app cannot connect  | **Settings → Privacy & Security → Local Network** → app on. The IPA was built with this IP.    |
| Sign-in works but videos or images don't | `API_PUBLIC_URL` must be `http://<PC-IP>:3000`; restart the API and the worker after a change. |
| `seed:phone` waits on processing         | The video worker is running and `ffmpeg -version` works in its terminal.                       |

## Why plain HTTP works on iOS

`ios/Runner/Info.plist` sets only `NSAllowsLocalNetworking`, which permits HTTP to local addresses (including the
video player) in release builds too. `NSAllowsArbitraryLoads` stays off, so public servers still require HTTPS.
`NSLocalNetworkUsageDescription` is the text of the local-network prompt.
