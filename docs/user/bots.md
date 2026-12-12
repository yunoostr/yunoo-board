# Bots

A bot is a named teammate you give work to. It has a role, a face (its bouille), a model, instructions, skills and a memory that lasts from one task to the next. You start a task with a bot the way you start a thread, and the bot answers in the same chat, from the same server, with the same approvals.

Bots run on Claude or Codex for now. A task that would run on a model from another provider is refused.

![A bot named Arthur, a blue bouille with the role Web developer, and the seven things you set on it: name and role, model and effort, permissions, instructions, skills, memory and projects](./images/bot-anatomy.svg)

## Create a bot

Click **+** next to **Bots** in the sidebar, or **Create my first bot** on the Bots page. You fill in:

- **Name**: up to 64 characters. yunoo derives the bot's id from it (`Arthur` becomes `arthur`, a second Arthur becomes `arthur-2`).
- **Role**: up to 120 characters, shown under the name. It also picks the first accessory for you: "designer" suggests a beret, "reviewer" or "team lead" glasses, "backend" or "devops" a hard hat, "developer" or "frontend" headphones. When no rule matches, the hint says so and you pick one yourself.
- **Color**: one of eight.
- **Accessory**: headphones, glasses, hard hat or beret.

The preview on the right updates as you type. **Create** opens the bot's page. Everything else (model, permissions, skills) has a sensible default, so a bot with just a name and a role already works.

## The bouille

The bouille is the bot's face, in the sidebar, on the Bots page and in the Inbox. Its eyes show what the bot is doing:

| Mood    | What it means                                                    |
| ------- | ---------------------------------------------------------------- |
| Idle    | Nothing running.                                                 |
| Working | One of its tasks is running.                                     |
| Waiting | One of its tasks needs your decision: a question or an approval. |
| Done    | A task finished in the last two minutes.                         |
| Error   | A task failed in the last two minutes.                           |

After two minutes a bot that finished or failed goes back to idle. The sidebar also tells you when a bot is waiting on another bot's answer (see [Mail between bots](./bot-mail.md)).

You can swap the drawn character for your own image (PNG, JPEG or WebP, up to 2 MB) in **Settings → Bots**.

## Set up what it does

Open **Settings → Bots** and pick the bot. The page saves as you go.

| Setting          | What it does                                                                                                                        |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| **Instructions** | Who the bot is and how it works. Saved to `SOUL.md` and given to the bot at the start of every task.                                |
| **Model**        | A Claude or Codex model and an effort level for the bot's new tasks. Left empty, a task uses the model it was started with.         |
| **Permissions**  | How much the bot may do without asking. This is a regular [permission mode](./permission-modes.md); new bots get **Full access**.   |
| **Projects**     | The projects the bot works on. A bot only sees the issues of its own projects, and a project is added when the bot gets work in it. |
| **Skills**       | What the bot knows how to do.                                                                                                       |
| **Memory**       | Shows the folder where the bot keeps its notes. See [Memory](#memory).                                                              |

A bot's tasks run in a worktree of their own, never in your project's main checkout.

### Skills

**Add skill** offers three sources: skills the bot already owns, skills from your Claude Code setup, and skills from the project folders. You can also write a new one (it creates `skills/<name>/SKILL.md` in the bot's folder) or import a folder that contains a `SKILL.md`. An import is refused above 5 MB, 500 files, 100 folders or a folder depth of 8, and symbolic links are not followed.

Only the skills you turned on are available to the bot. Any other skill yunoo knows about is switched off for its tasks.

### Memory

When a bot learns a preference, a decision or a lesson, it calls the `remember` tool with a topic and a note. yunoo writes the note to `memory/<date>-<topic>.md` and adds a line at the top of `MEMORY.md`, the index the bot reads at the start of each task. A bot can hold 500 notes; past that it has to update an existing one. The **Memory** tab on the bot's page shows what it has kept.

### Where it lives

A bot is a folder on the host, in `~/.yunoo/bots/<id>/`:

```text
~/.yunoo/bots/arthur/
  bot.json     name, role, picture, model, permissions, projects, skills
  SOUL.md      the instructions
  MEMORY.md    the index of the notes
  memory/      one file per note
  skills/      the bot's own skills
```

Deleting a bot moves its folder to `.trash/` in the same place, so nothing is erased. A folder whose `bot.json` can't be read is listed as broken and the other bots still load.

## Templates

While you have no bot, the Bots page offers four starting points. Each one fills in the role, the color and the accessory, and you choose the name.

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

The template reads issues from the project's tracker (GitHub, Linear and the others in [Source control](./source-control.md)). For issues kept by yunoo itself, see [Issues](./issues.md).

## Working with a bot

- **Start a task**: pick the bot in the composer's bot picker, or type `@` and choose a bot to put `bot:<id>` in your message.
- **See what it's doing**: the bot's page has **Profile**, **Tasks**, **Memory** and **Activity** tabs. Activity lists the tasks it started and finished and every message it sent or received, with filters for direction and type.
- **Answer it**: when a bot needs a decision it lands in the [Inbox](./inbox.md).
- **Let bots work together**: a bot can write to its teammates ([Mail between bots](./bot-mail.md)) and pick up issues you assign to it ([Issues](./issues.md)).
