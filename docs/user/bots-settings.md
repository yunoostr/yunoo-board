# Set up a bot

Choose what a bot knows, what it may do, and its face.

Open **Settings → Bots** and pick the bot. With several environments, the list shows the bots of the environment scope you picked in Settings, and a new bot opens on that environment when the scope is a single one. The page saves as you go.

| Setting             | What it does                                                                                                                        |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| **Instructions**    | Who the bot is and how it works. Saved to `SOUL.md` and given to the bot at the start of every task.                                |
| **Model**           | A Claude, Codex or OhMyPi model and an effort level for the bot's new tasks. Left empty, a task uses the model it was started with. |
| **Permissions**     | How much the bot may do without asking. This is a regular [permission mode](./permission-modes.md); new bots get **Full access**.   |
| **Threads at once** | How many of the threads it opened the bot works on at the same time, 1 to 20. New bots get 3.                                       |
| **Merge alone**     | Off by default. Lets the bot merge its `risk:low` and `risk:medium` pull requests. See [Merging alone](#merging-alone).             |
| **Can create bots** | Off by default. Lets the bot create another bot when you ask it to. See [Creating bots](#creating-bots).                            |
| **Projects**        | The projects the bot works on. A bot only sees the issues of its own projects, and a project is added when the bot gets work in it. |
| **Skills**          | What the bot knows how to do.                                                                                                       |
| **Memory**          | Shows the folder where the bot keeps its notes. See [Memory](#memory).                                                              |
| **Keys**            | The API keys and tokens the bot finds in its commands. See [Keys for your bots](./bot-keys.md).                                     |

A bot's tasks run in a worktree of their own, never in your project's main checkout.

## Merging alone

With **Merge risk:low and risk:medium pull requests alone** on, the bot squash-merges a pull request its own thread opened, in the project's repository (a worker or subagent, or a copy of one, never merges alone: its pull request comes to your Inbox), once it is [ready to merge](./inbox.md) and its ticket's issue is labelled `risk:low` or `risk:medium`. Right before the merge, Yunoo reads the issue's labels again from the tracker. The bot then says so in its thread. A pull request an agent linked to the thread, and one the bot fails to merge, come to your Inbox, the second with the reason.

Only you can turn it on, from this page: no tool of the bot changes it, and neither does the bot's folder. Yunoo keeps a bot's permissions, merging alone, projects, skills, model and effort in `~/.yunoo/userdata/bot-settings/<id>.json`, outside the folder the bot works in. Whether the bot can write that file depends on its permission mode:

| Mode                                  | Can the bot change its own settings?                                                                                                                        |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Supervised**, **Auto-accept edits** | Only if you approve that write. Claude and Codex ask before writing outside the thread's folders, and OhMyPi asks before every action.                      |
| **Auto**                              | Not blocked for sure. On Claude and Codex a model decides whether a write outside the worktree goes through. OhMyPi has no Auto and asks, as in Supervised. |
| **Full access**                       | Yes. Claude, Codex and OhMyPi run without a sandbox, as you, so the bot can write any file you can. It could already merge with your credentials, though.   |

The issue's labels have a similar limit. The bot's tools can't change the labels of an existing issue, but they can file an issue with labels (`create_issue`, Yunoo issues) and link or unlink the issues of its thread. A bot could unlink its issue and link one it filed as `risk:low`, which then is the ticket's issue. A bot in Full access can also change labels with your tracker's command line.

## Creating bots

With **Can create bots** on, you can ask a bot for a new teammate: "Create a gardener who keeps the docs tidy". It picks the name, role, instructions, face, projects, model and skills from what you say, and a card in the conversation shows the new bot and opens its page. The new bot starts nothing by itself.

- **It never gets more than its creator.** Its permissions are at most those of the bot and of the conversation, its projects are among the bot's own, and it is in the same space. It can't merge alone, create bots or use your apps until you allow it. The bot tells you what it left out.
- **Its skills come from your library.** They can be ones its creator doesn't have, which helps to make a specialized bot. A skill that is a bot's own is never passed on. The bot tells you which skills it gave.
- **Only you can ask.** In a turn that another bot, an automation or a watched pull request started or joined, and in a conversation an automation opened, the bot creates nothing and tells you where to ask.
- **Five bots at most for one request.** Ask again for more.
- **It only creates.** The bot can't change or delete a bot, or give a right.

You turn it on and off from this page; no tool of the bot changes it. Turning it off counts at once, in the middle of a turn too.

## Skills

**Add skill** offers three sources: skills the bot already owns, skills from your Claude Code setup, and skills from the project folders. You can also write a new one (it creates `skills/<name>/SKILL.md` in the bot's folder) or import a folder that contains a `SKILL.md`. An import is refused above 5 MB, 500 files, 100 folders or a folder depth of 8, and symbolic links are not followed.

Only the skills you turned on are available to the bot. Any other skill Yunoo knows about is switched off for its tasks.

## Memory

When a bot learns a preference, a decision or a lesson, it calls the `remember` tool with a topic and a note. Yunoo writes the note to `memory/<date>-<topic>.md` and adds a line at the top of `MEMORY.md`, the index the bot reads at the start of each task. A bot can hold 500 notes; past that it has to update an existing one. The **Memory** tab on the bot's page shows what it has kept. In a step sent from a linked machine without Full access, `remember` is refused: see [Link another environment](./remote-access.md#link-another-environment).

## Change its face

Click **Edit** on the bot's page, or next to **Look** in **Settings → Bots**. You get the same choices as in [**New bot**](./bots.md#create-a-bot), opened on the bot as it is: shape, color, accessory, **Surprise me**, or your own image instead of the drawn face (PNG, JPEG or WebP, up to 2 MB). A bot made before shapes existed opens on **Round**.

Nothing changes until you click **Save**; then every open device shows the new face. **Cancel**, or closing the window, leaves the bot as it was. If the save fails, a message says so, the bot keeps the face it had and your choices stay on screen. Only the face changes: not the role, the instructions, the skills, the permissions or the threads. If someone changes another part of the face on another device while you choose, that change stays.

A photo replaces the drawn face, which is not kept: going back to a drawn face starts from a plain round one. **Edit** only shows on a device that may change the settings of the bot's environment.

<details>
<summary>On a phone or a tablet</summary>

On a phone, open the **⋯** menu of the bot's page and tap **Edit**. On a tablet, tap the pencil on the bot's page. There you change the name and the role too, and **Save** sends only what you changed. A photo stays until you pick a shape, a color or an accessory. If the connection drops while it saves, the message says that your changes may not be saved: check the bot before you try again.

</details>
