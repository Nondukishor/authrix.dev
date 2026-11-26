"use client";

import { List, ListItemButton, ListItemText, ListSubheader } from "@mui/material";
import NextLink from "next/link";
import { usePathname } from "next/navigation";

export type SideNavSection = { title: string; items: { label: string; href: string }[] };

/** Vertical navigation with mono section headings and left accent bar on active route. */
export function SideNav({ sections, label }: { sections: SideNavSection[]; label: string }) {
  const pathname = usePathname();
  return (
    <nav aria-label={label}>
      {sections.map((section) => (
        <List
          key={section.title}
          dense
          subheader={
            <ListSubheader
              disableSticky
              sx={{
                bgcolor: "transparent",
                fontFamily: 'var(--font-mono), "JetBrains Mono", monospace',
                fontSize: "0.7rem",
                fontWeight: 600,
                letterSpacing: "0.08em",
                textTransform: "uppercase",
                color: "text.secondary",
                lineHeight: 2.6,
              }}
            >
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
                sx={{
                  borderRadius: 1.5,
                  mb: 0.25,
                  pl: 1.5,
                  borderLeft: "2px solid",
                  borderLeftColor: active ? "primary.main" : "transparent",
                  "&.Mui-selected": {
                    bgcolor: "primary.light",
                    color: "primary.dark",
                    fontWeight: 600,
                  },
                }}
              >
                <ListItemText
                  primary={item.label}
                  slotProps={{ primary: { sx: { fontSize: "0.875rem", fontWeight: active ? 600 : 450 } } }}
                />
              </ListItemButton>
            );
          })}
        </List>
      ))}
    </nav>
  );
}
