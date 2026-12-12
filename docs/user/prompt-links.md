# Prompt links

A prompt link opens yunoo with a prefilled draft. Use it to share a prompt or to add a one-click fix to a pull request comment.

Links **never** auto-send or change your permission mode, branch, or worktree. They only open a draft for you to review and send.

## Create a link

- **From the composer**: Open the command palette and choose **Copy prompt link** (or **Copy prompt link with repo and model** in a project with a recognized source control host).
- **From a sent message**: Click **Copy prompt link**.
- **By hand** (URL-encode the prompt, for example with `encodeURIComponent`):

```text
yunoo://new?prompt=Rate%20my%20swearing
yunoo://new?prompt=Fix%20the%20build&repo=owner/name&provider=codex&model=gpt-5.5
yunoo://new?pr=owner/name/123&prompt=Fix%20the%20failing%20check
```

Links start with `yunoo://`, which opens the desktop app. A build deployed as a hosted web app uses its own address instead (`https://<your-hosted-app>/new?prompt=…`) and accepts the same parameters.

| Parameter  | Description                                                       |
| ---------- | ----------------------------------------------------------------- |
| `prompt`   | Draft text (up to 8,000 characters). Required unless `pr` is set. |
| `repo`     | Repository: `owner/name` on GitHub, or a repository URL.          |
| `provider` | Provider ID (e.g. `codex`, `claude`).                             |
| `model`    | Model ID or name for that provider.                               |
| `pr`       | Pull request: `owner/name/123` on GitHub, or a pull request URL.  |

## How links open

A `yunoo://` link goes straight to the desktop app. On a hosted web app, opening a link asks whether to use the desktop app, the current browser, or the download page (**Remember my choice** skips this next time).

- **No `repo`**: Opens a no-project draft on your last-used machine.
- **`repo`**: Opens in your most recent project for that repo (or offers **Clone** / **Use without project**).
- **`provider` / `model`**: Applied if configured; otherwise falls back to your default with a notice.
- **`pr`**: Opens the thread linked to that PR, or prepares a new worktree draft on the PR branch after you confirm checkout.
- **Thread prompt link** (`yunoo://threads/<environment>/<thread>?prompt=…`): Prefills that thread's composer (asks before overwriting an existing draft).

`repo` and `pr` URLs work on any source control host yunoo supports, such as GitLab or Bitbucket Cloud. Links to other hosts are refused, and a repository off GitHub is always shown with its host.

yunoo strips invisible characters (such as zero-width and hidden tag characters) and warns you if a prompt contained them.

## Share a thread

**Copy thread** copies a link that pastes into any composer as a thread chip. On a hosted web app the link goes through that app (`https://<your-hosted-app>/threads/<environment>/<thread>`). Only someone connected to the machine running that thread can open it.
