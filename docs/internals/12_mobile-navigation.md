# Mobile navigation

> The mobile apps are not available in Yunoo. This page documents the code inherited from Yunoo.

Home and thread routes share the [root native stack](../../apps/mobile/src/Stack.tsx) so UIKit
animates headers within one navigation controller; the iPad sidebar has its own stack. See
[Mobile layout](./11_mobile-layout.md) for how the stack maps to columns, sheets, and panes.

## Selecting versus drilling in

Opening a page has two intents:

- **Select** replaces the workspace's active detail page via
  [`selectWorkspaceDetail`](../../apps/mobile/src/features/layout/workspace/workspace-detail-selection.ts),
  preserving route keys when updating in place across phones and splits.
- **Drill in** pushes a page onto the stack with `StackActions.push` so Back returns.

Lint rejects `navigate` to `Thread` or `PullRequest` because its behavior depends on what happens to
be on top. Never infer navigation intent from transition events (UIKit emits them for sidebar
appearances too). Settings pages beside the list share one native screen whose content swaps so
navigating between settings does not pop/push the column or unmount its header.

## The new design's frame

A phone without columns has the navigation in
[`new-design/frame`](../../apps/mobile/src/new-design/frame/). `AdaptiveWorkspaceLayout` decides once and
provides it as `useNewFrame()`. iPads at any width, folding iPhones and split windows have the
**tablet layout** instead: the workspace tabs, the sidebar and the screens in `features/`. Both share
their routes, their state and most of their pages, so a change to a shared screen shows in both.

- `Home` holds two root tabs, Discussions and the Inbox. Every other list is a card over it:
  Settings, `ListIssues` and `ListPullRequests`. A new page in the Pages sheet is one row in
  [`frame-pages.ts`](../../apps/mobile/src/new-design/frame/frame-pages.ts).
- Pages keep calling `AppBar`. On iOS the frame hides UIKit's bar and draws `PageHeader` from the
  options `AppBar` sets; on Android `AppBar` renders it. Sheets and modals keep their own bar, so a
  sheet drawn inside a page must sit in `OutsideFrameSurface`.
- [`new-design/discussions`](../../apps/mobile/src/new-design/discussions/) draws the list of bots from the
  same data and row actions as `BotsScreen`. Its search row sits above the first bot, hidden by the
  initial scroll offset. `useDiscussionsSpace()` is the one place that narrows which bots show.
- [`new-design/threads`](../../apps/mobile/src/new-design/threads/) is the sheet that opens from a bot's name
  above a conversation: its threads, and the actions of one. Those come from the thread list's row
  (`renderMenu`), so an action added to its menu shows here too, under "More" unless given a place.
- [`new-design/tools`](../../apps/mobile/src/new-design/tools/) holds a thread's tools. The browser, a
  device, files, subagents and side questions keep their route and their state; only what is drawn
  around them changes, so a command added to the tablet's menu of one must be added to its sheet too.
- [`new-design/vault`](../../apps/mobile/src/new-design/vault/) holds the bots' keys: a list, and one page
  that adds or edits a key. Settings opens it, and lists it only once a server has the `botSecrets`
  capability.
- `FrameSurface` repaints the backgrounds of shared pages with the single canvas color. Use
  `useInFramePage()`, not `useNewFrame()`, to ask whether a component is drawn on it.
- Swipe back stays UIKit's. A page with a `usePreventRemove` guard keeps its gesture on: UIKit
  refuses the swipe and reports it, and the guard answers as it does for the back button.
- An open `NdSheet` belongs to its page, not to the stack. What opens a page from outside, such as a
  notification, awaits `closeOpenSheets()` first.
- Unfolding a phone, or folding it, moves a list between "selected tab" and "route" through
  [`convertFrame`](../../apps/mobile/src/new-design/frame/frame-routes.ts); other routes keep their key.

## UIKit and `react-native-screens` fork constraints

The [react-native-screens fork](../../apps/mobile/deps/README.md#react-native-screens) preserves native header
behavior that is easy to break:

- Keep the brand in `headerTitle` (UIKit on iOS 26.5 morphs a background-free leading toolbar item
  into the next screen's back button).
- Keep the empty native label supplying custom title geometry so UIKit's scroll-edge fade recognizes
  Fabric text views.
- Keep independent caches for leading, trailing, and center item groups (and header config) so
  rebuilding an unchanged group does not pull buttons out of an active UIKit animation.
- Horizontal `ScrollView`s at their leading edge must yield to the full-screen back gesture.
- Register header scroll views only through
  [`NativeScrollViewMarker`](../../apps/mobile/src/native/NativeScrollViewMarker.tsx) or
  `NativeScrollView` (lint enforces this): shifting via bounds origin rather than content offset
  avoids React Native layout passes resetting scroll position under the side bar.

## Native media presentations

- iOS uses AVKit for full-screen video, Quick Look for documents, and our own
  [image viewer](../../apps/mobile/modules/yunoo-native-controls/ios/YunooNativeImageViewer.swift) for
  images (Quick Look drags images during swipe/dismiss). Do not layer a custom UIKit zoom transition
  over AVKit or Quick Look—it breaks AVKit's Close action and Quick Look's interactive dismiss.
- Thumbnail registrations hold weak references and resolve promises only after dismissal so callers
  keep local file leases alive. Treat dismissal as pending until UIKit finishes its transition;
  video cleanup must restore the prior audio configuration without deactivating the shared audio
  session.
- Pin the initial signed asset URL for a video preview's lifetime (reacting to token refreshes
  restarts playback), and copy Quick Look inputs into a temporary directory so preview/sharing
  cannot mutate workspace files.
