# Nightshift

A private, single-owner task queue for Claude Code, Codex and Antigravity. It runs on the Mac or on a separate Linux host. Only the host that runs the queue executes work. A Mac that sleeps cannot run overnight jobs.

## On this Mac

Start Docker Desktop and double-click **Astra.command** in Finder. It starts the local service if necessary and opens the dashboard with a private link. If the tab loses its key, launch it again. Keep that link, the Docker volumes and .data private.

**Connect.command** walks through fresh agent logins. To repeat just one, run `./login.sh claude`, `./login.sh codex` or `./login.sh agy`. Select personal subscription logins. Turn off paid extra usage and automatic credit purchases in the provider accounts. Astra passes no API keys and has no paid fallback. It cannot enforce provider-side spending settings.

**Phone.command** starts Tailscale in a dedicated Docker container. Sign in promptly using the same personal Tailscale account on the phone. Follow Tailscale's HTTPS enablement link if prompted. Open the HTTPS address printed by Serve on the phone with Tailscale connected, then use Add to Home Screen. The private relay requires the owner's Tailscale login, and the server requires the relay key. No public Funnel or port forward is needed. Rerun Phone.command after restarting Docker. Stop remote access with `docker stop astra-relay astra-link`.

## Waking and sleeping

There is one app. On the phone, open the dashboard with Tailscale connected and use Add to Home Screen. On the Mac, double-click **Nightshift.command**, which wakes the server and opens the dashboard through a private tunnel. Keep its window open while you use the dashboard.

After the first visit the app keeps a copy of itself on the device. When the server is asleep, that copy shows the latest five results with a picture of each, what the server has cost this month, and a prompt box. **Wake up and run** queues the task and starts the server. The dashboard comes back by itself. A device's first visit needs the server on.

Agents, models, effort and team are stored on the server, so every device uses what you last chose on any of them. The defaults are Claude Opus, GPT 6.3 Astra and Gemini Helium, all on high effort.

A small Azure Function (`control/`) stays on to do the waking. It uses a managed identity scoped to this VM for reading power state, starting and deallocating. Waiting prompts and the latest eight pictures are kept in private Azure Blob storage. The app gets the Function's address and key from the server and keeps them in browser storage, so anyone who can unlock the app on a device can start the server and queue tasks. Clearing website data removes them until the next visit. Azure's CORS setting on the Function lists the only two addresses browsers may call it from: the dashboard's private Tailscale address and the Mac's `http://127.0.0.1:4318`. The Function reads that Tailscale address from its `DASHBOARD_URL` setting.

The server sleeps two minutes after the last task stops, or ten minutes after startup or the last submission if nothing runs. It stays on while the dashboard is open on screen, until the page has gone 10 minutes without a touch, key press or scroll, and sleeps two minutes after you leave. **Stay on 1 hour** extends the deadline to at least one hour from your tap. Manual shutdown refuses active and immediately due work. Known delayed resets and future jobs are saved as a wake time and checked by a five-minute timer. Pause disables scheduled starts. Azure's own daily shutdown can interrupt a job. If it does, the five-minute timer starts the server again and the task continues once. The same timer turns the server off if it has run for 30 minutes without reporting in.

The server has no public IP address, which costs less. It reaches the internet through Azure's default outbound access, and you reach it through Tailscale. If outbound access ever stops, create a public IP and attach it to the server's network interface in the Azure portal.

Budget estimates use calendar months in UTC and observed runtime. The rates, starting allocation and monthly target are in `control/src/ledger.js` and are not guaranteed pricing. Unrelated resources, transfer, delayed state changes, storage transactions and actual provider charges can differ. The monthly target pauses new starts and task dispatch when the estimate reaches the target including the monthly reserve. Running jobs may finish. The Azure portal and direct CLI can bypass this. Keep the Azure spending limit on.

## Notifications

Tap **Notify me** above the task queue on each device that should hear from Nightshift. A test notification arrives straight away. On iPhone and iPad this only works after Share → Add to Home Screen, opened from that icon.

- One notification arrives when nothing else is about to run, so **continue 5** sends one, not five. Tasks scheduled for later do not hold it back. Tasks waiting for usage do.
- A task that fails, or that pauses after two interruptions, sends one straight away. So does going to sleep with work that no signed-in agent can start.
- Tapping it opens the commit on GitHub, or the app if there is no commit.
- Messages contain the task's title. They travel through Apple's or Google's push service, encrypted for your device. The server stores the device addresses and its signing key in its own database, so the Mac and cloud dashboards are turned on separately.

