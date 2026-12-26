// Exercise the actual view callbacks with a simulated Herdr host, without using the system clipboard.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
const source = readFileSync(new URL("../mods/ai-memory/main.js", import.meta.url), "utf8")
  .replace(/^import [^;]+;/gm, "").replace("export default class Memory", "class Memory")
  .replace("export function reference", "function reference");
let click, copied, cwd = "/first";
const view = new Proxy({}, { get: (_, key) => arg => {
  if (key === "on_click") click = arg;
  return view;
}});
const timers = [], tasks = [], requests = [];
const cx = {
  stop_propagation() {}, notify() {}, write_to_clipboard(value) { copied = value; },
  timer: { after(ms, job) { timers.push(job); } }, spawn(job) { tasks.push(job(cx)); }
};
const host = {
  View: class {}, h_flex: () => view, svg: () => view, checking: () => true,
  focused: () => ({ space: "s", tab: "t", pane: "p", terminal: "a", cwd }),
  terminals: () => [], panes: () => [],
  spaces: () => [{ id: "s", folder: "/space", machine: null }], machines: () => [{ name: null, layout: "ready" }],
  appHome: () => "/app", readTextFile: async () => "source",
  exec: () => new Promise(resolve => requests.push(data => resolve({code: 0, stdout: JSON.stringify(data)})))
};
const {Memory, target} = vm.runInNewContext(source + "\n;({Memory, target})", host);
host.terminals = () => [{address: "a", labels: {
  "ai-memory.space": "s", "ai-memory.cwd": "/first", "ai-memory.agent": "codex"
}}];
host.panes = () => [{pane: "p", app: "codex"}];
assert.equal(target().cwd, "/space");
cwd = "/different";
assert.equal(target().cwd, "/different");
cwd = "/first";
host.panes = () => [{pane: "p", app: null}];
assert.equal(target().cwd, "/first");
const mod = new Memory();
mod.init({}, cx);
const scope = { workspace: "demo", project: "example" };
for (const [key, value, tool] of [
  ["path", "decisions/test.md", "memory_read_page"],
  ["handoff_id", "abc", "memory_handoff_list"],
  ["message_id", "def", "memory_message_list"]
]) {
  const item = { [key]: value, body: "private content" };
  mod.at = target();
  mod.data = { scope, memories: [item] };
  mod.copyButton({}, item, "copy");
  click(null, cx);
  for (const bit of [tool, value, scope.workspace, scope.project]) assert.ok(copied.includes(bit));
  assert.ok(!copied.includes(item.body));
  copied = null;
  cwd = "/changed";
  click(null, cx);
  assert.equal(copied, null);
  cwd = "/first";
}
timers.length = 0;
for (cwd of ["/first", "/second"]) {
  mod.load(cx, target());
  assert.equal(mod.data, null);
  timers.shift()(cx);
  await new Promise(resolve => setImmediate(resolve));
}
requests[1]({scope});
await tasks[1];
requests[0]({scope: {workspace: "other", project: "old"}});
await tasks[0];
assert.equal(mod.data.scope.project, "example");
console.log("Passed reference, clipboard, focus and out-of-order response checks.");
