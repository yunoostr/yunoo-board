# Issues

Yunoo keeps its own issues, next to your projects, for the work you want to hand to a bot. An issue has a title, a description, a status, a priority, labels and an assignee, and it's numbered per project (`YUN-12`). Assign it to a bot and the bot reads it, writes a plan and waits for your go before it touches anything.

One page lists them all. Open **Issues** with the round button at the bottom of the sidebar, or **Open issues** in the command palette. Yunoo issues sit in their own **Yunoo** group, next to those of GitHub, GitLab, Linear and Jira, which stay where they are on their tracker ([Source control](./source-control.md)). The **Filter by source** menu narrows the page to one source.

Choose **Yunoo** in that menu for the Yunoo issues alone, with the views, the filters and the board described below. In the group on the full list, the **Open** and **Closed** tabs, the people filter, the sort and the search apply to Yunoo issues as well, and so do the projects you hide with **Filters**. Yunoo issues have no GitHub-style labels or assignees to match, so the group steps aside while a label or assignee filter is on, and when you narrow the page to one tracker. **New issue** in the page header creates a Yunoo issue; it reads **New Yunoo issue** while trackers share the page. The source you pick is not remembered: opening Issues again starts on the full list. The old `/yunoo-issues` addresses open the Yunoo source of this page.

![You assign an issue to a bot. The bot plans without changing anything and posts its plan, which lands in your Inbox. If you approve, the bot works and opens a pull request and the issue moves to In Review. If you request changes, the bot plans again](./images/issue-plan-flow.svg)

## Create and organise issues

**New issue** asks for a title and a project (every issue belongs to one), and optionally a description in Markdown, a status, a priority, an assignee and labels. The number comes from the project: its key is the first three letters of the project's name (`ISS` when the name has none), then a counter.

| Field        | Values                                                 |
| ------------ | ------------------------------------------------------ |
| **Status**   | Backlog, Todo, In Progress, In Review, Done, Canceled. |
| **Priority** | No priority, Urgent, High, Medium, Low.                |
| **Assignee** | Nobody, you, or a bot.                                 |
| **Labels**   | Free text, any number.                                 |

The Yunoo source lists issues or lays them out as a board, with four ready-made views: **All issues**, **Active** (Todo, In Progress and In Review), **Backlog** and **Assigned to bots**. Filter by status, priority, assignee, creator, label or project, and **Save as view** to keep a combination. Each issue keeps its comments and an activity log of every change, including when a bot's task started or stopped.

Deleting an issue cancels it: its number, comments and activity stay.

## Assign an issue to a bot

Pick a bot in the **Assignee** menu. The menu lists the bots that already work on the project first, then the others; choosing one of those adds the project to the bot.

Assigning starts a task for the bot, with the issue as its first message. The task runs in a worktree of its own and in **Supervised** mode whatever the bot's usual permissions are: the bot may read the issue, its comments and the code, and post comments, but an edit or a command waits for your approval.

The bot is asked to do one thing: plan. It reads the issue with the `yunoo_issues` tool, looks at the code the issue touches, and posts a comment on the issue saying what it will change, where, and how it will check the result. Then it stops. If it ends its turn without commenting, Yunoo posts its last message as the comment. When the task can't start at all, for example because the bot has no model and the project has no default, the bot comments the reason on the issue.

## The plan reaches your Inbox

The plan shows up in the [Inbox](./inbox.md) under **Plans to approve**, and the issue's page shows the bot's task and its pull request once there is one. The bot's task is waiting, not working, and the issue stays where it was.

- **Approve plan** resumes the same task. The bot gets back the permissions you gave it (an administrator's [managed policy](./managed-policy.md) still applies), the issue moves to **In Progress**, and the bot does the work. When it is done it commits, pushes the branch and opens a pull request. Yunoo links the pull request to the issue and moves the issue to **In Review**. If the bot can't open a pull request it says why in a comment.
- **Request changes** needs a note. The note is posted on the issue as your comment and sent to the bot, which plans again. The new plan arrives as a new item.

If the planning run failed or was stopped before a plan was posted, the bot comments on the issue to say so, and the item in the Inbox only offers **Request changes**: answering it makes the bot plan again.

The pull request then reaches you as **Ready to merge** once its checks pass. Merging is always yours.

## Issues on several environments

Each [environment](./remote-access.md) keeps its own issues, next to its own projects. The **Issues** page lists the issues of every connected environment together, and shows an issue's environment only when the list holds issues from more than one. With one environment, nothing changes.

- **New issue** lists the projects of every environment, the primary one first, and creates the issue on the environment of the project you pick. An issue stays on that environment.
- Only the bots of that environment can take the issue: the **Assignee** menu lists them and no others. If you change the project to one on another environment, an assigned bot that doesn't exist there is unassigned.
- A saved view belongs to one environment and shows that environment's issues only. **Save as view** asks which one when there are several.
- The bot's plan reaches the [Inbox](./inbox.md) and its pull request shows on the issue, all on the issue's environment.
- When an environment disconnects, its issues leave the list and a line at the top says "... is disconnected. Its issues are hidden until it reconnects."

## Linear links in a message

A Linear link in a message shows the name of its issue or project, from the copy of Linear that Yunoo keeps for the Issues page. This works with several Linear accounts, and showing a message never asks Linear anything. When the page is not in that copy, or no account is connected, the name is read from the address, and the card you see on hover says so. The card also shows the issue's status and who has it. A name that arrives after the message is drawn replaces the first one. It is cut short only when all of it would add a line to the message; the card has it in full.

Finding in a thread looks for the name an address spells, or for the text you or an agent wrote. A name only Linear knows is not searched.

## Taking a bot off an issue

Unassigning the bot, or moving the issue to Done or Canceled, stops its task. Yunoo asks you to confirm a status change that would stop one. A plan still waiting in the Inbox is closed as Stopped.

## Bots and issues

A bot can also use issues on its own. The `yunoo_issues` tool lets it list, read, create, comment on and change the status of issues, but only in the projects it works on. Issues it opens show it as their creator in the activity log.
