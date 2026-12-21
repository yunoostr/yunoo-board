# App Store captures

The captures of the App Store listing, in English and French, for the iPhone (1320×2868, 6.9",
eight captures) and for the iPad (2064×2752, 13", seven). Each one is a real screen of the app, in
the dark theme, with made-up data. The iPad ones show its split view: the list on the left, the page on the right.

- `raw/<lang>/` and `raw/<lang>/ipad/`: the simulator captures.
- `final/<lang>/` and `final/<lang>/ipad/`: the captures to upload to App Store Connect.
- `template.html`: the layout. `render.mjs` holds the titles, the colours and where the bot faces go.

## Render the finals

```sh
node apps/mobile/store/render.mjs        # both languages; or: render.mjs en
node apps/mobile/store/render.mjs --ipad # the iPad ones, from raw/<lang>/ipad/
```

It reads `raw/<lang>/*.png` and writes `final/<lang>/*.png` with headless Chromium (`playwright-core`
from `scripts`). The bot faces are drawn from the app's own drawing
(`packages/client-runtime/src/bouille/drawing.ts`), in the bot colours of `packages/contracts/src/bots.ts`.
`render.mjs` imports those two `.ts` files directly, through Node's type stripping: run it with the
repo's Node (`engines` in the root `package.json`). Keep the faces off the screen's content: they
stick out of the phone's edges.
To change a title, edit `titles` in `render.mjs` and render again: the raw captures stay as they are.

## Take the raw captures again

Needs Xcode with an iPhone 6.9" simulator (iPhone 17 Pro Max), booted.

1. Stage the demo data. It runs two real servers, `macbook` and `vps`, whose bots and questions are
   played by the fake Claude CLI of `.agents/skills/launch-video` (text in `stage-copy.mjs`). Keep it
   running, and keep its folder outside this checkout:

   ```sh
   node apps/mobile/store/stage.mjs /tmp/store-stage-en --lang en
   ```

2. Start Metro in showcase mode (production branding, no dev menu), from `apps/mobile`:

   ```sh
   vp run showcase
   ```

3. Walk the app and take the captures. This reinstalls the dev client (`vp run mobile:install`),
   sets the simulator's language, dark mode and the 9:41 status bar, pairs both machines and uses
   `agent-device` to reach each screen:

   ```sh
   node apps/mobile/store/capture.mjs /tmp/store-stage-en --udid <simulator> --metro 8081
   ```

4. Stop `stage.mjs`, repeat with `--lang fr`, then render. Reset the status bar with
   `xcrun simctl status_bar <simulator> clear`.

Look at every final before uploading: the title reads, nothing is cut, no face hides the screen.
Message times in the app are the Mac's clock when the data was staged.

## The iPad captures

Same chain, with an iPad Pro 13" simulator (M4 or M5, iOS 26) instead of the iPhone, and
`--device ipad`, which `capture.mjs` requires there so that it never writes over the iPhone
captures. It installs the capture build (`YUNOO_SHOWCASE_CAPTURE_BUILD=1`, full screen only) and
turns off iPadOS's windowed apps, so no window handle shows in the corner. Before each language, so
the app starts with no leftover state, reset the simulator (`xcrun simctl shutdown`, `erase`, then
`boot`) and restart `stage.mjs`, so the "Working for …" durations stay short:

```sh
node apps/mobile/store/capture.mjs /tmp/store-stage-en --udid <ipad simulator> --metro 8081 --device ipad
node apps/mobile/store/render.mjs --ipad en
```

## The walk

A tap on a bot opens its main chat (Milo's, staged with two exchanges), and its work row opens the
bot's sheet (`07-bot-sheet`). The decision and the working thread are opened from their bot's sheet.
On the iPhone the sheet covers the chat, so the chat has its own capture, `08-main-chat`; the iPad
shows it in `01-bots`, next to the list, and has no `08`.

Suggested order in App Store Connect:

- iPhone: 01-bots, 08-main-chat, 07-bot-sheet, 02-decision, 03-working, 04-inbox,
  05-environments, 06-add-environment.
- iPad: 01-bots, 07-bot-sheet, 02-decision, 03-working, 04-inbox, 05-environments,
  06-add-environment.

The demo servers report this Mac's real load: when the app shows its "machines are overloaded"
notice, `capture.mjs` dismisses it for an hour, as a user would, before capturing.
