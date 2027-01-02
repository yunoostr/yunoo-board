# Work with a bot

Give a bot work, follow it, and answer it.

## Working with a bot

- **Start a task**: pick the bot in the composer's bot picker, or type `@` and choose a bot to put `bot:<id>` in your message.
- **Give a thread to another bot**: pick another bot, or **No bot**, in the composer's bot picker, or use **Switch bot** in the thread's menu (right click on its tab or in the sidebar). The thread takes the new bot's model, effort and permissions and stays in its worktree and branch. Its next turn opens a new session that starts from a summary of the conversation, with the new bot's instructions, memory and skills; the old bot's notes stay with the old bot. From **Switch bot**, that turn starts on its own about a second later: the bot says where the work stands and proposes the next step. It is told to change nothing and start nothing before you answer. It waits for your message instead when you pick it in the composer, when the thread has no message yet or is archived, or when its provider isn't ready. If you switch several times in a row, only the last bot starts. Automations bound to the thread go on under the new bot. A bot can't be switched while the thread works or waits on an answer, and only bots of the thread's environment are offered. An environment on an older Yunoo says it needs an update.
- **See what it's doing**: the bot's page has **Profile**, **Threads**, **Between bots**, **Automations** and **Memory** tabs. Between bots lists every message it sent or received, with filters for direction and type.
- **Answer it**: when a bot needs a decision it lands in the [Inbox](./inbox.md). A bot is told to decide alone what is technical or easy to undo, and to say what it decided. It is told to ask you about a serious doubt on the product or the business, spending money, releasing something to the public, or something that can't be undone, and whenever the task is personal or is about getting your opinion. To be asked about more, write it in the bot's instructions: what they tell it to ask still holds. It is also told to merge a pull request only if you or its instructions say it may; [Merging alone](./bots-settings.md#merging-alone) works as before. Command approvals don't change.
- **Let bots work together**: a bot can write to its teammates ([Mail between bots](./bot-mail.md)) and pick up issues you assign to it ([Issues](./issues.md)).

## Main chat

Clicking a bot opens its main chat: one thread per bot, that Yunoo creates the first time and opens again on every click after. It runs in `chat/` inside the bot's folder (see [Where it lives](./bots-files.md)), with no project, worktree or branch, on the bot's model, effort and permissions.

<details>
<summary>How it picks its model, and when it comes back</summary>

When you change those on the bot, its main chat takes them too; a mode you pick in the chat yourself stays until then. A change to another provider waits while the main chat is working: the chat keeps its provider and takes the new one at your next change to the bot's model, effort or permissions. Only changes made in the app reach the main chat; editing a file by hand does not. A bot with no model takes your default model when its provider is Claude, Codex or OhMyPi and is set up and ready, else the first of those that is. The main chat never settles by itself, and its approvals and questions count on the bot's row in the sidebar. An archived main chat comes back when you click the bot. A deleted one, one you gave to another bot or one moved to a project is replaced by a new, empty one.

</details>

The main chat hands the work out. For a request that takes real work, the bot splits it and starts a thread for each piece with `create_threads`, without asking first. Three of them work at the same time (**Threads at once** in the bot's settings, 1 to 20); the others wait and start by themselves, in order, as soon as one is done, has failed or waits for you. Each thread it started shows on its card in the chat with its status, and a **Stop** button while it runs or waits in the queue. A waiting thread you stop leaves the queue and keeps its message. [Open it](./thread-sidebar.md#a-thread-in-the-queue) to see why it waits. When one of them waits for you, a line comes back to the main chat (_is waiting for you_) with **Reply**, and the bot wakes up to tell you. When it fails, or finishes with nothing left to do (no message waiting, no task or command still at work), a line comes back too (_failed_, _finished_) with **Open**. When the bot is at work in its main chat, or about to start, it gets these lines in the turn under way. They wait for the next turn when its agent cannot take a message mid-turn, when the turn waits for your answer, or when joining would change what the turn may do.

<details>
<summary>When a thread reports back, and when it does not</summary>

A thread reports one finish or failure for each time the main chat hands it work: when the main chat starts it, and each time it writes to it again. What else happens in the thread (your own messages there, answers to its questions, approvals, and automatic wakes such as a pull request watch or a scheduled task) can delay that report but neither sends another nor cancels it. The bot does learn what you wrote there: with the next message its main chat gets (a command such as `/compact` does not count), it is given the name of the thread and the start of your text (500 characters, the ten latest messages), so that it stops giving outdated instructions. That never wakes it, shows nothing more in the chat, and it is told not to answer. A thread you stopped, archived or gave to another bot tells it nothing. One exception: a thread that failed on a usage limit and resumes on its own once the limit resets reports again when that resumed work ends, so the bot learns it finished. A thread you stop sends nothing back, and nothing goes to an archived main chat. A question answered before the bot got to it no longer wakes it, and its line then reads _was waiting for you_. Threads the bot starts with `yunoo_thread_launch`, in one of its projects, do not report to the main chat yet. A copy or a side chat of one of its threads reports only if the main chat wrote in it, so the ones you make send nothing back.

</details>

<details>
<summary>Threads that wait for each other</summary>

One request can hand out many threads that build on each other. For each thread, the bot can say which others it starts after: threads of the same request, or ones that exist. It then waits until each of them is done, meaning that its pull requests are merged or, when it has none, that it is settled. The bot can also put threads in a named group, which the sidebar shows under one heading ([sidebar](./thread-sidebar.md)). A thread it names no group for joins none. The bot is told which threads started, and what each of the others waits for. Later it can change what a waiting thread waits for, and rename a group. It cannot put back a thread that you took out of the queue: only you can start that one. It cannot change what a thread waits for once you have chosen it yourself either: it has to ask you. When a request asks for something impossible, such as two threads that wait for each other or a thread that does not exist, Yunoo refuses it and starts none of its threads.

</details>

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

## Order and groups

Drag a bot to rank it, in the sidebar or in **Settings → Bots**: both show the same order. In **Settings → Bots**, **New group** adds a group (a "pôle"), and each group's **…** menu renames or deletes it. A bot belongs to at most one group. Move it by dragging it onto a group, from the **…** menu of its row in Settings, or with a right click on it in the sidebar, **Move to group**, where **New group…** creates one on the spot. Deleting a group keeps its bots, which go back to no group.

In the sidebar the bots without a group come first, then each group under its name. Click a group's name to fold it; it stays folded after a restart. The order and the groups are saved on the environment, so a Mac and a VPS each keep their own, and every device that connects to one sees the same.

The threads of the open bot are tabs above the conversation, its main chat first. **⌄** (**Other threads**) after the tabs searches and lists the threads that have no tab, with the subagents of each, and says how many wait for your answer.

<details>
<summary>Which threads count, and for whom</summary>

Side chats and workflow steps are not listed there. Only tasks count in the bot's totals, not their subagents. Threads a bot's agent opens with `create_threads` (its workers) are threads of the bot like the others, each with its own subagents; a worker follows its launcher if you move that one to another bot. Workers and subagents run as the bot, with its instructions, memory and model, and write in the [mail chain](./bot-mail.md) of the thread that opened them. A copy of a worker (a fork) stays a worker of the same launcher and writes in the same chain. Their questions, ready pull requests and previews reach the Inbox with the bot's face, but not their result, which goes back to the thread that opened them. They move the bot's face but do not count in its totals or its Tasks tab. Workers opened before this release are not linked to their launcher and do not show under the bot.

</details>
