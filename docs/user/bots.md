# Bots

A bot is a named teammate you give work to. It has a role, a face (its bouille), a model, instructions, skills and a memory that lasts from one task to the next. You start a task with a bot the way you start a thread, and the bot answers in the same chat, from the same server, with the same approvals.

Bots run on Claude, Codex or OhMyPi for now. A task that would run on a model from another provider is refused.

![Felix, a web developer, and the seven things that make a bot: name and role, model and effort, permissions, instructions, skills, memory and projects.](./images/bot-anatomy.svg)

Once it exists, [give it work](./bots-work.md), [set it up](./bots-settings.md), give it [automations](./bots-automations.md), or look at [its files](./bots-files.md).

## Create a bot

Click **New bot** at the bottom of the sidebar, or on **The team** page (**More** in the column of icons). You fill in:

- **Name**: up to 64 characters. Yunoo derives the bot's id from it (`Felix` becomes `felix`, a second Felix becomes `felix-2`).
- **Role**: up to 120 characters, shown under the name. You write it freely: nothing else follows from it.
- **Shape**, **color** and **accessory**: its face. Click one, or press **Tab** to reach a row and use the arrow keys. There are eight shapes and sixteen colors. The accessory is glasses, headphones, a hard hat, a magnifier, a beret, a flask, a tag, a pencil, a cap, or none: one is drawn at random when the page opens. A small face on a color shows that a bot of the team already wears it, and you can still take it. A bot keeps its face until you change it.

The preview shows the bot as you compose it, in each of its [moods](./bots-work.md#the-bouille), and small, next to the other bots of the environment it will live on. The moods are only there to look at. **Surprise me** changes the shape, the color and the accessory, never the name or the role. **Import a photo** uses your own image instead (PNG, JPEG or WebP, up to 2 MB); picking a shape, a color or an accessory goes back to the drawn face.

<details>
<summary>On a phone or a tablet</summary>

On a phone, open **The team** and tap **+**, or start a new message and choose **New bot** after the faces. On a tablet, tap **+** on the Bots tab. The bot, its name and its role are at the top, with a **Shape**, a **Color** and an **Accessory** tab under them, and **Surprise me** in the header. A photo is imported from the web or the desktop app. An environment whose server is older than 0.8.0 keeps only a round bot, eight of the colors and some of the accessories, so the phone offers just those there.

</details>

**Create** opens the bot's page. Leaving the page without it adds nothing. If the bot is created but its photo or a skill of its [template](#templates) can't be added, a message says which one, and you can add it from the bot's settings.

With more than one environment connected, **New bot** also asks for an **Environment**, see [Which environment a bot lives on](#which-environment-a-bot-lives-on). Everything else (model, permissions, skills) has a sensible default, so a bot with just a name and a role already works.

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

![The team lead takes one issue, splits it into tasks, and gives each one to the bot whose role fits: web developer, backend developer or code reviewer.](./images/bot-team-lead.svg)

Its instructions say that it leads and never does the tasks itself: it reads an issue with `read_issue`, splits it, and hands each task to the bot whose role fits. It never writes code, commits, pushes or merges; merging stays with you. The skills are:

- `split-issue`: cut an issue into small tasks that one bot can finish alone, each with a title, what to do and what done looks like. The tasks are created with `create_issue` and linked to the parent with `link_issue`.
- `assign-task`: pick a bot from the team by role and write to it with `send_to_bot`, type `handoff`. Never give two bots tasks that touch the same files.
- `ask-owner`: when a task waits on a decision only you can make, end the turn with a message to you: which task, the options, and the one it would pick. It hands nothing out until you answer.

Only the bots on your team can take a task. When none fits the role, the team lead says so instead of keeping the work.

The template reads issues from the project's tracker (GitHub, Linear and the others in [Source control](./source-control.md)). For issues kept by Yunoo itself, see [Issues](./issues.md).

## Which environment a bot lives on

A bot lives on one [environment](./remote-access.md): this computer, or a server you connected such as a [VPS](./vps.md). Its folder, its memory, its mail, its skills and its tasks all stay on that environment, and the bot only works on the projects of that environment. A bot made on your VPS keeps working while your computer is off.

<details>
<summary>What the Environment menu shows</summary>

You choose the environment when you create the bot:

- With one environment, there is nothing to choose and the page doesn't mention it.
- With at least two connected environments that let you create bots, **New bot** shows an **Environment** menu. It starts on your primary environment when there is one that lets you create bots, otherwise on the first connected environment that does. In this menu, an environment that doesn't allow it is listed greyed out: "You can't create bots on ...".
- Next to the menu, or without it when the bot would live on an environment other than your primary one, a line says that the bot's folder, tasks and mail live there. If Claude, Codex or OhMyPi isn't set up on that environment, the same place warns you that the bot can't take tasks until one is (sign in under **Settings → Providers**). With no menu and the primary environment chosen, the page says nothing about environments.

</details>

Once created, the environment is fixed: a bot can't move to another environment. To have the same bot elsewhere, create a new one there. Two bots can share an id such as `felix` when they live on different environments.

The team page, the sidebar, the home screen and Settings → Bots (for the scope you picked) list the bots of every connected environment together. The name of a bot's environment appears next to it only when the list holds bots from more than one environment. A task you give a bot runs on its environment, in one of its projects there, and `@` in a thread offers the bots of that thread's environment.

When an environment disconnects, its bots leave the lists and a line at the top says "... is disconnected. Its bots are hidden until it reconnects." They come back with it. To set one up from scratch, follow [Install Yunoo on a VPS](./vps.md) and then [create the bot](#create-a-bot) on it.
