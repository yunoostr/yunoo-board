# Mail between bots

A bot can write to another bot on your team. Arthur, finishing a change, asks Thomas to review it; Hugo hands a task to Etienne. Each message opens a task for the bot that receives it, so the work stays in threads you can open, with approvals that come to you like any other. A bot only reaches the bots of its own [environment](./bots.md#which-environment-a-bot-lives-on): Arthur on a VPS can't write to a bot on your Mac, and `send_to_bot` tells him so. With more than one [space](./spaces.md), a bot only reaches the bots of its own space. The mail of each bot, its cards, its **Activity** tab and the **Waiting on** line in the sidebar all come from that bot's environment.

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

After a restart, Yunoo delivers the mail that was still waiting and sends the replies of tasks that finished in the meantime. Mail cut off as it was being sent goes out again, unless you turned off [Continue threads after restarts](./updating.md#continue-threads-after-restarts). A question or handoff cut off while its task was still being prepared is cancelled, and the bot that wrote it is told. A message for an archived thread waits until Yunoo starts with that thread unarchived.

Earlier versions held messages until you let them go on. After the update they leave by themselves, except in an exchange you had stopped. If the bot a message was for no longer exists, the message is marked **Not delivered**. For a question or a handoff, the bot that wrote it is told, so it doesn't wait for an answer.

## When bots loop

Bots write to each other without asking you: no exchange between them lands in your [Inbox](./inbox.md) or on your phone. Two bots could still keep asking each other things forever, and each answer costs tokens, so Yunoo stops a loop on its own.

A **chain** starts with the first message a task you started sends, and takes in every task opened by mail after it. Replies stay in the chain of what they answer, and a task in a chain writes in that chain, whichever bots are involved, as do the threads and subagents it opens. A chain can send 40 messages in any one hour. The next one is refused, and the bot that wrote it is told to finish with what it has and to say what is missing. As older messages pass the hour, the chain can write again.

The first answer to a question or handoff always goes through, so no bot waits for an answer that was refused.

![A chain sends 40 messages in an hour. The 41st is refused, and the bot is told to finish; the first answer to an open question still goes through](./images/bot-mail-limits.svg)

A refused message shows in the bot's **Activity** tab as **Not delivered**, with the reason. A loop that stays under 40 messages an hour is not stopped: open one of its threads and stop it there.

## What still comes to you

A task opened by mail can still ask you questions or request approvals. Those reach the Inbox and your phone as usual, as **Questions** and **Approvals**.

## Following the conversation

A thread that asked other bots shows a panel over the message field while it waits:

- **One line per bot** says what the bot is doing, then the first sentence of its reply. Open that line to read the whole reply, marked as written by the bot. Past four bots, one more line opens the others.
- **A bot that needs you** asks in a card of the conversation, where its question came. See [when a bot waits for you](#when-a-bot-waits-for-you). The panel then holds on one line that says who is waited for.
- **A bot that gives no news** for ten minutes is named too, without opening the panel. A bot that runs a long command, waits for a subagent or waits for you is at work, not silent. **Relaunch** interrupts its turn and wakes it with what it already has; your bot's request is not sent again. If the bot does not stop within 15 seconds, Yunoo closes its agent, and only that one, then starts it again. A relaunch that has not started after ten minutes shows as silent again, with both choices. **Continue without** tells the bot that asked to go on. The silent bot is not stopped, and its reply still arrives if it comes late.
- **You can collapse it** to one line, and it stays that way after a restart, until a bot needs you. While a bot or the thread itself asks you a question or an approval, the panel holds on one line by itself, then opens again.
- **On your phone** the panel is one line that says who is waited for, so your message field and the last reply stay in sight. Tap it to see each bot. A bot that needs you asks in a card of the conversation there too.
- **It closes** when nothing more can come: every bot replied, or the last task was stopped, archived or deleted. A task that ended keeps its line for about 20 seconds, the time for its reply to arrive.

One line of the conversation, where the bot wrote, says who it asked and what for (_I asked Thomas: which size for the poster?_), then what came back (_Thomas replies: A3 with a white border_). Bots asked together share one line (_I asked Thomas and Hugo_) that opens to one line per reply.

A device that may only read sees the questions and the silences, without the buttons.

### When a bot waits for you

A question put to you is a card in the conversation, both in the bot's own task and in the thread that waits for that bot. Its first line always says which bot asks; everything under it was written by the bot.

- **Answer** with a click or a tap on a choice, or write your own words and send them. On a computer, `Enter` sends, and after a click on the card the keys `1` to `9` pick a choice. The answer goes to the bot's task, and only the first one counts, whichever window or device sent it.
- **The message field stays yours.** What you write there is a normal message, never an answer.
- **The card is out of sight?** The line over the message field says who waits. **See the question** scrolls back to the card and, on a computer, puts the cursor in it.
- **Several bots wait at once:** one card is open and the others hold on one line. Click a line to open it.
- **Once answered,** the card folds to one line that keeps your answer. Open it to read the question again. In the thread that waited, that line stays as long as the inbox remembers the answer: the last 100 decisions.
- **On your phone,** the question and the field both stay over the keyboard while you write. What you began is still there after the app was closed.
- **The answer did not go through?** Your text stays in the card, ready to send again. If another device or an agent answered first, the line says so and keeps what you had begun, to copy or erase.
- **The question closed without an answer?** You stopped the bot, the question expired, or someone dismissed it on another device. In the thread that waited, the line says so and keeps the text and the files you had begun, to copy, download or erase. In the bot's own task, they go to the message field.
- **A design covers the conversation?** On a computer, the card stands over the message field on the design, and goes back to its place with the conversation. A terminal opened to its full height leaves room for the card.
- **An approval is never given from the card.** **Open the task** shows everything the bot asks for.

When a bot asks another bot, you can answer first: see [answering in place of a bot](#answering-in-place-of-a-bot).

On a tablet, an unfolded phone or a folding iPhone, questions stay over the message field and in the panel.

Elsewhere:

- **Between bots**, on a bot's page, lists every message it sent or received, with its status (sent, waiting, answered, not delivered), and can be filtered by direction and type.
- The tab of a thread that wrote to another bot says **Waiting on** that bot until the answer comes, when you hover it.

### Answering in place of a bot

When a bot asks another bot, the task of the bot that has to answer shows a lighter card: **Nour asks Félix**. There is nothing for you to do, but you can be faster:

1. Click or tap **Answer in its place**, on that card or in the thread that asked: open its line (_I asked Félix: …_) to find the same button.
2. Write your answer and send it: on a computer, `Enter` does. It is one answer, wherever you write it: what you begin in one place is there in the other.

Nour gets your answer as the reply to its question, marked as written by you, and goes on. Félix is told in its task that you answered, and to stop working on it. If it replies anyway, its reply is refused and it is told why, so Nour never gets two answers.

- **Only the first answer counts**, yours or Félix's. If Félix was faster, the line says so (_Félix answered Nour before you: …_) and keeps your text, to copy or erase.
- **You changed your mind?** **Let Félix answer** closes the field and keeps what you wrote.
- **The question stays in the conversation** as one line, _You answered Nour in place of Félix: …_, in both threads. The **Activity** tab of each bot says it too.
- **It works for questions**, not for handoffs, and with text only. A device that may only read does not see the button. If the bot that asked was deleted, or its thread archived, the card says that the question no longer waits, and keeps your text.

## Reading a message

On the web, the desktop and your phone, a message from another bot takes one line: its face, its name, whether it asks, hands over or replies, the essential, and the time. Click or tap the line, or press Enter on it, to open it in place: who wrote it, the subject, the whole text, and a way to open that bot's task. What you open stays open while you read, also when new messages arrive.

The essential comes from the message itself; no model rewrites it. A question shows its first question, a handoff its subject, a reply its first sentence. When that sentence is not clear on its own, as with a path, a commit or a ticket number, the line shows the subject instead. It is plain text: a link or an image in the message only shows once you open it.

From four messages in a row, one line stands for them all (_6 messages: Inès, Marin and 3 others_). Open it to see each one. A question that still waits for an answer is never put away there: it stays in full in the conversation, and does not move when its answer comes while you read it.

When such a message is the last one of a conversation, the lists of bots and threads show who wrote it and its subject (_Marin asks: Children's price_).

To give a bot teammates to write to, create more than one bot ([Bots](./bots.md)). Each bot sees the names and roles of the other bots of its space, so write the role as a job someone could be asked for.
