# MCP servers and skills

Yunoo can add MCP servers to the agent sessions on an environment and hide skills from its
agents. Add, edit and remove servers in **Settings → Tools**, or ask an agent to add one: it asks you
for any key in a private card. Either way, a value marked **Secret** goes to Yunoo's secret store,
never into settings.json. You can also edit the environment's `<yunoo-home>/userdata/settings.json`
(`~/.yunoo/userdata/settings.json` by default) yourself. Yunoo reads the file as soon as it's saved.
Agent sessions get the change when they next start.

**Found in your agents** in Settings → Tools lists the servers Claude, Codex, Grok Build, Kiro,
Antigravity and fx load from their own config files on that environment. **Add** copies one
into Yunoo's list, so every agent gets it. `${NAME}` references come along; keys and other values
written into the agent's config don't, so the form asks for them again. Yunoo never changes those
files. A server that signs in with OAuth needs signing in again in Yunoo.

If the file isn't valid JSON or holds a value Yunoo can't read, Yunoo runs on default settings
until the file is fixed. The server log says what it couldn't read.

## MCP servers

Servers go under `mcpServers`, keyed by name. A name starts with a lowercase letter and uses only
lowercase letters, digits, `-` and `_`, up to 48 characters. Otherwise the JSON from a server's docs
works as written. Never put a key or token in this file. Name an environment variable instead, as
`${NAME}`, `${NAME:-default}` or `${env:NAME}`:

```json
{
  "mcpServers": {
    "playwright": { "command": "npx", "args": ["@playwright/mcp@latest"] },
    "github": {
      "url": "https://api.githubcopilot.com/mcp/",
      "headers": { "Authorization": "Bearer ${GITHUB_TOKEN}" }
    }
  }
}
```

Yunoo fills in variables when an agent session starts, from the environment Yunoo runs in. On
macOS and Linux it also reads them from your login shell, so an `export` in your shell profile works
for the desktop app too. A server that names a variable that isn't set is left out of the session,
and the server log says which variable.

A key an agent saved shows in the file as an empty value with `"valueRedacted": true`. Leave that
line as it is to keep the key. Keys are stored under the server's name, so after renaming a server,
ask an agent to set its keys again. Yunoo reads a value you write as written: a key typed into the
file reaches the server as written. Header values and OAuth client secrets show hidden in the app,
and the next settings save moves them to the secret store.

An address, a command, its arguments and its variables can hold a key too, so the app and your
agents see `•••` in place of the parts that might. Leave it to keep what is saved, or write the
whole again.

Most servers that sign in with OAuth need nothing more: the first agent session that uses one shows
a notice with a **Sign in** button. Some, such as Google's, only accept a client you registered with
them yourself. In Settings → Tools, edit the server and fill in **More options → Client
registration → Manual**, or give that client's ID and secret under `oauth` in the file, the secret as a `${NAME}` variable or saved by an
agent like any other key:

```json
{
  "mcpServers": {
    "gmail": {
      "url": "https://gmailmcp.googleapis.com/mcp/v1",
      "oauth": {
        "clientId": "1234-abc.apps.googleusercontent.com",
        "clientSecret": "${GMAIL_CLIENT_SECRET}"
      }
    }
  }
}
```

With **Settings → Labs → MCP gateway** on, Yunoo signs in to such servers itself, and every agent
that gets your servers reaches them through Yunoo, which keeps the sign-in out of the agent's
config. With it off, only Claude and Codex use `oauth`; other agents connect without it.

Set `"enabled": false` on a server to switch it off without removing it. The names `yunoo` and
`yunoo-direct` are taken by Yunoo's own servers.

These servers come on top of the ones each agent loads from its own config, which Yunoo never
edits. Claude, Codex, Grok Build, OpenCode and the ACP agents (such as Kiro and Antigravity) get
them. An ACP agent that doesn't support URL servers gets only the command ones, plus the servers
Yunoo signed in to through the MCP gateway. OpenCode 1.x gets
them only when Yunoo starts the OpenCode server, not on one set by URL. Muse Code and Pi aren't
supported yet.

### In the Atelier

With **Settings → Labs → Apps in the Atelier** on, the servers of **Settings → Tools** also show in the Atelier,
under **Your apps**, and one that no longer answers says so there. They are the same servers: a
change in one place shows in the other. **Add → Add a server by hand** adds one from there. No bot
has it until you choose some on its page, while one added from the settings goes to everyone,
unless you had chosen bots for that name.

### Try a server before you save it

**Try** in the form connects to the address, or runs the command on the environment, and says how
many tools answered. The try stops after 45 seconds, or as soon as you close the window, and the
command with it. A command only runs when you ask, and only for someone who may change these
settings. You can still add a server that didn't answer.

### Choose who gets a server

A server goes to all your bots and all your threads, those you create later included, until you
choose. **Choose the bots** in the server's menu in Settings → Tools keeps it for the bots you
check, and for threads without a bot if you check that too. A bot you leave out doesn't see the
server and can't call it, whatever a project or a thread turns on. An agent already at work keeps
its tools until it has answered, except that calls through the MCP gateway stop at once. A bot you
left out can still ask a bot that has the server.

The choice belongs to the server's name. Remove the server, and it still holds for a project's own
server of that name; add it again from the settings, or let an agent do it, and the same bots get
it. Adding it from the Atelier starts over with nobody.

In the file the choice is `access`, next to the server's command or URL. Change it in the app: a bot
deleted and made again under the same name has to be given the server again. Choices left by removed
servers are in `keptMcpServerAccess`.

## Skills

`"disabledSkills": ["grill-me"]` hides those skills from agents on the environment. Use each skill's
exact name. Only Claude, Codex and OpenCode apply it; other agents have no way to hide one skill, so they
can still use it.

## Per project

Ask an agent to add a server for one project only, or to switch one off there. In the file,
`projectSettingsOverrides`, keyed by project id, changes these for one project:

```json
{
  "projectSettingsOverrides": {
    "<project id>": {
      "mcpServers": {
        "linear": { "enabled": false },
        "tracker": { "command": "tracker-mcp" }
      },
      "disabledSkills": { "grill-me": false, "prepare-pr": true }
    }
  }
}
```

A server with a command or URL is added to the project, replacing an environment server of the same
name. One with only `"enabled"` switches an environment server off or on for the project. Under
`disabledSkills`, `true` hides a skill in the project and `false` brings back one the environment
hides.
