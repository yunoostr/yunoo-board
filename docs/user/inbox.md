# Inbox

Your bots work in parallel, and some of what they do needs you: a question only you can answer, a command waiting for approval, a plan to read, a pull request to merge. The Inbox collects all of it in one place, so you don't open ten threads to find the one that's stuck.

Open it from the **Inbox** entry in the sidebar. When something waits for you, the entry shows a count.

![Decisions from bots land in Needs you and are counted by the sidebar badge; once you decide they move to Done. Finished tasks and ready previews go to Updates and are never counted](./images/inbox-flow.svg)

## What lands there

Five kinds of item need a decision from you. They are listed in this order when you group by type.

| Item                 | What happened                                                                                                                                                                                                                                                                                                                                                                                                                | What you do                                                                              |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| **Plans to approve** | A bot assigned to an [issue](./issues.md) posted its plan.                                                                                                                                                                                                                                                                                                                                                                   | **Approve plan**, or **Request changes** with a note.                                    |
| **Between bots**     | Two bots reached the message limit of an exchange ([Mail between bots](./bot-mail.md)).                                                                                                                                                                                                                                                                                                                                      | **Continue**, **Answer myself**, or **Stop**.                                            |
| **Ready to merge**   | A pull request linked to a bot's thread is open, not a draft, has passing checks, no conflicts and no unresolved review conversation (outdated ones count), is approved on its latest commit (on GitHub, or by a bot in Yunoo) with no change requested on GitHub, and nobody works on it in any thread: none is running, none waits for its checks. Hosts other than GitHub never show it, since they don't report reviews. | Read the summary, **Open diff**, then **Merge**.                                         |
| **Questions**        | An agent asked you something and is waiting.                                                                                                                                                                                                                                                                                                                                                                                 | Pick an option (the one the agent recommends comes first) or type your own answer.       |
| **Approvals**        | An agent wants to run a command or change a file and needs your OK.                                                                                                                                                                                                                                                                                                                                                          | **Approve**, **Deny**, or **Always allow in this project** when the thread can offer it. |

Questions and approvals also appear for threads no bot runs, so the Inbox covers any thread on your server. A thread another agent started on your behalf sends its questions to that agent first, but its approvals still come to you, since nobody else can give them.

Two more kinds are updates, not decisions:

| Update            | What happened                                                                                 |
| ----------------- | --------------------------------------------------------------------------------------------- |
| **Task finished** | A bot finished a task. The item shows the bot's last message, for a week after the run ended. |
| **Preview ready** | A page opened in a bot thread's preview finished loading.                                     |

## Tabs

- **Needs you** lists the decisions still open, with the count next to the tab name.
- **Updates** lists finished tasks and ready previews. The count is the ones you haven't read, and **Mark all read** clears it.
- **Done** lists the decisions you took, latest first, each with its outcome: Approved, Denied, Answered, Merged, Continued, Stopped or Changes requested. It keeps the last 100.

You don't have to decide in the Inbox. If you answer a question, approve a command or merge a pull request from the thread itself, the item moves to Done on its own.

## The badge

The number on the sidebar entry counts every decision still open, read or not. Updates never count, and neither does anything in Done. It reaches zero when nothing waits for you.

Opening an item marks it read but doesn't change the count. The count only drops when you decide.

## Grouping, filters and keys

On **Needs you**, group the list by type (the default), by bot or by project. The filter bar narrows it by bot, project or type and searches titles, summaries, project names and bot names. A line under the list says how many items the filters hide.

The grouping and filters are saved on the device, not on the server. Press `j` and `k` to move to the next and previous item when no text field has the focus.

## Several environments

The Inbox reads every connected [environment](./remote-access.md): this computer and the servers you added, such as a [VPS](./vps.md). Questions, approvals, plans and the rest from all of them land in the same list, sorted the same way, and the badge counts all of them.

- When the list holds items from more than one environment, each item shows the name of its environment. With one, nothing changes on screen.
- What you do goes to the item's own environment: an answer, an approval, a merge or a plan decision reaches the server where the bot runs.
- When an environment disconnects, its items leave the list and the badge, and a line at the top says "... is disconnected. Its items are hidden until it reconnects." They come back when it does.

The grouping and filters apply to the whole list.
