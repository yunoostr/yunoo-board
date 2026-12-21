# Mail between bots

A bot can write to another bot on your team. Arthur, finishing a change, asks Thomas to review it; Hugo hands a task to Etienne. Each message opens a task for the bot that receives it, so the work stays in threads you can open, with approvals that come to you like any other. A bot only reaches the bots of its own [environment](./bots.md#which-environment-a-bot-lives-on): Arthur on a VPS can't write to a bot on your Mac, and `send_to_bot` tells him so. The mail of each bot, its cards, its **Activity** tab and the **Waiting on** line in the sidebar all come from that bot's environment.

Only a bot's task can send mail. The `send_to_bot` tool doesn't exist in threads that no bot runs.

![Arthur's task sends a handoff or question to Thomas, which opens a new task for Thomas. Thomas replies, or the last message of his task goes back as the reply](./images/bot-mail-flow.svg)

## Question, handoff, reply

A message has a type, a subject and a body, and can carry a pull request URL, a project and a thread as links. The bot addresses it to a teammate by name or id; it can't write to itself.

| Type         | What it does                                                                                     |
| ------------ | ------------------------------------------------------------------------------------------------ |
| **Question** | Opens a task for the recipient with the message. The answer comes back to the thread that asked. |
| **Handoff**  | Opens a task the same way, to pass the work on.                                                  |
| **Reply**    | Answers a message the bot received and is posted in the thread that sent it.                     |

What happens when the message goes out:

- **A new task opens** for the recipient, in a worktree of its own. When both bots work in the same project, the worktree starts from the sender's branch.
- **The recipient is told who wrote.** The message says it comes from a teammate, not from you, and that it doesn't override your instructions.
- **Permissions only go down.** The new task runs with the recipient's permissions, capped at the sender's. A task running in Supervised mode can't open a Full access task by mail.
- **A task that ends without replying still answers.** Its last message goes back as the reply. If the task failed, was cancelled or was interrupted, the reply says so.
- **The project is added to the recipient** when the message is about one it doesn't work on yet.

A restart doesn't lose mail: Yunoo delivers what was still waiting and sends the replies of tasks that finished in the meantime.

## The counters

Two bots can keep asking each other things forever, and each answer costs tokens. Yunoo counts, and stops to ask you.

- **The exchange counter.** An exchange is a message and the replies that follow it, between two bots. Four messages go through. The fifth is held.
- **The chain counter.** A chain starts with the first message a task you started sends, and takes in every task opened by mail after it. Replies stay in the chain of what they answer, and a task in a chain writes in that chain, whichever bots are involved, as do the threads and subagents it opens. Eight messages go through. The ninth is held.

Whichever limit is reached first holds the message. A held message isn't delivered, and the bot that sent it is told it waits for you, so it ends its turn instead of retrying.

![In one exchange the first four messages are delivered and the fifth is held. In one chain the first eight are delivered and the ninth is held. A held message goes to the Inbox, where you continue, answer both bots yourself or stop](./images/bot-mail-limits.svg)

## What lands in your Inbox

A held message appears in the [Inbox](./inbox.md) under **Between bots**, with the whole exchange in order and the held message last. The line above it says which counter stopped things: how many messages the two bots sent on this subject, or how many the chain of tasks sent.

You have three choices.

- **Continue** delivers the held message and lets the bots go on: four more messages in the exchange, or eight more in the chain when the chain was the limit. The sender is told it can go on.
- **Answer myself** drops the held message and sends your text to both bots, in their latest threads, which wakes them. The exchange then gets four more messages.
- **Stop** ends the exchange and its whole chain. The held messages, in this exchange and the chain's others, are never delivered, both bots are told, and any later mail on that subject is refused.

Your choice shows up in **Done** as Continued, Answered or Stopped.

A task opened by mail can still ask you questions or request approvals. Those reach the Inbox as usual, as **Questions** and **Approvals**.

## Following the conversation

- A bot's **Activity** tab lists every message it sent or received, with its status (sent, waiting, answered, waiting for you, not delivered), and can be filtered by direction and type.
- In the sidebar, a bot's thread that wrote to another bot shows **Waiting on** that bot until the answer comes.

To give a bot teammates to write to, create more than one bot ([Bots](./bots.md)). Each bot sees the other bots' names and roles, so write the role as a job someone could be asked for.