## Azure worker

Use **Nightshift.command** on the Mac. Closing its window leaves Azure running. **Cloud.command** does the same for a server that is already on. The phone opens the cloud HTTPS address directly through Tailscale, even with the Mac asleep. Cloud and Mac have separate queues, sign-ins, and project snapshots. Pick one host per task.

- **CloudConnect.command** opens the subscription login flow on Azure. Finish Claude onboarding in the empty usage directory to allow its built-in usage screen to load.
- **Cloud-start.command** checks the Azure subscription and its spending limit, then starts the server. Use **Azure.command** if the Azure CLI login expires. To remove that CLI login run `docker run --rm -v astra-azure-cli:/root/.azure mcr.microsoft.com/azure-cli:latest az logout`.
- **Cloud-stop.command** checks for unfinished jobs before deallocating the VM. It needs Docker Desktop, astra-link and the server's SSH key. On the phone use the Azure portal to start or stop the server. Confirm the status is Stopped (deallocated) when finished. The daily shutdown can interrupt an active run, which then continues by itself. A task interrupted twice waits for review.
- The initial Azure checkout contains only the committed Mossgate snapshot. Jobs do not sync changes between the hosts. Until GitHub is connected, check the revision before starting a task, then download patches and review them against the same revision. Watch free space and remove finished workspaces after saving results.

## How tasks run

- The project defaults to Mossgate. Override ASTRA_REPO with the absolute path of a trusted Git repository and ASTRA_NAME with its label before starting. Each submission pins HEAD. Uncommitted edits, local saves, and .env files are excluded. Remove tracked secrets before use.
- Every agent call is a new chat with a few facts and goals, so nothing carries over except the project's own files and progress notes. How to do the work is left to the agent.
- If a change shows on screen, the agent opens it in a real browser, looks at its own screenshots and keeps improving it. The reviewer looks too. A project can add an npm script named `look` that opens any part of it quickly, as Mossgate does. The agent saves the picture that best shows the result, and you see it in the app, even while the server sleeps.
- **continue** takes the next unfinished item from the project's notes and finishes one piece. **continue 5** queues five pieces that run in order. If one fails, the rest pause until it is resumed and finishes.
- **Check project** installs dependencies with npm ci, builds the project and launches Chromium and WebKit. For Mossgate it clicks Play in each browser and saves screenshots in History. Other repositories get a browser launch check only. It assumes a Playwright project with a package lock. This smoke test uses no model calls. Enable **Run options → Run npm run qa** separately for full project QA.
- The first signed-in, enabled agent in Claude → Codex → Antigravity order builds. One with under 10% of its 5-hour window or 3% of its week left goes last, so it does not stop halfway. The next one reviews the diff, unless only documentation changed. The builder is called again only if the review found something. Tasks run one at a time. On a limit error the next agent takes over the same workspace. Other build errors stop for inspection, and a failed review is skipped and logged.
- The server then checks the project without using AI: `npm run nightshift` if the project has that script, then the build and both browsers. A failure goes back to an agent once. A second failure marks the task Failed. The provider may reject an unavailable model. Unknown quotas stay unknown. Codex and Gemini check their reported windows, Claude reads its interactive /usage display from an empty directory. If the format changes or access fails, the signed-in badge alone does not guarantee remaining usage. Limit errors also trigger a cooldown. Usage refreshes every five minutes when the worker is idle, and every minute while no agent is ready. While Claude works on a task, its own usage is read about every ten minutes. If Google does not answer, Antigravity stays signed in and its usage is unknown. Settings are copied into each job. Auto leaves the CLI default unchanged. Gemini families use the selected effort to choose the matching model ID. Codex exposes levels based on its model catalog. The dropdown also accepts a custom CLI model ID.
- The queue and recent logs persist in SQLite. Pause holds new starts. Cancel stops the running container. Resume continues with retained files and a fresh agent invocation. A server restart continues interrupted work once. If it is interrupted again it waits for review. Each run has an eight-hour timeout. Scheduling uses the browser's local time. A stopped machine must be started separately.
- Without GitHub connected, open **History** and download a binary Git patch. Review it, then run `git apply --check /path/to/file.patch` from the original checkout before applying. With GitHub connected, see the next section. Installed dependencies are removed when a task stops, and installed again if it resumes. Delete workspaces after saving results to recover the rest of the Docker disk space. Deletion is permanent.
- Commands run unattended with the provider permission bypass flags. Containers run as a non-root user with dropped capabilities and no mounted host project or Docker socket. They have outbound network access and each agent can read its own login volume. This is for trusted code only. Malicious code may leak credentials or modify project files used by another agent. Logs may contain private content. Keep the dashboard on loopback and avoid sharing Docker access.

