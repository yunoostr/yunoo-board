# Files of a bot

Where a bot is saved, what each file holds, and how to get it back.

A bot is a folder on its environment's host, in `~/.yunoo/bots/<id>/`:

```text
~/.yunoo/bots/felix/
  bot.json     name, role, picture, mainThreadId, and a copy of the settings for older versions
  SOUL.md      the instructions
  MEMORY.md    the index of the notes
  memory/      one file per note
  skills/      the bot's own skills
  chat/        where its main chat runs
```

The settings themselves live in `~/.yunoo/userdata/bot-settings/<id>.json`. The copy in `bot.json` is for an older version of Yunoo, should you go back to one: this version never reads it, so editing it changes nothing.

`picture` keeps a color and an accessory every version of Yunoo can show. When a bot looks like something older versions don't know, its real `shape`, `color` and `accessory` are in `picture.look`, which those versions ignore. A value Yunoo doesn't know is kept as it is written, and the bot shows one it knows instead.

When this version first starts, it takes each bot's settings from its `bot.json`. A bot it can't take then (a `bot.json` that doesn't read, a settings file that can't be written) runs as below, with its app rights kept for when it is taken:

- At a later start, Yunoo takes it if its `bot.json` holds the same settings as when taking them failed. If they changed since, perhaps by the bot itself, Yunoo doesn't take them on its own: the bot's page shows what they would give it and asks you to take them or start over. Until you choose, changing one of its settings opens the same choice, and a skill can't be given to it.
- When you change one of its settings, or give it a skill, while its old settings are unchanged, it starts from them and your change applies to them. A project the server gives it is kept the same way; one given while it waits for your choice is not kept, and the server's log says so.

After that:

- A bot folder without a settings file, such as one you put back from `.trash/` or copy from another computer, runs on the most cautious settings: Supervised, no merging alone, no project, no shared skill, the default model. Nothing is saved until you change one of its settings, and its page says so until then.
- A settings file that can't be read gives the same cautious settings and the same notice. When you change a setting, Yunoo keeps the damaged file beside the new one, named `<id>.json.damaged-<date>`.
- At each start, the settings of a bot whose folder is gone are set aside (`<id>.json.orphan-<date>`), so a folder made later under the same name doesn't take them. They come back when the same bot's folder does. Nothing is set aside while the `bots` folder is empty or missing, as on a disk that isn't plugged in.
- Settings you change in an older version of Yunoo, after going back to it, are not taken when you return to this one.

Deleting a bot moves its folder to `.trash/` in the same place, so nothing is erased, then removes its settings file. A folder whose `bot.json` can't be read is listed as broken and the other bots still load.
