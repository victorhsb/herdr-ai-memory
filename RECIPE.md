# AI Memory

A right sidebar follows the focused terminal and shows its project's saved knowledge and pending work. A reference button makes it easy to ask an agent about one item.

![AI Memory](preview.png)

## What you see

The 364 px panel uses the current theme. The top row has a layers icon, a 14 px title, refresh and close controls. A 16 px project name sits above a muted workspace, machine and folder line. Four buttons show the available counts for Memories, Decisions, Handoffs and Inbox. The scrollable list shows a kind, date, copy icon, title and optional preview. The footer shows read-only status and the last update time. Detail replaces the list and keeps Back and Copy reference visible.

## How it behaves

Focus changes clear the previous content immediately. Agent activity has no effect on the selection. Pinned pages lead the list. Hover highlights an item. Clicking a row opens its text. Copying shows a check mark and a brief confirmation. Back returns to the list. Refresh rechecks routing. The close button and the layout shortcut hide the panel. Opening a handoff or message leaves it pending.

## Built from

Add a block with ID and mod name `ai-memory` after the existing panel in a personal layout's `sheet` row. No props are required. Use the layout toggle command and a layout-specific shortcut. The view uses native GPUI elements, the host theme, focus, space and machine data, and shipped workspace-chrome icons. Copy and refresh use local SVGs. Read the Python helper from the mod folder and run it through Herdr's `exec` with the terminal's directory and machine. It reads project markers, Git metadata and the installed ai-memory configuration, then calls the configured MCP endpoint.

## Watch out

Keep credentials out of command arguments and results. Treat remote text as data. Require an explicit workspace and project for every request, verify the briefing scope and ignore global search hits. Reject late responses after a focus change. Keep list and detail requests separate. Use pixel strings for line heights. Skip helper execution during native checks. Keep panel width between 296 and 720 px. The [installation guide](README.md) describes limits and unsupported routing modes.

## Done when

The native check passes. A marked folder outside Git loads. A linked worktree resolves to the correct project. Switching from an open page to an unrelated or unmarked folder clears the old detail. Refresh and toggle work. A copied reference identifies exactly one page or pending record. Listing and opening records leaves their states unchanged.
