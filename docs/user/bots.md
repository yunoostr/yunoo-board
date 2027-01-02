# Bots

A bot is a named teammate you give work to. It has a role, a face (its bouille), a model, instructions, skills and a memory that lasts from one task to the next. You start a task with a bot the way you start a thread, and the bot answers in the same chat, from the same server, with the same approvals.

Bots run on Claude, Codex or OhMyPi for now. A task that would run on a model from another provider is refused.

![A bot named Arthur, a blue bouille with the role Web developer, and the seven things you set on it: name and role, model and effort, permissions, instructions, skills, memory and projects](./images/bot-anatomy.svg)

## Create a bot

Click **New bot** at the bottom of the sidebar, or on **The team** page (**More** in the column of icons). You fill in:

- **Name**: up to 64 characters. Yunoo derives the bot's id from it (`Arthur` becomes `arthur`, a second Arthur becomes `arthur-2`).
- **Role**: up to 120 characters, shown under the name. You write it freely: nothing else follows from it.
- **Shape**, **color** and **accessory**: its face. Click one, or press **Tab** to reach a row and use the arrow keys. There are eight shapes and sixteen colors. The accessory is glasses, headphones, a hard hat, a magnifier, a beret, a flask, a tag, a pencil, a cap, or none: one is drawn at random when the page opens. A small face on a color shows that a bot of the team already wears it, and you can still take it. A bot keeps its face until you change it.

