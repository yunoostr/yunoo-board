// The icons of the docs: Hugeicons (free), the family of the app. Icon.astro gives them its line.
import Activity from "@hugeicons/core-free-icons/Activity01Icon";
import ArrowUpRight from "@hugeicons/core-free-icons/ArrowUpRight01Icon";
import Bot from "@hugeicons/core-free-icons/BotIcon";
import Check from "@hugeicons/core-free-icons/CheckIcon";
import ChevronDown from "@hugeicons/core-free-icons/ChevronDownIcon";
import ChevronLeft from "@hugeicons/core-free-icons/ChevronLeftIcon";
import ChevronRight from "@hugeicons/core-free-icons/ChevronRightIcon";
import Chip from "@hugeicons/core-free-icons/CpuIcon";
import Copy from "@hugeicons/core-free-icons/Copy01Icon";
import Download from "@hugeicons/core-free-icons/Download01Icon";
import Edit from "@hugeicons/core-free-icons/PencilEdit01Icon";
import File from "@hugeicons/core-free-icons/File01Icon";
import Folder from "@hugeicons/core-free-icons/Folder01Icon";
import Github from "@hugeicons/core-free-icons/GithubIcon";
import Help from "@hugeicons/core-free-icons/CircleQuestionMarkIcon";
import Messages from "@hugeicons/core-free-icons/MessagesSquareIcon";
import Moon from "@hugeicons/core-free-icons/Moon02Icon";
import More from "@hugeicons/core-free-icons/MoreHorizontalIcon";
import Plus from "@hugeicons/core-free-icons/PlusSignIcon";
import Rocket from "@hugeicons/core-free-icons/Rocket01Icon";
import Search from "@hugeicons/core-free-icons/Search01Icon";
import Server from "@hugeicons/core-free-icons/ServerIcon";
import Sun from "@hugeicons/core-free-icons/Sun03Icon";
import Window from "@hugeicons/core-free-icons/AppWindowIcon";

export const ICONS = {
  activity: Activity,
  bot: Bot,
  check: Check,
  chevronDown: ChevronDown,
  chevronLeft: ChevronLeft,
  chevronRight: ChevronRight,
  chip: Chip,
  copy: Copy,
  download: Download,
  edit: Edit,
  external: ArrowUpRight,
  file: File,
  folder: Folder,
  github: Github,
  help: Help,
  messages: Messages,
  moon: Moon,
  more: More,
  plus: Plus,
  rocket: Rocket,
  search: Search,
  server: Server,
  sun: Sun,
  window: Window,
} as const;

export type IconName = keyof typeof ICONS;