## Saving work to GitHub

`./deploy/github.sh owner/repository base-branch` connects the Azure server to one repository. Start the server first. It creates a deploy key on the server and adds it to that repository with write access. The key does not work for any other repository and is not mounted in worker containers. GitHub does not limit a deploy key to one branch, so the branch rule below is enforced by `github.ts`, not by GitHub. The Mac dashboard is not affected.

- Each task starts from the newest `nightshift` branch plus anything new on the base branch, chosen when the task starts. If the two conflict, the task starts from `nightshift` alone and says so in its log.
- A finished task is built and opened in Chromium and WebKit. If that passes, it is committed to `nightshift` under a title the agent wrote. If it still fails after one automatic repair, it is marked Failed and nothing is pushed. Resume sends the agents back to fix it. If only the save to GitHub failed, Resume repeats the save.
- Astra never force pushes and never writes to the base branch. Tasks that change `.github`, `.env` or key files are not saved.
- Review and merge `nightshift` on GitHub with **Create a merge commit**. The next task then starts from the base branch again. After a squash or rebase merge, Git no longer sees the two branches as joined, so later edits to the same lines conflict. If you squash, delete the `nightshift` branch afterwards and the next task makes a new one.
- Each push can start the repository's own GitHub Actions, which use its Actions minutes.
- To disconnect, delete the Nightshift server key under the repository's Settings, Deploy keys, and remove `.data/github.json` on the server.

## Updating the Azure server

Start the server, then run `./deploy/update.sh` to send this folder's code. It keeps the queue and sign-ins and refuses while a task is running. `./deploy/control.sh` publishes the Azure Function and works while the server is asleep.

## Rebuild and verify

Node 26, Docker and Git are required. Run from this directory.

```sh
npm ci
npm run build
docker build -t astra-worker .
npm test
node tests/handoff.mjs
node tests/queue.mjs
node tests/offline.mjs
node --test control/test.mjs
node tests/integration.mjs
node tests/publish.mjs
npm start
```

The integration test needs the configured repo, Docker image, and a writable .data directory. For UI checks use a separate instance (`PORT=4417 ASTRA_DATA=.data/test node server.ts`) and run `node tests/browser.mjs` with Playwright Chromium and WebKit installed. Tests schedule and cancel future jobs in that test instance.

## Optional Ubuntu deployment

The Azure VM is separate. No local credentials, files or queue are synced to it. Rebuild on the VM with a fresh trusted checkout and independent agent logins. Use a private network and a supervised Node service. The Mac relay uses Docker Desktop host networking and is Mac-specific. Keep the Azure daily shutdown enabled. Deallocating stops VM compute costs, while the disk and IP can still use credits. No Azure resource is created, upgraded or started by these scripts.

Run `./deploy/package.sh` on the Mac. Transfer only `.data/astra-linux.tar.gz` to the Linux host over a private connection. Use a dedicated non-root account with Node 26, npm, Git, Docker access, user systemd, and native Tailscale signed into your personal account. Prepare a separate trusted checkout. Use simple paths without spaces. On the host, assuming the package is in your home directory, run

```sh
mkdir -p ~/Astra
cd ~/Astra
tar xzf ~/astra-linux.tar.gz
ASTRA_REPO="$HOME/Fun_Learn" ./deploy/install.sh
sudo loginctl enable-linger "$USER"
./login.sh claude
./login.sh codex
./login.sh agy
sudo tailscale serve --bg 8080
systemctl --user status astra
```

Use the private HTTPS address printed by Serve for the Linux dashboard. Press Settings → Refresh connections to check agent status. Try Check project before submitting work. Keep that dashboard separate from the Mac dashboard to avoid duplicate jobs. To stop the Linux service use `systemctl --user stop astra` after jobs finish. Scheduling in Astra does not power on the VM. Start it separately and leave enough time for work to finish before the configured shutdown. Verify the credit balance and spending limit before starting.
