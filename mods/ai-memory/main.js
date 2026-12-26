import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, focused, layout, machines, nextCommand, readTextFile,
  panes, run, spaces, terminals, theme, window } from "herdr";

const sections = {
  memories: ["Memories", "No project pages yet."],
  decisions: ["Decisions", "No recent decision pages found."],
  handoffs: ["Handoffs", "No open handoffs."],
  inbox: ["Inbox", "No incoming messages."],
};
const problems = { memories: "recent", decisions: "query", handoffs: "handoff_list", inbox: "message_list" };
const oneLine = s => (s || "").replace(/\s+/g, " ").trim();
const icon = (name, color, size = 15) =>
  svg("mods/" + (["refresh", "copy"].includes(name) ? "ai-memory" : "workspace-chrome") + "/" + name + ".svg")
    .size(size).flex_none().text_color(color);
const button = (id, tip, action) => h_flex().id(id).flex_none().items_center().justify_center()
  .rounded(6).tooltip(tip).cursor_pointer().hover(s => s.bg(theme().hover)).on_click(action);
const stamp = value => (value || "").slice(0, 10);
const clock = () => new Date().toTimeString().slice(0, 5);
const line = (value, color) => div().min_w(0).truncate().text_color(color).child(value);
const wrap = value => div().w_full().flex_none().whitespace_normal().child(value);
// Copy only stable lookup coordinates, never page text or untrusted message content.
export function reference(scope, item) {
  if (item.path) return "AI Memory · memory_read_page " + JSON.stringify({ ...scope, path: item.path });
  if (item.handoff_id) return "AI Memory · memory_handoff_list " + JSON.stringify({ ...scope, limit: 50 })
    + " · handoff_id=" + JSON.stringify(item.handoff_id);
  return "AI Memory · memory_message_list " + JSON.stringify({ ...scope, box: "inbox", limit: 50 })
    + " · message_id=" + JSON.stringify(item.message_id);
}

function shown(node) {
  return node && !node.hidden && (node.id === "ai-memory" || node.children?.some(shown));
}

function target() {
  const f = focused();
  const space = f && spaces().find(s => s.id === f.space);
  if (!space || !f.terminal || !f.cwd?.startsWith("/")) return null;
  const address = f.shown || f.terminal;
  const machine = address.includes("/") ? address.split("/")[0] : f.pane && !f.shown ? space.machine : null;
  const state = machines().find(m => m.name === machine)?.layout;
  if (state !== "ready") return null;
  // A running agent retains its old cwd when parked and kept in another space.
  // Only a deliberate binding for this terminal, space, agent and cwd opts in.
  let cwd = f.cwd;
  const labels = terminals().find(t => t.address === address)?.labels;
  if (labels?.["ai-memory.space"] === f.space && labels["ai-memory.cwd"] === f.cwd &&
      !f.shown && machine === space.machine && space.folder?.startsWith("/") &&
      labels["ai-memory.agent"] && panes().some(p => p.pane === f.pane && p.app === labels["ai-memory.agent"])) {
    cwd = space.folder;
  }
  return { machine, cwd, bound: cwd !== f.cwd,
    key: JSON.stringify([machine, f.space, f.tab, f.pane, address, f.cwd, cwd]) };
}

// Run the same isolated reader on each machine. No credentials cross the exec boundary.
async function read(at, detail) {
  const code = await readTextFile(appHome() + "/mods/ai-memory/reader.py");
  if (!code) throw Error();
  const args = ["-I", "-c", code];
  if (detail) args.push(JSON.stringify(detail));
  const options = { cwd: at.cwd, on: at.machine, timeout: 18000 };
  // A macOS GUI process may only see Apple's Python 3.9 on PATH.
  let result;
  if (!at.machine) {
    try { result = await exec("/opt/homebrew/bin/python3", args, options); }
    catch { /* Other platforms and Intel Macs use PATH. */ }
  }
  if (!result) result = await exec("python3", args, options);
  if (result.code !== 0) throw Error();
  return JSON.parse(result.stdout);
}

export default class Memory extends View {
  init(_props, cx) {
    this.serial = this.detailSerial = 0;
    this.section = "memories";
    this.error = "";
    if (checking()) return;
    cx.spawn(async cx => {
      for (;;) {
        const command = await nextCommand();
        if (command === "refresh") this.load(cx, target());
        else if (Object.hasOwn(sections, command)) this.choose(command);
        else if (command === "open" && this.data?.[this.section]?.length)
          this.open(cx, this.data[this.section][0]);
        cx.notify();
      }
    });
    cx.timer.every(120000, cx => {
      if (window()?.visible && shown(layout()) && !this.busy && !this.item && target()) {
        this.load(cx, target());
        cx.notify();
      }
    });
  }

  choose(section) {
    this.section = section;
    this.item = this.copied = null;
    this.body = this.detailError = "";
    this.detailSerial++;
  }

