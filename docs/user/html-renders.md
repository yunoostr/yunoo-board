# Visual replies and MCP apps

Agents can render self-contained HTML visuals (charts, diagrams, tables, image collages, mockups) and interactive MCP Apps inline in a thread. For a few figures, a [simple chart](#simple-charts) can sit in the reply itself.

## Visual replies (HTML renders)

Ask an agent for a visual (e.g. "show this as a chart" or "make a collage of these screenshots"). The rendered page appears above the agent's reply, adapts to your light/dark theme, and runs sandboxed away from your Yunoo session.

- **Local images**: Embedded when published so they stay intact even if the original files move or are deleted. Only threads with Full access can reference a local image by path; other threads embed it as a `data:` URI.
- **Preview browser**: Before publishing, agents verify their visual with Yunoo's bundled headless Chromium (~120 MB one-time download, shared with [remote browser tabs](./remote-access.md#browser-host-setup)).
- **Network restrictions**: Previews can load public CDN assets but block private/local-network IPs. If Clash/Mihomo fake-IP DNS causes CDN loads to fail, inline the resource, add the host to `fake-ip-filter`, or switch proxy DNS to `redir-host`.

## Simple charts

A `chart` code block in a reply is drawn as bars or a line, in Yunoo's colors, once the block is complete. Agents are not told about it yet: ask for "a `chart` block" and describe the format, or paste this example.

````markdown
```chart
title: Requests for an evening class, by month
type: bar
Month | Requests
Sept. | 5
Oct. | 8
Nov. | 11
Dec. | 18
```
````

- **`title`** (120 characters at most) and **`type`** (`bar` or `line`) come first, one per line. Then one line names the columns and each line after it gives a label and its value, separated by `|`. A Markdown table works too.
- **Values** are plain numbers such as `1234.5` or `-12`, with 15 digits at most. No unit and no thousands separator: put the unit in the title.
- **Two series** at most, in the same unit: add a third column. If the names are numbers, such as years, put a `---|---|---` line under them.
- **Sizes**: up to 31 bars or groups of bars, 2 to 100 points on a line, and 40 characters for a label or a column name.

When a chart cannot be drawn, for example because a value is missing, the type is unknown or the screen is too narrow for its amounts, its figures show as a table. A block that does not read as a table stays a code block. The block only holds data: Yunoo never runs or loads anything from it.

Copying the reply copies the block; copying a selection pastes the figures as a table. Screen readers get the title and a table of the values. If a line has too many points to write every value, hover or tap it to read one. The mobile apps show the block as text.

## MCP apps

MCP servers supporting the [MCP Apps](https://github.com/modelcontextprotocol/ext-apps) standard render interactive UIs directly below their tool calls (supported on Codex and Claude Code 2.1.301 or later).

- **Safety**: Yunoo asks before an MCP app runs non-read-only server tools, posts a message to the thread, or saves files. Links open only from a click inside the app. Navigating away from its own page stops the app.
- **Session requirement**: Apps remain viewable after a turn ends, but interacting with them requires the thread's agent session to be running.
- **Full screen**: Expand an app full screen and press `Esc` (or the corner button) to return to the thread.