The preview shows the bot as you compose it, in each of its [moods](#the-bouille), and small, next to the other bots of the environment it will live on. The moods are only there to look at. **Surprise me** changes the shape, the color and the accessory, never the name or the role. **Import a photo** uses your own image instead (PNG, JPEG or WebP, up to 2 MB); picking a shape, a color or an accessory goes back to the drawn face.

On a phone, open **The team** and tap **+**, or start a new message and choose **New bot** after the faces. On a tablet, tap **+** on the Bots tab. The bot, its name and its role are at the top, with a **Shape**, a **Color** and an **Accessory** tab under them, and **Surprise me** in the header. A photo is imported from the web or the desktop app. An environment whose server is older than 0.8.0 keeps only a round bot, eight of the colors and some of the accessories, so the phone offers just those there.

**Create** opens the bot's page. Leaving the page without it adds nothing. If the bot is created but its photo or a skill of its [template](#templates) can't be added, a message says which one, and you can add it from the bot's settings.

With more than one environment connected, **New bot** also asks for an **Environment**, see [Which environment a bot lives on](#which-environment-a-bot-lives-on). Everything else (model, permissions, skills) has a sensible default, so a bot with just a name and a role already works.

## Which environment a bot lives on

A bot lives on one [environment](./remote-access.md): this computer, or a server you connected such as a [VPS](./vps.md). Its folder, its memory, its mail, its skills and its tasks all stay on that environment, and the bot only works on the projects of that environment. A bot made on your VPS keeps working while your computer is off.

You choose the environment when you create the bot:

- With one environment, there is nothing to choose and the page doesn't mention it.
- With at least two connected environments that let you create bots, **New bot** shows an **Environment** menu. It starts on your primary environment when there is one that lets you create bots, otherwise on the first connected environment that does. In this menu, an environment that doesn't allow it is listed greyed out: "You can't create bots on ...".
- Next to the menu, or without it when the bot would live on an environment other than your primary one, a line says that the bot's folder, tasks and mail live there. If Claude, Codex or OhMyPi isn't set up on that environment, the same place warns you that the bot can't take tasks until one is (sign in under **Settings → Providers**). With no menu and the primary environment chosen, the page says nothing about environments.

Once created, the environment is fixed: a bot can't move to another environment. To have the same bot elsewhere, create a new one there. Two bots can share an id such as `arthur` when they live on different environments.

The team page, the sidebar, the home screen and Settings → Bots (for the scope you picked) list the bots of every connected environment together. The name of a bot's environment appears next to it only when the list holds bots from more than one environment. A task you give a bot runs on its environment, in one of its projects there, and `@` in a thread offers the bots of that thread's environment.

When an environment disconnects, its bots leave the lists and a line at the top says "... is disconnected. Its bots are hidden until it reconnects." They come back with it. To set one up from scratch, follow [Install Yunoo on a VPS](./vps.md) and then [create the bot](#create-a-bot) on it.

## Order and groups

Drag a bot to rank it, in the sidebar or in **Settings → Bots**: both show the same order. In **Settings → Bots**, **New group** adds a group (a "pôle"), and each group's **…** menu renames or deletes it. A bot belongs to at most one group. Move it by dragging it onto a group, from the **…** menu of its row in Settings, or with a right click on it in the sidebar, **Move to group**, where **New group…** creates one on the spot. Deleting a group keeps its bots, which go back to no group.

In the sidebar the bots without a group come first, then each group under its name. Click a group's name to fold it; it stays folded after a restart. The order and the groups are saved on the environment, so a Mac and a VPS each keep their own, and every device that connects to one sees the same.

The threads of the open bot are tabs above the conversation, its main chat first. **⌄** (**Other threads**) after the tabs searches and lists the threads that have no tab, with the subagents of each, and says how many wait for your answer. Side chats and workflow steps are not listed there. Only tasks count in the bot's totals, not their subagents. Threads a bot's agent opens with `create_threads` (its workers) are threads of the bot like the others, each with its own subagents; a worker follows its launcher if you move that one to another bot. Workers and subagents run as the bot, with its instructions, memory and model, and write in the [mail chain](./bot-mail.md) of the thread that opened them. A copy of a worker (a fork) stays a worker of the same launcher and writes in the same chain. Their questions, ready pull requests and previews reach the Inbox with the bot's face, but not their result, which goes back to the thread that opened them. They move the bot's face but do not count in its totals or its Tasks tab. Workers opened before this release are not linked to their launcher and do not show under the bot.

## The bouille

The bouille is the bot's face, in the sidebar, on The team page and in the Inbox. Its eyes, its badge and its whole body show what the bot is doing. It looks the same on the web, the desktop and the phone:

| Mood    | What it means                                                    |
| ------- | ---------------------------------------------------------------- |
| Idle    | Nothing running.                                                 |
| Working | One of its tasks is running.                                     |
| Waiting | One of its tasks needs your decision: a question or an approval. |
| Done    | A task finished in the last two minutes.                         |
| Error   | A task failed in the last two minutes.                           |

After two minutes a bot that finished or failed goes back to idle. A thread's tab also tells you when it is waiting on another bot's answer (see [Mail between bots](./bot-mail.md)).

### Change its face

Click **Edit** on the bot's page, or next to **Look** in **Settings → Bots**. You get the same choices as in [**New bot**](#create-a-bot), opened on the bot as it is: shape, color, accessory, **Surprise me**, or your own image instead of the drawn face (PNG, JPEG or WebP, up to 2 MB). A bot made before shapes existed opens on **Round**.

Nothing changes until you click **Save**; then every open device shows the new face. **Cancel**, or closing the window, leaves the bot as it was. If the save fails, a message says so, the bot keeps the face it had and your choices stay on screen. Only the face changes: not the role, the instructions, the skills, the permissions or the threads. If someone changes another part of the face on another device while you choose, that change stays.

A photo replaces the drawn face, which is not kept: going back to a drawn face starts from a plain round one. **Edit** only shows on a device that may change the settings of the bot's environment.

On a phone, open the **⋯** menu of the bot's page and tap **Edit**. On a tablet, tap the pencil on the bot's page. There you change the name and the role too, and **Save** sends only what you changed. A photo stays until you pick a shape, a color or an accessory. If the connection drops while it saves, the message says that your changes may not be saved: check the bot before you try again.

## Set up what it does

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

### Merging alone

With **Merge risk:low and risk:medium pull requests alone** on, the bot squash-merges a pull request its own thread opened, in the project's repository (a worker or subagent, or a copy of one, never merges alone: its pull request comes to your Inbox), once it is [ready to merge](./inbox.md) and its ticket's issue is labelled `risk:low` or `risk:medium`. Right before the merge, Yunoo reads the issue's labels again from the tracker. The bot then says so in its thread. A pull request an agent linked to the thread, and one the bot fails to merge, come to your Inbox, the second with the reason.

Only you can turn it on, from this page: no tool of the bot changes it, and neither does the bot's folder. Yunoo keeps a bot's permissions, merging alone, projects, skills, model and effort in `~/.yunoo/userdata/bot-settings/<id>.json`, outside the folder the bot works in. Whether the bot can write that file depends on its permission mode:

| Mode                                  | Can the bot change its own settings?                                                                                                                        |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Supervised**, **Auto-accept edits** | Only if you approve that write. Claude and Codex ask before writing outside the thread's folders, and OhMyPi asks before every action.                      |
| **Auto**                              | Not blocked for sure. On Claude and Codex a model decides whether a write outside the worktree goes through. OhMyPi has no Auto and asks, as in Supervised. |
| **Full access**                       | Yes. Claude, Codex and OhMyPi run without a sandbox, as you, so the bot can write any file you can. It could already merge with your credentials, though.   |

The issue's labels have a similar limit. The bot's tools can't change the labels of an existing issue, but they can file an issue with labels (`create_issue`, Yunoo issues) and link or unlink the issues of its thread. A bot could unlink its issue and link one it filed as `risk:low`, which then is the ticket's issue. A bot in Full access can also change labels with your tracker's command line.

### Creating bots

With **Can create bots** on, you can ask a bot for a new teammate: "Create a gardener who keeps the docs tidy". It picks the name, role, instructions, face, projects, model and skills from what you say, and a card in the conversation shows the new bot and opens its page. The new bot starts nothing by itself.

- **It never gets more than its creator.** Its permissions are at most those of the bot and of the conversation, its projects are among the bot's own, and it is in the same space. It can't merge alone, create bots or use your apps until you allow it. The bot tells you what it left out.
- **Its skills come from your library.** They can be ones its creator doesn't have, which helps to make a specialized bot. A skill that is a bot's own is never passed on. The bot tells you which skills it gave.
- **Only you can ask.** In a turn that another bot, an automation or a watched pull request started or joined, and in a conversation an automation opened, the bot creates nothing and tells you where to ask.
- **Five bots at most for one request.** Ask again for more.
- **It only creates.** The bot can't change or delete a bot, or give a right.

You turn it on and off from this page; no tool of the bot changes it. Turning it off counts at once, in the middle of a turn too.

### Skills

**Add skill** offers three sources: skills the bot already owns, skills from your Claude Code setup, and skills from the project folders. You can also write a new one (it creates `skills/<name>/SKILL.md` in the bot's folder) or import a folder that contains a `SKILL.md`. An import is refused above 5 MB, 500 files, 100 folders or a folder depth of 8, and symbolic links are not followed.

Only the skills you turned on are available to the bot. Any other skill Yunoo knows about is switched off for its tasks.

### Memory

When a bot learns a preference, a decision or a lesson, it calls the `remember` tool with a topic and a note. Yunoo writes the note to `memory/<date>-<topic>.md` and adds a line at the top of `MEMORY.md`, the index the bot reads at the start of each task. A bot can hold 500 notes; past that it has to update an existing one. The **Memory** tab on the bot's page shows what it has kept. In a step sent from a linked machine without Full access, `remember` is refused: see [Link another environment](./remote-access.md#link-another-environment).

### Main chat

Clicking a bot opens its main chat: one thread per bot, that Yunoo creates the first time and opens again on every click after. It runs in `chat/` inside the bot's folder (see [Where it lives](#where-it-lives)), with no project, worktree or branch, on the bot's model, effort and permissions. When you change those on the bot, its main chat takes them too; a mode you pick in the chat yourself stays until then. A change to another provider waits while the main chat is working: the chat keeps its provider and takes the new one at your next change to the bot's model, effort or permissions. Only changes made in the app reach the main chat; editing a file by hand does not. A bot with no model takes your default model when its provider is Claude, Codex or OhMyPi and is set up and ready, else the first of those that is. The main chat never settles by itself, and its approvals and questions count on the bot's row in the sidebar. An archived main chat comes back when you click the bot. A deleted one, one you gave to another bot or one moved to a project is replaced by a new, empty one.

The main chat hands the work out. For a request that takes real work, the bot splits it and starts a thread for each piece with `create_threads`, without asking first. Three of them work at the same time (**Threads at once** in the bot's settings, 1 to 20); the others wait and start by themselves, in order, as soon as one is done, has failed or waits for you. Each thread it started shows on its card in the chat with its status, and a **Stop** button while it runs or waits in the queue. A waiting thread you stop leaves the queue and keeps its message. [Open it](./thread-sidebar.md#a-thread-in-the-queue) to see why it waits. When one of them waits for you, a line comes back to the main chat (_is waiting for you_) with **Reply**, and the bot wakes up to tell you. When it fails, or finishes with nothing left to do (no message waiting, no task or command still at work), a line comes back too (_failed_, _finished_) with **Open**. When the bot is at work in its main chat, or about to start, it gets these lines in the turn under way. They wait for the next turn when its agent cannot take a message mid-turn, when the turn waits for your answer, or when joining would change what the turn may do. A thread reports one finish or failure for each time the main chat hands it work: when the main chat starts it, and each time it writes to it again. What else happens in the thread (your own messages there, answers to its questions, approvals, and automatic wakes such as a pull request watch or a scheduled task) can delay that report but neither sends another nor cancels it. The bot does learn what you wrote there: with the next message its main chat gets (a command such as `/compact` does not count), it is given the name of the thread and the start of your text (500 characters, the ten latest messages), so that it stops giving outdated instructions. That never wakes it, shows nothing more in the chat, and it is told not to answer. A thread you stopped, archived or gave to another bot tells it nothing. One exception: a thread that failed on a usage limit and resumes on its own once the limit resets reports again when that resumed work ends, so the bot learns it finished. A thread you stop sends nothing back, and nothing goes to an archived main chat. A question answered before the bot got to it no longer wakes it, and its line then reads _was waiting for you_. Threads the bot starts with `yunoo_thread_launch`, in one of its projects, do not report to the main chat yet. A copy or a side chat of one of its threads reports only if the main chat wrote in it, so the ones you make send nothing back.

One request can hand out many threads that build on each other. For each thread, the bot can say which others it starts after: threads of the same request, or ones that exist. It then waits until each of them is done, meaning that its pull requests are merged or, when it has none, that it is settled. The bot can also put threads in a named group, which the sidebar shows under one heading ([sidebar](./thread-sidebar.md)). A thread it names no group for joins none. The bot is told which threads started, and what each of the others waits for. Later it can change what a waiting thread waits for, and rename a group. It cannot put back a thread that you took out of the queue: only you can start that one. It cannot change what a thread waits for once you have chosen it yourself either: it has to ask you. When a request asks for something impossible, such as two threads that wait for each other or a thread that does not exist, Yunoo refuses it and starts none of its threads.

### Where it lives

A bot is a folder on its environment's host, in `~/.yunoo/bots/<id>/`:

```text
~/.yunoo/bots/arthur/
  bot.json     name, role, picture, mainThreadId, and a copy of the settings for older versions
  SOUL.md      the instructions
  MEMORY.md    the index of the notes
  memory/      one file per note
  skills/      the bot's own skills
  chat/        where its main chat runs
```

The settings themselves live in `~/.yunoo/userdata/bot-settings/<id>.json`. The copy in `bot.json` is for an older version of Yunoo, should you go back to one: this version never reads it, so editing it changes nothing.

`picture` keeps a color and an accessory every version of Yunoo can show. When a bot looks like something older versions don't know, its real `shape`, `color` and `accessory` are in `picture.look`, which those versions ignore. A value Yunoo doesn't know is kept as it is written, and the bot shows one it knows instead.

When this version first starts, it takes each bot's settings from its `bot.json`. A bot it can't take then (a `bot.json` that doesn't read, a settings file that can't be written) runs as below, with its app rights kept for when it is taken:

- At a later start, Yunoo takes it if its `bot.json` holds the same settings as when taking them failed. If they changed since, perhaps by the bot itself, Yunoo doesn't take them on its own: the bot's page shows what they would give it and asks you to take them or start over. Until you choose, changing one of its settings opens the same choice, and a skill can't be given to it.
- When you change one of its settings, or give it a skill, while its old settings are unchanged, it starts from them and your change applies to them. A project the server gives it is kept the same way; one given while it waits for your choice is not kept, and the server's log says so.

After that:

- A bot folder without a settings file, such as one you put back from `.trash/` or copy from another computer, runs on the most cautious settings: Supervised, no merging alone, no project, no shared skill, the default model. Nothing is saved until you change one of its settings, and its page says so until then.
- A settings file that can't be read gives the same cautious settings and the same notice. When you change a setting, Yunoo keeps the damaged file beside the new one, named `<id>.json.damaged-<date>`.
- At each start, the settings of a bot whose folder is gone are set aside (`<id>.json.orphan-<date>`), so a folder made later under the same name doesn't take them. They come back when the same bot's folder does. Nothing is set aside while the `bots` folder is empty or missing, as on a disk that isn't plugged in.
- Settings you change in an older version of Yunoo, after going back to it, are not taken when you return to this one.

Deleting a bot moves its folder to `.trash/` in the same place, so nothing is erased, then removes its settings file. A folder whose `bot.json` can't be read is listed as broken and the other bots still load.

## Automations

An automation wakes a bot up without you. It is a [scheduled task](./project-settings.md#scheduled-tasks-and-webhooks) that belongs to a bot: when it fires, Yunoo starts a task for that bot with the automation's prompt, using the bot's instructions, memory, skills, model and effort.

A bot can wake up:

- **Once**, at a date and time ("check CI in 2 hours": `{ "type": "once", "runAt": "2026-12-16T16:30:00Z" }`, an ISO time in the future).
- **At a fixed time**, at a time of day, on the weekdays you pick. A fixed-time run missed by more than 10 minutes because the server was off is skipped and marked failed; a **once** or **interval** automation that came due runs once when the server comes back.
- **At an interval**, every so many minutes or hours.
- **On a webhook**, when an outside service calls the automation's URL (see [Webhook automations](./project-settings.md#webhook-automations)). A bot has no other event trigger.

### Let the bot schedule itself

Every task a bot starts is told it can schedule itself, so you can ask in plain words: "remind yourself to check the deploy in 2 hours", "every weekday at 9, triage new issues". The bot uses three tools, available in its own threads:

| Tool                    | What it does                                                                                                                       |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `schedule_task`         | Creates an automation from a `prompt` and a `schedule`, or changes one when given its `scheduledTaskId` (`enabled: false` pauses). |
| `list_scheduled_tasks`  | Lists the bot's own automations, in every project, with their next run and last result.                                            |
| `delete_scheduled_task` | Deletes one automation by its `scheduledTaskId`. It stops at once. Not one you added steps to: only you can delete it.             |

The `schedule` is one of `{ type: "once", runAt }`, `{ type: "fixed_time", timeOfDay, weekdays? }`, `{ type: "interval", everyMs }` or `{ type: "webhook" }`. The prompt is written to the bot's future self, so it has to hold everything the run needs. By default a run comes back to the thread that scheduled it; for routine work the bot sets `bindToCurrentThread: false` and each run is a task of its own. It is active right away, without your approval: the bot is told to say so, with when it next runs, and to schedule only when your message or its instructions call for it. A webhook automation's URL is in **Settings → Scheduled tasks**; the bot doesn't see it.

A bot only sees and changes its own automations. It can't create one for another bot, and it can't touch yours. It can't turn back on what it did not pause itself, such as one you paused or that **Pause all** stopped: it can still change it, and has to ask you to turn it on in the app. This is a guardrail for a bot that errs, not a security boundary.

### Limits

|              | A bot's own automations                                                                               | When you create them |
| ------------ | ----------------------------------------------------------------------------------------------------- | -------------------- |
| **Active**   | 20 per bot. A new one is refused until the bot deletes or pauses one. Paused automations don't count. | No limit.            |
| **Interval** | At least 15 minutes. A shorter one is refused with "Bots can't run more often than every 15 minutes." | Down to 1 minute.    |

### Where you see and edit them

The bot's page has an **Automations** tab with all of the bot's automations. From there you can edit, pause, resume, run now (not for webhooks), or delete each one, and **New automation** creates one for this bot, in its first project. An empty tab says the bot has no automations yet and suggests asking it to schedule something. The same automations also show in **Settings → Scheduled tasks**, with the bot's name next to the title ([the **Bot** field](./project-settings.md#scheduled-tasks-and-webhooks) there sets who an automation belongs to). They are in the **Automations** page too, where you can add steps around the prompt, such as a condition or a message to you.

### How a run goes

- **It runs on the bot's environment**, the machine its folder is on. The environment has to be running, but the Yunoo app doesn't: a server kept alive as a [background service](./background-service.md) runs automations with the app closed. A **once** automation that came due while the environment was off runs when it reconnects.
- **Each run starts like a task of the bot.** The bot's current model, effort and permissions are read again at every run, in a worktree. The permission is capped by the one the automation was saved with, so a bot can't schedule itself into more access than it has.
- **A bound thread keeps its own mode.** An automation bound to a thread continues that thread in the mode the thread already has. The bot's permission applies only when the thread is created, so a bot switched from Full access to Supervised later still runs a bound automation in the thread's mode. Unbind it, or recreate the thread, to pick up the change.
- **A run that starts a new thread needs a usable bot.** A model from a provider bots don't run on (anything but Claude, Codex or OhMyPi), or from a provider that isn't configured on the server, fails each run that starts a new thread. So does a bot that is gone, and that one also pauses the automation. The unsupported-provider failure doesn't pause it, so fix the bot's model or pause it yourself. A run bound to an existing thread continues that thread as it is and skips these checks.
- **Deleting a bot deletes its automations**, and the delete dialog says how many.

## Templates

While you have no bot, The team page offers four starting points. Each one fills in the role, the color and the accessory, and you choose the name.

| Template      | Role              | Good for                               |
| ------------- | ----------------- | -------------------------------------- |
| **Web dev**   | Web developer     | Front end, accessibility.              |
| **Reviewer**  | Code reviewer     | Reading every pull request.            |
| **Backend**   | Backend developer | API, database, migrations.             |
| **Team lead** | Team lead         | Splitting issues and handing them out. |

### Team lead

The first three are a role and a look, nothing more. **Team lead** also writes the bot's instructions and three skills. It comes named Hugo, in cream, with glasses.

![The team lead reads an issue, splits it into tasks, sends each task to the bot whose role fits, and asks you when a task waits on a decision](./images/bot-team-lead.svg)

Its instructions say that it leads and never does the tasks itself: it reads an issue with `read_issue`, splits it, and hands each task to the bot whose role fits. It never writes code, commits, pushes or merges; merging stays with you. The skills are:

- `split-issue`: cut an issue into small tasks that one bot can finish alone, each with a title, what to do and what done looks like. The tasks are created with `create_issue` and linked to the parent with `link_issue`.
- `assign-task`: pick a bot from the team by role and write to it with `send_to_bot`, type `handoff`. Never give two bots tasks that touch the same files.
- `ask-owner`: when a task waits on a decision only you can make, end the turn with a message to you: which task, the options, and the one it would pick. It hands nothing out until you answer.

Only the bots on your team can take a task. When none fits the role, the team lead says so instead of keeping the work.

The template reads issues from the project's tracker (GitHub, Linear and the others in [Source control](./source-control.md)). For issues kept by Yunoo itself, see [Issues](./issues.md).

## Working with a bot

- **Start a task**: pick the bot in the composer's bot picker, or type `@` and choose a bot to put `bot:<id>` in your message.
- **Give a thread to another bot**: pick another bot, or **No bot**, in the composer's bot picker, or use **Switch bot** in the thread's menu (right click on its tab or in the sidebar). The thread takes the new bot's model, effort and permissions and stays in its worktree and branch. Its next turn opens a new session that starts from a summary of the conversation, with the new bot's instructions, memory and skills; the old bot's notes stay with the old bot. From **Switch bot**, that turn starts on its own about a second later: the bot says where the work stands and proposes the next step. It is told to change nothing and start nothing before you answer. It waits for your message instead when you pick it in the composer, when the thread has no message yet or is archived, or when its provider isn't ready. If you switch several times in a row, only the last bot starts. Automations bound to the thread go on under the new bot. A bot can't be switched while the thread works or waits on an answer, and only bots of the thread's environment are offered. An environment on an older Yunoo says it needs an update.
- **See what it's doing**: the bot's page has **Profile**, **Threads**, **Between bots**, **Automations** and **Memory** tabs. Between bots lists every message it sent or received, with filters for direction and type.
- **Answer it**: when a bot needs a decision it lands in the [Inbox](./inbox.md). A bot is told to decide alone what is technical or easy to undo, and to say what it decided. It is told to ask you about a serious doubt on the product or the business, spending money, releasing something to the public, or something that can't be undone, and whenever the task is personal or is about getting your opinion. To be asked about more, write it in the bot's instructions: what they tell it to ask still holds. It is also told to merge a pull request only if you or its instructions say it may; [Merging alone](#merging-alone) works as before. Command approvals don't change.
- **Let bots work together**: a bot can write to its teammates ([Mail between bots](./bot-mail.md)) and pick up issues you assign to it ([Issues](./issues.md)).