  load(cx, at) {
    const serial = ++this.serial;
    this.choose(at?.key === this.at?.key ? this.section : "memories");
    this.at = at;
    this.data = null;
    this.busy = !!at;
    this.error = at ? "" : "Focus a connected terminal with .ai-memory.toml or a Git checkout.";
    if (!at) return;
    cx.timer.after(140, cx => {
      if (serial !== this.serial) return;
      if (target()?.key !== at.key) { this.at = undefined; cx.notify(); return; }
      cx.spawn(async cx => {
        let result;
        try { result = await read(at); }
        catch { result = { error: "Reader unavailable. Check Python 3.11+, the folder and the machine connection." }; }
        if (serial !== this.serial) return;
        if (target()?.key !== at.key) { this.at = undefined; cx.notify(); return; }
        this.busy = false;
        if (result.error) this.error = result.error;
        else { this.data = result; this.updated = clock(); }
        cx.notify();
      });
    });
  }

  open(cx, item) {
    if (!this.data || !this.at || target()?.key !== this.at.key || !this.data[this.section].includes(item)) return;
    this.choose(this.section);
    this.item = item;
    this.body = item.body || "";
    if (!item.path) return;
    const at = this.at, serial = this.detailSerial, scope = this.data.scope;
    cx.spawn(async cx => {
      let result;
      try { result = await read(at, [scope, item.path]); }
      catch { result = { error: "Could not load this page. Try refreshing." }; }
      if (serial !== this.detailSerial || target()?.key !== at.key) return;
      if (result.error) this.detailError = result.error;
      else this.body = result.body || "This page is empty.";
      cx.notify();
    });
  }

  header(t) {
    const data = this.data;
    const project = data?.scope.project || this.at?.cwd.split("/").pop() || "No project";
    return v_flex().flex_none().px(14).pt(8).pb(12).gap(5)
      .child(h_flex().items_center().h(28).gap(8)
        .child(icon("layers", t.accent, 17)).child(div().font_semibold().text_size(14).child("AI Memory"))
        .child(div().flex_1())
        .child(button("reload", "Refresh project", (_, cx) => { this.load(cx, target()); cx.notify(); })
          .size(26).child(this.busy ? icon("spinner", t.accent).spin(950) : icon("refresh", t.muted)))
        .child(button("close", "Hide AI Memory  ⇧⌘M", () => run("layout.hide", { id: "ai-memory" }))
          .size(26).child(icon("x", t.muted))))
      .child(line(project, t.foreground).font_semibold().text_size(16).tooltip(this.at?.cwd || project))
      .child(line([data?.scope.workspace, this.at?.machine || "Local", data?.checkout, this.at?.bound ? "Space" : ""]
        .filter(Boolean).join("  /  "), t.muted).text_size(11.5));
  }

  tabs(t) {
    return v_flex().flex_none().px(10).pb(10).gap(4).children([["memories", "decisions"], ["handoffs", "inbox"]]
      .map(pair => h_flex().gap(4).children(pair.map(key => {
        const active = this.section === key, count = this.data[key].length;
        const partial = this.data.errors.includes(problems[key]);
        const total = key === "handoffs" ? this.data.handoffCount : key === "inbox" ? this.data.messageCount : count;
        return button("tab-" + key, sections[key][0], (_, cx) => { this.choose(key); cx.notify(); })
          .h(31).flex_1().min_w(0).gap(7).bg(active ? t.selected : t.chrome)
          .text_color(active ? t.foreground : t.muted).text_size(12.5)
          .when(active, el => el.font_semibold()).child(sections[key][0])
          .child(div().text_size(11).text_color(partial ? t.ansi3 : active || (key === "inbox" && count) ? t.accent : t.muted)
            .child(partial && !count ? "!" : String(count) + (total > count ? "+" : "")));
      }))));
  }

  copyButton(t, item, id, expanded = false) {
    const copied = this.copied === item;
    return button(id, "Copy AI Memory reference", (_, cx) => {
      cx.stop_propagation();
      if (!this.at || target()?.key !== this.at.key || !this.data?.[this.section]?.includes(item)) return;
      cx.write_to_clipboard(reference(this.data.scope, item));
      this.copied = item;
      const ticket = this.copyTicket = (this.copyTicket || 0) + 1;
      cx.timer.after(1800, cx => {
        if (ticket === this.copyTicket) { this.copied = null; cx.notify(); }
      });
      cx.notify();
    }).h(24).gap(5).px(5).text_size(12).text_color(t.accent)
      .child(icon(copied ? "check" : "copy", copied || expanded ? t.accent : t.muted, 14))
      .when(expanded, el => el.child(copied ? "Copied" : "Copy reference"));
  }

