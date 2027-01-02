# Automations

An automation does the same thing each time something happens: at a time you choose, when an issue or a pull request changes, or [when a service calls it](./automation-calls.md). **Automations**, in the column of icons at the far left, lists those of every machine you are connected to, along with the [workflows written in code](./workflows.md).

![An automation starts at the time you choose, when an issue or a pull request changes, or when a service calls. Then your bot starts.](./images/automations-start.svg)

On the web and on desktop, the list sorts them by what they are at: **To approve** (what your bots propose), **Active**, **Paused**, **Drafts** and **Written in code**. Each row shows the face of the first bot of its steps, or what starts the automation when it has no bot, and a mark when it waits for you or has failed. The machine is named when you are connected to more than one.

On a phone, they are grouped by state too: **To approve**, **Active**, **Paused** and **Drafts**. On a tablet, they are grouped by bot, in the order of your bots, under each machine. An automation that several bots work on is listed once, under the first bot of its steps, and names the others. Those whose bot was deleted come next, then those with no bot, with the workflows written in code. As long as no automation has a bot, the page is a plain list. Select a bot's name to fold or unfold its automations; folded, the heading still says when one of them waits for your answer or has failed. A name that starts with the bot's, such as "Hugo: weekly report", is shown without it under that bot. An automation on a machine whose Yunoo is too old to say which bot it has is listed apart, under **Other automations**.

On a phone, tapping an automation opens it. A run that waits for your approval has its own line under **To approve**: tap it to answer, or **See the automation** to open the automation. On a tablet, a tap on an automation opens the run that waits for you, and **See the automation** opens the automation.

## Pause one

Open the automation, select **Active** at the top, then **Pause it**. It starts nothing until you turn it back on, from the same place. On the phone app, use the switch of the automation.

A run already started is not stopped by a pause.

A workflow written in code cannot be paused alone. To stop all those of a machine, see [Workflows](./workflows.md#enable-workflows).

## Pause them all

**Pause all**, at the top of the **Automations** page, pauses every automation that is on, [scheduled tasks](./project-settings.md#scheduled-tasks-and-webhooks) included. On the web and on desktop it covers the machines the page shows; on the phone app each machine has its own button. It first says how many are on and how many runs are under way. Those runs go to their end, and nothing new starts. A start that waits its turn, for instance behind a run, is dropped: it does not start later either, once they are back on. So is a call to a scheduled task that waits for its group. The service can send that call again after that.

The page then says how many were paused this way. **Turn them back on** brings back those, and only those: an automation you had paused before stays paused, and so does one you paused or turned on by yourself in between. The machine remembers them, so you can do it later, from another device, or after a restart. What came due in the meantime is not caught up.

An automation that can no longer be on, such as a one-time task whose date has passed, stays paused, and the page names it.

Workflows written in code are not paused: see [Workflows](./workflows.md#enable-workflows). An automation or a scheduled task created after the pause starts as usual.

## Start a workflow from an automation

**Add a step**, then **Run a workflow** starts a [workflow written in code](./workflows.md) of the same machine and waits for its end. Choose it in the list, and write what it needs under **What it gives the workflow**: text written as JSON is given as such. The next steps can use what it returned.

In JSON, an info of an earlier step keeps its own shape. Put it between quotes to give it as text, as in `{"name": "<Title>"}`, or without quotes to give the value as it is, as in `{"count": <Number>}`: a list goes in as a list. An info that stands alone is given as it is too, even an empty list or an empty text. The workflow gets an empty object only when the field is left empty, or when the info that stands alone has no value. An info cannot be the name of a field: what you wrote is then given as plain text.

A text stays a text, even when it reads as a number or as JSON. An automation published before this rule, whose workflow got a number or an object from a text, pauses at this step on its next run. So does one whose workflow got an empty object from an empty list or an empty text that stands alone, as it now gets that list or that text. To fix it, do one of these:

- In the step, give an info that already has the type the workflow needs, such as what another workflow returned, and apply the change. The runs that start from then on use it; stop the paused one.
- In the workflow, accept what it now gets, and read the number or the object from the text if it needs one, then choose **Resume at this step**.

The step is offered on the web and on desktop, when the machine runs at least one workflow and your connection can use the terminal.

If the workflow is renamed or deleted later, or the workflow files are stopped, the automation stays on, and its next run pauses at this step and says that the workflow was not found. Bring the workflow back, or allow the files again, then choose **Resume at this step**. To start another workflow instead, choose it in the step and apply the change: the runs that start from then on use it.

Before it starts the workflow, the automation checks what it gives against what the workflow takes. When they do not fit, the workflow does not start: the run pauses at this step and names the fields that are missing or of the wrong kind, never what was in them. When the workflow has a rule on several fields together, or its own check breaks, the run only says that what it was given does not fit. What you change in the step applies to the runs that start from then on. To go on with the paused run, change what the workflow takes, then choose **Resume at this step**.

While the workflow waits for an answer, the page of the automation's run says so, on the phone app too, and **Reply** opens the question. When two workflows wait, the banner at the top of the page on the web leads to the first one; each step has its own **Reply**. On a machine with many runs, the oldest are left out and the page then shows the step as running. That happens when more than 500 runs wait for a person. It happens sooner, once the run is no longer among the 500 most recent, when an agent asks in its thread, or when the question comes from a workflow that your workflow started.

## A step uses an info its start never gives

A step can use an info that what starts the automation never gives, such as the title of an issue in an automation that starts every morning. It happens when you change the start after you drew the steps. The step has a triangle on the canvas, and says which info is missing. Take the info out, or choose a start that gives it: until then, the automation cannot be turned on, nor your changes applied. A setting that held only that info is empty once you take it out, and the editor says so if the step cannot do without it.

An automation published before this rule keeps running, with nothing in place of that info. You can also pause it and turn it back on. You only have to correct it the next time you apply a change.

A step with a triangle is always one that keeps the automation from being turned on: **Turn on** names each one, with what it lacks. Yunoo does not check the infos of a call beyond what every call has, nor those of a scheduled task.

## Automations are stopped

Automations used to be a setting in Labs, off unless you turned it on. They are now on by themselves, except on a machine where some were still on, or had unfinished runs, when the setting was turned off. There, nothing starts after the update: the **Automations** page says which ones would go on, and **Restart** is yours to choose. To keep one of them off, restart, then pause it right after.

What came due while they were stopped is not caught up. [Scheduled tasks](./project-settings.md#scheduled-tasks-and-webhooks) run all the same.

When your organization keeps automations off, the page says so and there is no button.
