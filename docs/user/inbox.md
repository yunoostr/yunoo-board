# Inbox

Your bots work in parallel, and some of what they do needs you: a question only you can answer, a command waiting for approval, a plan to read, a pull request to merge. The Inbox collects all of it in one place, so you don't open ten threads to find the one that's stuck.

Open it from the **Inbox** icon in the row at the bottom of the sidebar, between Settings and Pull requests. When something waits for you, a blue badge shows how many decisions wait (99+ past 99). On Pull requests, Issues, Bots and the other pages that show **Back** there, the icon stays beside **Back**.

![Decisions from bots land in For you and are counted by the sidebar badge; once you decide they move to Done.](./images/inbox-flow.svg)

## What lands there

Four kinds of item need a decision from you.

| Item                 | What happened                                                                                                                                                                                                                                                                                                                                                                                                   | What you do                                                                              |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| **Plans to approve** | A bot assigned to an [issue](./issues.md) posted its plan.                                                                                                                                                                                                                                                                                                                                                      | **Approve plan**, or **Request changes** with a note.                                    |
| **Ready to merge**   | A pull request linked to a bot's thread is ready: open, not a draft, checks passing, no conflict, no unresolved remark (outdated ones count), approved on its latest commit (on GitHub, or by a bot in Yunoo) with no change requested on GitHub, and no bot at work on it in any thread, none running and none waiting for its checks. Hosts other than GitHub never show it, since they don't report reviews. | Read the summary, **Open diff**, then **Merge**.                                         |
| **Questions**        | An agent asked you something and is waiting.                                                                                                                                                                                                                                                                                                                                                                    | Pick an option (the one the agent recommends comes first) or type your own answer.       |
| **Approvals**        | An agent wants to run a command, change a file or use one of your apps and needs your OK.                                                                                                                                                                                                                                                                                                                       | **Approve**, **Deny**, or **Always allow in this project** when the thread can offer it. |

A ready pull request leaves For you only when its bot may merge it alone: the bot of its thread has the right to merge alone, the thread is not one another agent opened, and its ticket's issue is labelled `risk:low` or `risk:medium`. It then counts among the other topics, and the bot squash-merges it on the commit the ready rule checked, then says so in its thread. Only a pull request the thread opened, in the project's repository, is merged this way, and the issue's labels are read again from the tracker right before; a pull request an agent linked to the thread comes to you. If that merge fails (a conflict, a check, a new commit), the pull request comes back to For you with the reason, and the bot doesn't try that commit again. Turn the right on in **Settings → Bots → Merge risk:low and risk:medium pull requests alone**; it is off for every bot until you do. Without the right, with no linked issue, no risk label, or an issue the tracker can't read, the pull request counts as `risk:high` and comes to you.

A ticket (an issue, else a pull request, else the thread) shows one item at a time, its most urgent: an approval first, then a question, a plan, a pull request to merge. The next one shows once you decide.

What bots write to each other never lands here ([Mail between bots](./bot-mail.md)); only a server that has not been updated yet still asks you about it, under **Between bots**.

When a bot asks to use one of your apps, a card shows what will be sent: the account, the people it goes to, the whole text, and every other field under the app's own name. You allow that one call; if you refuse, nothing is sent.

Questions and approvals also appear for threads no bot runs, so the Inbox covers any thread on your server. A thread another agent started on your behalf sends its questions to that agent first, but its approvals still come to you, since nobody else can give them.

A [workflow](./workflows.md) written in code that asks you something shows its question here too, on the web and on desktop: pick an answer, with a reason where one is needed, or **See the run** first. Answered here, on the run's page or from another device, it leaves the list everywhere. If two answers go out at once, only the first counts, and the other person is told so. A connection without the right to answer sees the question without its buttons. These questions are not kept in Done: the run keeps its answer.

When something stops the apps you gave your bots, one message says so here, on the web and on desktop, however many bots use them:

- **A connection has expired or stopped.** It names the bots that can no longer use the app; they keep their access. **Reconnect** signs you in again, and the message goes away by itself once that is done, or once you disconnect the account. Yunoo gives the day it saw it, since Composio does not say when it happened.
- **Your Composio plan has no calls left.** It lists the apps that are paused. Linear, GitHub and Jira go on, since Yunoo connects them itself. Composio does not say when your plan starts again, so no date is shown: Yunoo tries again when a bot needs an app, every 15 minutes at most, and the message goes away once a call works. **Got it** puts it away on all your devices.