  row(t, item, index) {
    const title = oneLine(item.title);
    const preview = oneLine(item.path ? (item.preview || "").replace(/^#{1,5} [^\n]+\n/, "")
      .replace(/\*\*|`/g, "") : item.preview);
    const kind = item.pinned ? "Pinned" : item.kind || (this.section === "inbox" ? "Incoming" : "Open");
    return v_flex().id("row-" + index).flex_none().w_full().px(15).py(11).gap(5)
      .border_b(1).border_color(t.border).cursor_pointer().hover(s => s.bg(t.hover))
      .on_click((_, cx) => { this.open(cx, item); cx.notify(); })
      .child(h_flex().items_center().gap(6).text_size(11)
        .when(item.pinned, el => el.child(icon("pin", t.accent, 12)))
        .child(line(kind.charAt(0).toUpperCase() + kind.slice(1), t.accent))
        .child(div().flex_1()).child(line(stamp(item.date), t.muted))
        .child(this.copyButton(t, item, "copy-" + index)).child(icon("chevron-right", t.dim, 12)))
      .child(wrap(title).font_semibold().text_size(13.5).line_height("18px"))
      .when(!!preview && preview !== title, el => el.child(wrap(preview.length > 135 ? preview.slice(0, 132) + "…" : preview)
        .text_size(12.5).line_height("17px").text_color(t.muted)));
  }

  detail(t) {
    const item = this.item;
    const body = this.detailError || this.body || "Loading page…";
    const blocks = item.path ? body.split(/\n{2,}|\n(?=#{1,5} |[*-] )/)
      : body.split(/\n{2,}/);
    if (blocks.length > 1 && blocks[0].replace(/^# +/, "").trim() === item.title) blocks.shift();
    return v_flex().flex_1().min_h(0)
      .child(h_flex().px(10).h(31).flex_none().items_center().justify_between()
        .child(button("back", "Back to list", (_, cx) => { this.choose(this.section); cx.notify(); })
          .h(28).gap(4).px(4).text_color(t.accent)
          .child(icon("chevron-left", t.accent)).child(sections[this.section][0]))
        .child(this.copyButton(t, item, "copy-detail", true)))
      .child(v_flex().id("detail-" + this.detailSerial).flex_1().min_h(0).overflow_y_scrollbar().mode("hover")
        .px(15).py(10).gap(9)
        .child(wrap(item.title).font_semibold().text_size(15).line_height("21px"))
        .child(wrap([stamp(item.date), item.origin || item.path].filter(Boolean).join("   ·   "))
          .text_color(t.muted).text_size(11.5))
        .child(div().h(1).flex_none().bg(t.border))
        .children(blocks.map(paragraph => {
          const heading = item.path && /^#{1,5} /.test(paragraph);
          const text = item.path ? paragraph.trimEnd().replace(/^#{1,5} /, "").replace(/^[*-] /, "• ")
            .replace(/\*\*([^*]+)\*\*/g, "$1") : paragraph;
          return wrap(text).line_height("20px")
            .when(heading, el => el.font_semibold()).when(!!this.detailError, el => el.text_color(t.ansi3));
        })));
  }

  list(t) {
    const rows = this.data[this.section], partial = this.data.errors.includes(problems[this.section]);
    const total = this.section === "handoffs" ? this.data.handoffCount :
      this.section === "inbox" ? this.data.messageCount : rows.length;
    return v_flex().id("list-" + this.section + "-" + this.serial).flex_1().min_h(0)
      .border_t(1).border_color(t.border).overflow_y_scrollbar().mode("hover")
      .when(partial, el => el.child(div().p(14).text_color(t.ansi3)
        .child(this.section === "memories" ? "Previews unavailable." : "Some results are unavailable. Try refreshing.")))
      .when(!partial && total > rows.length, el => el.child(div().px(15).py(8).text_size(11.5)
        .text_color(t.muted).child("Showing " + rows.length + " of " + total + " pending")))
      .when(!rows.length && !partial, el => el.child(div().p(18).text_color(t.muted).child(sections[this.section][1])))
      .children(rows.map((item, i) => this.row(t, item, i)));
  }

  render(cx) {
    if (!checking()) {
      const at = target();
      if (this.at === undefined || this.at?.key !== at?.key) this.load(cx, at);
    }
    const t = theme();
    return v_flex().id("memory-root").size_full().min_h(0).overflow_hidden().bg(t.background)
      .text_color(t.foreground).text_size(13).child(this.header(t))
      .when(!this.data, el => el.child(div().px(15).py(12).text_color(t.muted)
        .child(this.error || "Loading project memory…")))
      .when(!!this.data, el => el
        .when(!this.item, view => view.child(this.tabs(t)))
        .child(this.item ? this.detail(t) : this.list(t))
        .child(h_flex().h(31).px(14).flex_none().items_center().justify_between()
          .border_t(1).border_color(t.border).text_size(11).text_color(t.muted)
          .child(this.copied ? "Reference copied" : "Read only").child("Updated " + this.updated)));
  }
}
