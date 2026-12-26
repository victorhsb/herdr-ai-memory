# AI Memory for Herdr

A native sidebar for [Herdr](https://herdr.dev) that follows the focused terminal. Browse pinned and recent pages, decisions, open handoffs, and incoming messages from [ai-memory](https://github.com/akitaonrails/ai-memory). Open a row for details or copy its reference into a prompt.

<img src="preview.png" alt="The AI Memory sidebar with the project, workspace and four sections above an empty inbox" width="364">

## Install

Use a running Herdr desktop app and an existing ai-memory installation with a reachable MCP endpoint. Each machine you use needs Python 3.11+ and its own ai-memory configuration. Git enables checkout and worktree detection. A directory with a project marker also works without Git. Tested with Herdr 0.1.21 and ai-memory 3.1.0 on a Mac with a remote Linux terminal.

1. Review [the reader](mods/ai-memory/reader.py) and [the view](mods/ai-memory/main.js). From this repository, copy the mod into an unused folder and check it.

   ```sh
   home="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
   mkdir "$home/mods/ai-memory" &&
     cp mods/ai-memory/* "$home/mods/ai-memory/" &&
     herdr-app check "$home/mods/ai-memory"
   ```

2. Use a personal layout. For a new one, duplicate a layout from the command palette or run the following command. Replace `main` with the name of your preferred layout.

   ```sh
   herdr-app do layout.clone '{"name":"main","as":"herdr-memory"}'
   ```

3. In `layouts/herdr-memory.json`, append this block to the `children` of the `sheet` row beside the existing panel. For other layouts, choose a row next to the active tab. Keep the block ID unchanged.

   ```json
   {
     "id": "ai-memory",
     "type": "block",
     "content": { "mod": "ai-memory" },
     "size": { "px": 364 },
     "min": 296,
     "max": 720
   }
   ```

4. Use **Toggle AI Memory sidebar** in the command palette. For a shortcut, merge this entry into `keys.json` without replacing existing bindings. Use your layout name and an available key.

   ```json
   {
     "layout:herdr-memory": { "cmd-shift-m": "layout.toggle:ai-memory" }
   }
   ```

Herdr reloads files live. Check `herdr-app status` for errors. To uninstall, switch to your previous layout and remove the block, its key binding and the installed mod folder.

## Use a reference

Click the copy icon beside a date or **Copy reference** in the detail view. Paste it into a prompt for an agent with access to the same server. For example,

> Review this decision and tell me which tests would need to change. AI Memory · memory_read_page {"workspace":"demo","project":"sample","path":"decisions/queues.md"}

Page references point to the latest version. Handoff and inbox references specify the read-only list operation and a record ID. Those records are discoverable while pending and within the list window. References contain project identifiers and a path or ID. They carry no credentials or body text.

## Routing and privacy

- Herdr runs the bundled Python reader on the focused terminal's machine. The reader uses the nearest applicable `.ai-memory.toml` and the machine's ai-memory data directory, config and token file. With no explicit project, a Git checkout uses the normalized full path of upstream, then origin, then the main checkout name. An unmarked linked worktree can inherit the main checkout's marker. A workspace-only marker outside Git uses the marked folder name.
- Use explicit `workspace` and `project` for predictable routing. The reader declines custom server profiles, route tables and explicit identity overrides. An unmarked non-repository folder clears the panel. Refresh after editing a marker.
- Credentials stay on the machine making the request. The server must use HTTPS or loopback HTTP. The view receives display data, uses plain text and keeps no disk cache. Only connect trusted machines. The reader issues six read-only MCP operations, including list calls for handoffs and inbox messages.
- The list refreshes every two minutes when visible. Manual refresh returns to the list. Pages show up to 24 pinned and recent items. Decisions show up to 12 from the latest 100 pages and a bounded search for decision pages. Older search results use their version timestamps. Handoffs and messages show up to 50 each. These views are bounded and can omit older records.
- For a missing project, check the marker, the selected terminal and the account on its machine. For reader errors, check Python and server access. The mod requires no Node runtime.

## Moving a running agent

An agent moved between spaces keeps its original process directory. To follow the new space’s folder for that agent, find its terminal address, space ID, live directory and app name with `herdr-app ls` and `hc ls --json`. Apply these labels to that one terminal, replacing the sample values.

```sh
hc label t7 ai-memory.space=sp123 ai-memory.cwd=/original/path ai-memory.agent=codex
```

The header shows **Space** while the binding applies. Changing the directory, space or agent restores normal routing. Remove the binding with `hc label t7 ai-memory.space= ai-memory.cwd= ai-memory.agent=`. This changes the sidebar only. It leaves the agent’s process directory and file permissions intact.

## Development

Run these checks from the repository root. The offline tests use Python 3.11+, Git and Node.js. Herdr's native checker covers initial rendering. [RECIPE.md](RECIPE.md) lists live checks.

```sh
python3 -B -m unittest discover -s tests -v
node tests/sidebar.mjs
herdr-app check "$PWD/mods/ai-memory"
```