A connection that can only read sees these messages without their buttons. They are not kept in Done.

## Tabs

- **For you** lists the decisions still open, newest first, with the count next to the tab name. Each line shows the bot, the ticket in small grey text, the question and its age. A blue dot marks an item you haven't opened. Under the lines, "N other topics are moving without you" counts the tickets with nothing for you where a bot is at work or a ready pull request waits for its bot to merge it; they are not listed.
- **Done** lists the decisions you took, latest first, each with a sentence saying what you decided, such as "You merged PR #362". It keeps the last 100.

You don't have to decide in the Inbox. If you answer a question, approve a command or merge a pull request from the thread itself, the item moves to Done on its own.

## The badge

The number on the sidebar entry counts every decision still open, read or not. Nothing in Done counts. It reaches zero when nothing waits for you.

Opening an item marks it read but doesn't change the count. The count only drops when you decide.

## Keys

Press `j` and `k` to move to the next and previous item when no text field has the focus.

## Several environments

The Inbox reads every connected [environment](./remote-access.md): this computer and the servers you added, such as a [VPS](./vps.md). Questions, approvals, plans and the rest from all of them land in the same list, sorted the same way, and the badge counts all of them.

- When the list holds items from more than one environment, each item shows the name of its environment. With one, nothing changes on screen.
- What you do goes to the item's own environment: an answer, an approval, a merge or a plan decision reaches the server where the bot runs.
- When an environment disconnects, its items leave the list and the badge, and a line at the top says "... is disconnected. Its items are hidden until it reconnects." They come back when it does.

## Push notifications

A phone with the Yunoo app registered on an environment gets a notification when a decision or a ready pull request reaches that environment's Inbox, with the badge of its count. For a decision from a bot, the title carries the bot's name ("Ada is waiting for your decision"); otherwise it is generic. The text is the item's headline as the Inbox shows it (the question or decision, or the pull request's title), on one line and cut at about 150 characters. That title, text, the badge count and identifiers pass through Expo, Apple and Google; no message, thread title or other context does, and the rest stays on your machines. The sentences the app writes itself, such as "Let Ada run this command?", follow the phone's language (English or French); a question from an agent or a pull request title is sent as written. The server sends through Expo's push service, so it needs Internet access; without it, the Inbox works the same and the server logs that the notification was dropped. If the Expo project has "enhanced security for push notifications" turned on, set its access token in `YUNOO_EXPO_ACCESS_TOKEN` in the server's environment.

The app never asks for the permission at launch. Until it has been asked, the top of the Inbox tab shows a line, "Get notified when a bot is waiting for your decision", with a "Turn on" button that opens the system's request; a refusal makes the line disappear, and the system's notification settings turn it back on. Once the permission is granted, the app registers the phone with every connected environment, again whenever a machine reconnects, a new environment is paired or the phone gets a new push token, and asks an environment to forget the phone when it is removed or switched off (switching it on again registers the phone again). A registration or token request that fails rests for 45 seconds, then is tried again by itself, and again when the app comes back to the foreground; a machine that keeps refusing is asked every 2 minutes, then every 5, until one attempt works. A server too old to know push registration is left alone for the rest of that connection, with no error, and asked again when the machine reconnects; the phone gets no notifications from it. A build without an EAS project id (a local build) registers nothing.

Touching a notification opens the item's page, also when the app was closed. If the item is already done or its machine no longer lists it, the chat of its thread opens instead; if the environment is no longer linked, the Inbox tab does. When the machine does not answer, the item's page says so and offers to retry. A notification opens once, not again on each return to the app. While the app is open, an inbox item makes no banner: the list and the tab's badge update by themselves. The badge of the app icon is the Inbox tab's count, set again each time the app opens; with a decision made on every item it falls to zero. With several environments, a notification that arrives while the app is closed carries only the count of the machine that sent it, and the app corrects it on opening.

Settings > Notifications shows the system permission (with "Turn on" before the system has been asked, "Open Settings" once it is refused) and one switch per kind: decisions to make and ready pull requests, both on by default and greyed out until the permission is granted. A switch registers the phone again with the new choice on every environment that answers, and is kept on the phone: an environment that is away gets the choice when it reconnects, and one paired later starts with it. The switches wait while the change is sent. If a connected environment cannot take it, the switch goes back and the page says so.

A push token belongs to one session at a time: registering a token that another session of the same environment already holds takes it over, which is what a phone that pairs again needs. The phone that registered first then stops getting notifications from that environment, with no error on either side.
