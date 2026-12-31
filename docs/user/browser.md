# Built-in browser

Yunoo includes a built-in preview browser beside your conversation so you and your agents can inspect local dev servers, annotate UI issues, record flows, and test web apps without leaving the thread.

## Open and navigate

- Open the right panel in a thread and choose **Browser** (or click a running dev server in the thread's **Servers** list).
- **Local vs. remote**: On the desktop app, tabs for your local environment run natively. In the web app or for remote environments, tabs stream from the host's headless Chromium (~120 MB one-time download; see [Browser host setup](./remote-access.md#browser-host-setup)). On desktop, tabs you open for a remote environment can also load locally over the [preview tunnel](./remote-access.md#browser-on-a-remote-environment).
- **Links in a thread**: On the desktop app, clicking a web link opens it in a browser tab beside the thread. Right-click the link to choose **Open in Yunoo** or **Open in your default browser**, or hold ⌘ or Ctrl while clicking to use your default browser. To always use your default browser, change **Settings → Browser → Open links in**. Links outside a thread and account sign-ins open in your default browser. In the web app, links open in the browser you are using.
- **What a link leads to**: A link in a message shows as a badge with a name and, for an issue or a pull request, its number: Linear issues and projects, pull requests and issues of a code host, Yunoo threads, files, and other sites under their real domain. The name is never one the author wrote. When the author wrote their own text for a web link or a file, the text stays, underlined. Rest the pointer on either, or focus it with the keyboard, to see the full address, open it, or copy it. On a phone, tap a web link to see its whole name and address from the bottom of the screen, then open or copy it; a file or a thread opens at once. Copying a message keeps the full addresses.
- **Find on page**: Press `mod+f` inside a desktop browser tab (or use its **⋮** menu if the page intercepts `mod+f`).
- **Default browser (macOS)**: You can set the desktop app as your [default web browser](./default-browser.md).

## Profiles, viewports, and settings

Configure defaults in **Settings → Browser**:

- **Browser profiles**: Maintain separate cookie/storage profiles and set a **Default browser profile**. The desktop app can copy signed-in cookies from another browser ([Import browser sessions](./browser-import.md)).
- **Viewport, zoom & appearance**: Set **Default browser viewport** (fill, freeform, or phone/tablet presets with portrait/landscape rotation), **Default browser zoom**, and **Default browser appearance** (system/light/dark).
- **Search**: Choose the **Search engine**.

## Pick elements, annotate, and record

- **Element picker & annotations**: Pick elements or annotate regions on the page to attach them directly into the composer as inline context chips.
- **Screen recordings**: Record browser interactions directly from the tab toolbar. Configure **Browser recording frame rate**, **Show key presses in recordings**, and **Show mouse presses in recordings** in **Settings → Browser**.

## Agent browser access

Agents can open tabs, navigate, click, type, inspect accessibility snapshots, and take screenshots using Yunoo's `preview_*` tools.

- Toggle **Settings → Browser → Agent browser access** (per environment or project override; takes effect when the next agent session starts).
- **Floating preview**: By default, agent-opened tabs float over chat, and closing the right panel floats its browser tab (**Settings → Browser → Auto-show floating preview**). Turn this off to open agent tabs in the right panel instead and to close the panel without a float. The same view shows a bot as it draws in Design; click it to open Design there. So does a file, a terminal, a pull request or the changes a bot shows you.
- **Cards**: A bot's conversation keeps a card for each page it opened in a turn. Click it to go to the bot's tab, or to open the address again once that tab is closed or on another page. A tab of the conversation that is already on the page is used again.
- **Take control**: Click **Take control** before interacting with an agent's tab, and release control when you want the agent to resume.
- **Open on this computer**: On the desktop app, a remote agent's tab streams as images from the environment, so it can only be as quick as the connection. Click **Open on this computer** beside **Take control** to load the same address in a tab of your own, which responds at once. Only the address moves: sign-ins, typed text and the page's current state stay in the agent's tab, which stays open so you can go back to it. The button appears when the [preview tunnel](./remote-access.md#browser-on-a-remote-environment) is on.
- **Sharpness**: A streamed page is sharp at rest. While you scroll, and after a click or key on a slow connection, a lighter image comes first and the sharp one follows. A page that keeps moving, such as one with an animation, stays sharp too unless the connection is too slow for it.
