import type { AppCategory } from "@yunoo/contracts";
import { useGT } from "gt-react";
import {
  BanknoteIcon,
  BotIcon,
  CalendarIcon,
  CodeIcon,
  ContactIcon,
  DatabaseIcon,
  FileTextIcon,
  ImageIcon,
  ListTodoIcon,
  MailIcon,
  MegaphoneIcon,
  ShieldIcon,
  WorkflowIcon,
} from "lucide-react";
import type { ReactNode } from "react";

export const APP_CATEGORY_ICONS: Record<AppCategory, ReactNode> = {
  code: <CodeIcon />,
  projects: <ListTodoIcon />,
  messages: <MailIcon />,
  docs: <FileTextIcon />,
  design: <ImageIcon />,
  data: <DatabaseIcon />,
  sales: <ContactIcon />,
  marketing: <MegaphoneIcon />,
  finance: <BanknoteIcon />,
  calendar: <CalendarIcon />,
  ai: <BotIcon />,
  automation: <WorkflowIcon />,
  security: <ShieldIcon />,
};

export function useAppCategoryLabels(): Record<AppCategory, string> {
  const gt = useGT();
  return {
    code: gt`Code and servers`,
    projects: gt`Tickets and projects`,
    messages: gt`Messages and email`,
    docs: gt`Docs and files`,
    design: gt`Design and video`,
    data: gt({ context: "category of skills" })`Data`,
    sales: gt`Sales and customers`,
    marketing: gt({ context: "category of apps" })`Marketing`,
    finance: gt({ context: "category of apps" })`Finance`,
    calendar: gt({ context: "category of apps" })`Calendar`,
    ai: gt`AI and agents`,
    automation: gt({ context: "category of apps" })`Automations`,
    security: gt({ context: "category of skills" })`Security`,
  };
}
