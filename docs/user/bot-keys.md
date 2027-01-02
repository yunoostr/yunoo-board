# Keys for your bots

Some work needs a key: an API key for a shop, a token for a mail service. Save it once in the **Vault**, choose which bots get it, and they find it in the commands they run. You don't paste it in a conversation, and no screen shows it again once it is saved.

![You save a key once, then choose who uses it. Here Paul and Colette have it, and Marin does not.](./images/bot-keys.svg)

## Add a key

1. Open **Settings → Vault** and click **Add key**. To add one for a single bot, open the bot in **Settings → Bots** and click **Add key** under **Keys**.
2. **Name**: the name of the environment variable the bot uses, such as `SHOP_API_KEY`. Letters, numbers and `_`, and no number first. You can paste `SHOP_API_KEY=value` here: it fills the value too.
3. **Value**: at least 8 characters. For a value on several lines, such as a private key, at least one line needs 8.
4. **What it is for** (optional): one line for the bot, such as "Reads the shop's orders". It helps the bot pick the right key.
5. **Who can use it**: **All bots**, those you create later too, or only the bots you choose.

The phone app has the same page in **Settings → Vault**, but not the **Keys** part of a bot's page. Add a value on several lines from a computer: the phone's field can't keep its lines.

To change a key, click it. Its value stays hidden: leave the field empty to keep it, or enter a new one. A device that isn't allowed to manage the server's providers can't add or change a key.

Each server has its own vault. A key saved on your laptop does not reach the bots that live on your VPS: add it there too. A server on an older Yunoo shows "This server needs an update to keep keys."

## Which key a bot gets

The same name can exist more than once, for example a `SHOP_API_KEY` for all bots and another for Arthur alone. A bot gets one value per name, the first of these that exists:

1. The variable of that name set on the bot's provider, in **Settings → Providers**. For a Codex bot, a variable of that name already set in your own Codex config also comes before the key. Yunoo only tells you when the variable is on the provider of the bot's usual model, not for a thread on another provider or for your Codex config. With **App protection** on, a protected bot doesn't get its provider's variables, so it gets its key.
2. The key that names the bot.
3. The key for all bots.

Names that differ only in case are the same name. Two keys with the same name can't both be for all bots, or both name the same bot.

## What the bot does with it

The bot is told the name of each of its keys and what it is for, not the value. It is also told to use a key by its name in a command (`$SHOP_API_KEY`), never to print it or write it down, and to tell you when a key is missing or refused. You can ask in plain words: "Use the shop key to list yesterday's orders".

Everything that runs as the bot gets its keys: its main chat and its other threads, the threads it opens, its subagents and its [automations](./bots.md#automations). These don't:

- a thread without a bot, even one that a bot opened,
- a [terminal](./terminal.md) you open in a bot's thread,
- a subagent on a provider other than Claude, Codex or OhMyPi,
- a subagent on a [linked machine](./remote-access.md#link-another-environment), which has its own vault.

When you give a thread to another bot, it gets that bot's keys from its next turn.

## When a change counts

**A new key or a new value** counts from the bot's next message. An answer under way ends with the keys it started with. If the thread still has work in the background, Claude and Codex wait for it to end before they take the change. OhMyPi doesn't wait: it restarts at the next message. Claude also waits for the wake-ups and repeated tasks it planned in that thread, so a new key can take long to count there. To use it right away, start a new thread with the bot.

**Taking a key away** happens when you remove a bot from the key, rename the key or delete it. Yunoo asks you first. An answer under way ends, then the bot's threads that had the key stop what they run in the background, and the wake-ups they had planned for themselves. The conversations stay, and go on without the key at their next message. So do the bot's automations.

When you delete a bot, it loses its keys but the keys stay in the vault. A new bot with the same name doesn't get the keys that named the old one.

## Names you can't use

Some names are refused, because a key would change more than what you meant:

- **Names that the system, common tools or Yunoo rely on**, such as `PATH`, `HOME`, or those that start with `NODE_`, `GIT_` or `YUNOO_`. Another value there could break every command of the bot.
- **Names that sign an agent, AWS or GitHub in**, such as `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `AWS_ACCESS_KEY_ID` or `GITHUB_TOKEN`. A key there could switch the account the bot works with, or who pays for it. Set those on the provider or the account.

If a bot needs such a key for something else, give it another name, such as `IMAGES_OPENAI_KEY`, and say what it is for.

## What the vault doesn't do

- **A bot that gets a key can read it, and can show it.** It is told not to, but nothing makes that impossible. Give a key only to bots you would trust with it, and prefer a key with few rights and a spending limit when the service offers one.
- **It doesn't isolate bots from each other.** The vault decides which bots Yunoo gives a key to. It is not a wall between bots that work on the same machine.
- **Taking a key away doesn't cancel it.** A bot may have kept it. To cut a key for good, change or revoke it at the service that issued it.

To keep credentials in 1Password, or to give an agent a secret just once, see [Secrets](./secrets.md).
