# Design

Design is a canvas in the right panel, where you and a bot draw together: an app screen, a website, a poster, a diagram. Ask for a first version, say what to change, or move things yourself.

Open the right panel in a thread with a [bot](./bots.md), click **+**, then **Design**. The threads of a project share one design. A thread without a project has its own. To hide Design, turn it off in **Settings → Labs**: your drawings stay saved.

## Ask for a screen

Say what you want in the conversation: "In Design, draw a pricing page with a monthly and a yearly price." On an empty design you can also start from a suggestion, such as **An app screen** or **Start from an image**. It writes the beginning of the request, and you finish it and send it.

Each element appears as the bot draws it. To talk about one of them, select it: its name joins the message you are writing, so "make it bigger" is clear.

## Compare several directions

![You ask Ines to draw three directions. They appear side by side, you compare them, then you keep one.](./images/design-directions.svg)

Ask for more than one: "Draw three directions for this screen." The bot draws them side by side, each with a name and its idea in a sentence. Then:

- **Keep** one. The others leave the page, except one you locked, and the history still has them.
- **Mix them.** Write in the field under the directions, such as "the colors of the first with the shapes of the second". The bot draws one more next to them.

## Comment

1. Choose the **Comment** tool, or press `C`.
2. Click an element, write what should change, then click **Comment**. Do the same for the others.
3. Click **Send to** your bot. All the comments leave in one message, and wait their turn if the bot is at work.

For that job, the bot can only change the elements you commented and what they hold. It answers under each comment. Open an answer to see the drawing before and after, then **Undo this change** or **Keep all**.

Comments go to the bot of the thread, so send it a first message before. Those you have not sent stay on your device.

## Change it by hand

The tools are at the bottom of the canvas: frames, shapes, a pen and a pencil, text, notes and images. Select an element to move it, resize it, or set its colors, text and effects in the panel on the right.

- **Undo** takes back your own changes, not those of the bot.
- **Lock** an element in the list of layers and the bot can't change it or delete it.
- **Try** goes through the screens as a visitor would, when elements open other screens.
- **History** lists the versions of the last 30 days, yours and the bot's. Look at one, then **Restore this version** or **Make a copy of it**. A design that changes a lot keeps fewer days.
- **Export**, for what is selected, makes a PNG, an SVG, a PDF, or HTML or React code.

If you change an element while the bot works on it, the bot is given your version and has to decide again from there.

## What the bot sees

The bot works from the list of elements, with their sizes, colors and texts. It can also look at its drawing: it gets a picture of what you see, and a note of what goes past an edge, doesn't fit or is hard to read. It is told to check this before it finishes.

The picture comes from a browser on the machine that runs Yunoo, which is downloaded the first time. Without it, the bot only gets the description in words.

A bot draws in the design of its own thread, the one you see beside the conversation. It can use an image you attach to the conversation, and the imported fonts this design already uses.
