"use client";

import { List, ListItemButton, ListItemText, ListSubheader } from "@mui/material";
import NextLink from "next/link";
import { usePathname } from "next/navigation";

export type SideNavSection = { title: string; items: { label: string; href: string }[] };

/** Vertical navigation with section headings and an active state derived from the current path. */
export function SideNav({ sections, label }: { sections: SideNavSection[]; label: string }) {
  const pathname = usePathname();
  return (
    <nav aria-label={label}>
      {sections.map((section) => (
        <List
          key={section.title}
          dense
          subheader={
            <ListSubheader disableSticky sx={{ bgcolor: "transparent", fontWeight: 700, lineHeight: 2.5 }}>
              {section.title}
            </ListSubheader>
          }
        >
          {section.items.map((item) => {
            const active = pathname === item.href;
            return (
              <ListItemButton
                key={item.href}
                component={NextLink}
                href={item.href}
                selected={active}
                aria-current={active ? "page" : undefined}
                sx={{ borderRadius: 2 }}
              >
                <ListItemText primary={item.label} />
              </ListItemButton>
            );
          })}
        </List>
      ))}
    </nav>
  );
}
