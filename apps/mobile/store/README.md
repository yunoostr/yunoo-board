# App Store captures

The captures of the App Store listing, in English and French, for the iPhone (1320×2868, 6.9",
eight captures) and for the iPad (2064×2752, 13", seven). Each one is a real screen of the app, with
made-up data. The iPad ones show its split view: the list on the left, the page on the right.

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
(`packages/client-runtime/src/bouille/figure.ts`), in the bot colours of `packages/contracts/src/bots.ts`.
`render.mjs` imports these `.ts` files directly, through Node's type stripping: run it with the
repo's Node (`engines` in the root `package.json`). Keep the faces off the screen's content: they
stick out of the phone's edges.
To change a title, edit `titles` in `render.mjs` and render again: the raw captures stay as they are.

## Take new raw captures

The chain below takes the screens of the next listing, in `stage-copy.mjs`. `raw/`, `final/` and
`render.mjs` still hold the previous one.

On a GitHub Mac, with nothing to install and no secret:

- by hand, with the **Store captures** workflow (languages, devices and scenes to take), or
- with a push to a branch named `store-captures/<name>`, which takes them all. Delete the branch
  afterwards.

Each language and device has its own Mac. Each scene gives a `captures-<device>-<lang>-<scene>` file
as soon as it is over, kept 14 days: `<lang>/<device>/<capture>.png`, with the logs in `logs/`.
The faces blink, so each capture comes with two more views, `<capture>-view2.png` and `-view3.png`. A
capture that fails is tried a second time and leaves `debug-<capture>.png`; the log says what the
screen showed. The app is compiled once, then reused until its code changes.

The `demo` scene is not for the listing: it shows pages of the demo inside the app.

On a Mac with Xcode, from a capture build of the app (the "Compile for the simulator" step of
`.github/workflows/store-captures.yml`):

```sh
LANGS=en DEVICES=iphone SCENES=team bash apps/mobile/store/run.sh <Yunoo.app> /tmp/store
```

How it works:

- `stage.mjs` starts a real server with the demo data of a scene, all of it made up. The bots are
  played by the fake Claude CLI of `.agents/skills/launch-video`, and GitHub by `stage-github.mjs`:
  nothing reaches a model or github.com. Keep its folder outside this checkout. With `--web` it also
  serves the web app, to check the data without a Mac:

  ```sh
  node apps/mobile/store/stage.mjs /tmp/store-stage --lang en --scene team --web
  ```

- `stage-clock.mjs` gives the server the time of each message, so they are spread over a morning.
- `capture.mjs` installs the app, pairs it with that server, then walks it with `agent-device`. It
  opens the app anew for each capture. `--set-clock` also sets the computer's own clock to just before
  the time of the status bar. Only for a throwaway machine: without it, what plays while the app is
  open shows a time after 9:41.

Look at every capture before using it: nothing is cut, and no address, machine or model name shows.

## The previous listing

Suggested order in App Store Connect:

- iPhone: 01-bots, 08-main-chat, 07-bot-sheet, 02-decision, 03-working, 04-inbox,
  05-environments, 06-add-environment.
- iPad: 01-bots, 07-bot-sheet, 02-decision, 03-working, 04-inbox, 05-environments,
  06-add-environment.
