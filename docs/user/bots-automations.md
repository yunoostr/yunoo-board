# Bot automations

An automation wakes a bot up without you. It is a [scheduled task](./project-settings.md#scheduled-tasks-and-webhooks) that belongs to a bot: when it fires, Yunoo starts a task for that bot with the automation's prompt, using the bot's instructions, memory, skills, model and effort.

A bot can wake up:

- **Once**, at a date and time ("check CI in 2 hours": `{ "type": "once", "runAt": "2026-12-16T16:30:00Z" }`, an ISO time in the future).
- **At a fixed time**, at a time of day, on the weekdays you pick. A fixed-time run missed by more than 10 minutes because the server was off is skipped and marked failed; a **once** or **interval** automation that came due runs once when the server comes back.
- **At an interval**, every so many minutes or hours.
- **On a webhook**, when an outside service calls the automation's URL (see [Webhook automations](./project-settings.md#webhook-automations)). A bot has no other event trigger.

## Let the bot schedule itself

Every task a bot starts is told it can schedule itself, so you can ask in plain words: "remind yourself to check the deploy in 2 hours", "every weekday at 9, triage new issues". The bot uses three tools, available in its own threads:

| Tool                    | What it does                                                                                                                       |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `schedule_task`         | Creates an automation from a `prompt` and a `schedule`, or changes one when given its `scheduledTaskId` (`enabled: false` pauses). |
| `list_scheduled_tasks`  | Lists the bot's own automations, in every project, with their next run and last result.                                            |
| `delete_scheduled_task` | Deletes one automation by its `scheduledTaskId`. It stops at once. Not one you added steps to: only you can delete it.             |

The `schedule` is one of `{ type: "once", runAt }`, `{ type: "fixed_time", timeOfDay, weekdays? }`, `{ type: "interval", everyMs }` or `{ type: "webhook" }`. The prompt is written to the bot's future self, so it has to hold everything the run needs. By default a run comes back to the thread that scheduled it; for routine work the bot sets `bindToCurrentThread: false` and each run is a task of its own. It is active right away, without your approval: the bot is told to say so, with when it next runs, and to schedule only when your message or its instructions call for it. A webhook automation's URL is in **Settings → Scheduled tasks**; the bot doesn't see it.

A bot only sees and changes its own automations. It can't create one for another bot, and it can't touch yours. It can't turn back on what it did not pause itself, such as one you paused or that **Pause all** stopped: it can still change it, and has to ask you to turn it on in the app. This is a guardrail for a bot that errs, not a security boundary.

## Limits

|              | A bot's own automations                                                                               | When you create them |
| ------------ | ----------------------------------------------------------------------------------------------------- | -------------------- |
| **Active**   | 20 per bot. A new one is refused until the bot deletes or pauses one. Paused automations don't count. | No limit.            |
| **Interval** | At least 15 minutes. A shorter one is refused with "Bots can't run more often than every 15 minutes." | Down to 1 minute.    |

## Where you see and edit them

The bot's page has an **Automations** tab with all of the bot's automations. From there you can edit, pause, resume, run now (not for webhooks), or delete each one, and **New automation** creates one for this bot, in its first project. An empty tab says the bot has no automations yet and suggests asking it to schedule something. The same automations also show in **Settings → Scheduled tasks**, with the bot's name next to the title ([the **Bot** field](./project-settings.md#scheduled-tasks-and-webhooks) there sets who an automation belongs to). They are in the **Automations** page too, where you can add steps around the prompt, such as a condition or a message to you.

## How a run goes

- **It runs on the bot's environment**, the machine its folder is on. The environment has to be running, but the Yunoo app doesn't: a server kept alive as a [background service](./background-service.md) runs automations with the app closed. A **once** automation that came due while the environment was off runs when it reconnects.
- **Each run starts like a task of the bot.** The bot's current model, effort and permissions are read again at every run, in a worktree. The permission is capped by the one the automation was saved with, so a bot can't schedule itself into more access than it has.
- **A bound thread keeps its own mode.** An automation bound to a thread continues that thread in the mode the thread already has. The bot's permission applies only when the thread is created, so a bot switched from Full access to Supervised later still runs a bound automation in the thread's mode. Unbind it, or recreate the thread, to pick up the change.
- **A run that starts a new thread needs a usable bot.** A model from a provider bots don't run on (anything but Claude, Codex or OhMyPi), or from a provider that isn't configured on the server, fails each run that starts a new thread. So does a bot that is gone, and that one also pauses the automation. The unsupported-provider failure doesn't pause it, so fix the bot's model or pause it yourself. A run bound to an existing thread continues that thread as it is and skips these checks.
- **Deleting a bot deletes its automations**, and the delete dialog says how many.
