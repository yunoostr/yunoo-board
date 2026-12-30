import type { SkillCategory } from "@yunoo/contracts";
import {
  CodeIcon,
  DatabaseIcon,
  ImageIcon,
  ListTodoIcon,
  PenLineIcon,
  SearchIcon,
  ShapesIcon,
  ShieldIcon,
  SmartphoneIcon,
} from "lucide-react";
import type { ReactNode } from "react";

export const CATEGORY_ICONS: Record<SkillCategory, ReactNode> = {
  code: <CodeIcon />,
  projects: <ListTodoIcon />,
  writing: <PenLineIcon />,
  design: <ImageIcon />,
  data: <DatabaseIcon />,
  security: <ShieldIcon />,
  research: <SearchIcon />,
  mobile: <SmartphoneIcon />,
  other: <ShapesIcon />,
};
