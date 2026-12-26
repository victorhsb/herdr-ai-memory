"""Run on the focused machine with python -I. Only normalized display data leaves it."""
import datetime
import json
import os
import re
import shutil
import subprocess
import sys
import tomllib
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path


class Unavailable(Exception):
    pass


def git(*args):
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    result = subprocess.run(["git", *args], capture_output=True, text=True,
                            timeout=3, env=env)
    return result.stdout.strip() if not result.returncode else ""


def remote_name(url):
    if "://" in url:
        u = urllib.parse.urlsplit(url)
        if u.scheme not in ("ssh", "git", "https", "http") or not u.hostname:
            return
        path = u.path
    else:
        match = re.fullmatch(r"(?:[^/@:]+@)?[^/:\s]+:(.+)", url)
        if not match:
            return
        path = match[1]
    parts = path.lower().strip("/").removesuffix(".git").split("/")
    if parts and all(re.fullmatch(r"[a-z0-9._-]+", x) and x not in (".", "..") for x in parts):
        return "-".join(parts)


def marker(start, root):
    home = Path.home()
    # Outside HOME, stay inside the checkout or the user's own folder tree.
    stop = home if start.is_relative_to(home) else root
    for directory in (start, *start.parents):
        if stop is None and directory.stat().st_uid != os.getuid():
            break
        file = directory / ".ai-memory.toml"
        if file.exists():
            if not file.is_file() or file.stat().st_size > 131072:
                raise Unavailable("Cannot read the AI Memory marker.")
            with file.open("rb") as stream:
                data = tomllib.load(stream)
            if data.keys() - {"capture"}:
                return data, directory
        if directory == stop:
            break
    return {}, None


def route():
    cwd = Path.cwd()
    top = git("rev-parse", "--show-toplevel") if shutil.which("git") else ""
    root = Path(top) if top else None
    data, marked = marker(cwd, root)
    if not root and not marked:
        raise Unavailable("Focus a project with .ai-memory.toml or a Git checkout.")
    main = root
    if root and not data.get("project"):
        common = Path(git("rev-parse", "--git-common-dir")).resolve()
        if common.name == ".git":
            main = common.parent
        if not data and main != root:
            data, marked = marker(main, main)
    if any(key in data for key in ("server", "routes", "identity", "route")):
        raise Unavailable("Custom AI Memory routing requires a supported project marker.")
    workspace = data.get("workspace", "default")
    if "project" in data:
        project = data["project"]
    elif not root:
        if "workspace" not in data:
            raise Unavailable("Specify a project or workspace in .ai-memory.toml.")
        project = marked.name
    else:
        if data.get("identity_style", "path") != "path":
            raise Unavailable("This identity style requires an explicit project.")
        project = (remote_name(git("remote", "get-url", "upstream"))
                   or remote_name(git("remote", "get-url", "origin")) or main.name)
    if any(not isinstance(s, str) or not s or re.search(r"[\s/\\\x00-\x1f]", s)
           or s in (".", "..", "_global") for s in (workspace, project)):
        raise Unavailable("Invalid AI Memory workspace or project.")
    return {"workspace": workspace, "project": project}, (root or marked).name


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class Reader:
    def __init__(self, scope):
        self.scope = scope
        base = (Path.home() / "Library/Application Support" if sys.platform == "darwin"
                else Path(os.getenv("XDG_DATA_HOME", Path.home() / ".local/share")))
        folder = Path(os.getenv("AI_MEMORY_DATA_DIR", base / "ai-memory"))
        if not folder.is_absolute():
            raise Unavailable("AI Memory needs an absolute data directory.")
        with (folder / "config.toml").open("rb") as stream:
            cfg = tomllib.load(stream)
        server = os.getenv("AI_MEMORY_SERVER_URL") or cfg.get("server_url") or "http://" + cfg["bind"]
        u = urllib.parse.urlsplit(server)
        if u.scheme != "https" and not (u.scheme == "http" and u.hostname in ("localhost", "127.0.0.1", "::1")):
            raise Unavailable("AI Memory needs HTTPS or a loopback server.")
        self.url = server.rstrip("/") + "/mcp"
        self.token = os.getenv("AI_MEMORY_AUTH_TOKEN")
        token_file = cfg.get("auth", {}).get("bearer_token_file")
        if not self.token and token_file:
            self.token = (folder / token_file).read_text().strip()

    def read(self, name, **options):
        if name not in ("briefing", "recent", "query", "read_page", "handoff_list", "message_list"):
            raise ValueError("Unsupported request")
        params = {"name": "memory_" + name, "arguments": {**options, **self.scope}}
        payload = {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": params}
        headers = {"User-Agent": "Herdr-AI-Memory/1.0", "Content-Type": "application/json",
                   "Accept": "application/json, text/event-stream"}
        if self.token:
            headers["Authorization"] = "Bearer " + self.token
        req = urllib.request.Request(self.url, json.dumps(payload).encode(), headers)
        with urllib.request.build_opener(NoRedirect).open(req, timeout=6) as response:
            raw = response.read(4 * 1024 * 1024)
        if raw.startswith((b"event:", b"data:")):
            raw = next(line[5:] for line in raw.splitlines() if line.startswith(b"data:"))
        rpc = json.loads(raw)
        if "error" in rpc or rpc["result"].get("isError"):
            raise Unavailable("Project unavailable. Check the marker and server access.")
        data = json.loads(rpc["result"]["content"][0]["text"])
        resolved = data.get("scope") or data.get("resolved_scope")
        if name == "briefing" or resolved:
            if not isinstance(resolved, dict) or any(resolved.get(k) != v for k, v in self.scope.items()):
                raise Unavailable("AI Memory returned an unexpected project.")
        return data


def version_time(hit):
    # Search returns version UUIDs (v7), whereas briefing supplies updated_at.
    uid = hit.get("id", "")
    if re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f-]{21}", uid):
        ms = int(uid[:13].replace("-", ""), 16)
        return datetime.datetime.fromtimestamp(ms / 1000, datetime.timezone.utc).isoformat()
    return ""


def page(hit, snippets):
    path = hit["path"]
    return dict(title=hit.get("title") or path, path=path, kind=hit.get("kind") or "decision",
                date=hit.get("updated_at") or version_time(hit),
                preview=re.sub(r"</?mark>", "", snippets.get(path) or hit.get("snippet") or "")[:300])


def handoff(item):
    body = item["summary"]
    for key, heading in (("open_questions", "Open questions"), ("next_steps", "Next steps"),
                         ("files_touched", "Files")):
        if item.get(key):
            body += "\n\n" + heading + "\n" + "\n".join("• " + s for s in item[key])
    return dict(handoff_id=item["id"], title=item.get("from_agent") or "Handoff", date=item.get("created_at"),
                preview=item["summary"][:260], body=body, origin=item.get("cwd"))


def message(item):
    sender = " / ".join(filter(None, [item.get("from_workspace") or item.get("from_workspace_id"),
                                     item.get("from_project") or item.get("from_project_id")]))
    origin = " · ".join(filter(None, [sender, item.get("from_owner_user"), item.get("from_agent")]))
    return dict(message_id=item["id"], title=item.get("subject") or sender or "Incoming message", date=item.get("created_at"),
                preview=item["body"][:260], body=item["body"], origin=origin)


def snapshot(client):
    briefing = client.read("briefing", recent_pages_limit=100)
    pages = briefing["recent_pages"]
    decisions = {}
    memories = {}
    pins = {h["path"] for h in briefing.get("pinned", [])}
    for h in briefing.get("pinned", []) + pages:
        if h["path"].startswith("decisions/") or h.get("kind") == "decision":
            decisions[h["path"]] = h
        elif not h["path"].startswith(("_lint/", "_global/")):
            memories[h["path"]] = h
    errors = []

    def rows(name, field, **options):
        try:
            result = client.read(name, **options)[field]
            if not isinstance(result, list):
                raise ValueError()
            return result
        except Exception:
            errors.append(name)
            return []

    with ThreadPoolExecutor(max_workers=4) as pool:
        recent = pool.submit(rows, "recent", "hits", limit=30)
        older = pool.submit(rows, "query", "hits", query="decisions", limit=100)
        pending = pool.submit(rows, "handoff_list", "handoffs", limit=50)
        inbox = pool.submit(rows, "message_list", "messages", box="inbox", limit=50)
    snippets = {h["path"]: h.get("snippet") for h in recent.result()}
    # Only project hits qualify. The MCP result can also contain global_scope_hits.
    for hit in older.result():
        if hit["path"].startswith("decisions/"):
            decisions.setdefault(hit["path"], hit)
    entries = [dict(page(h, snippets), pinned=h["path"] in pins) for h in list(memories.values())[:24]]
    ordered = sorted((page(h, snippets) for h in decisions.values()), key=lambda x: x["date"], reverse=True)
    return dict(memories=entries, decisions=ordered[:12],
                handoffCount=briefing.get("pending_handoff_count"),
                messageCount=briefing.get("pending_message_count"),
                handoffs=[handoff(h) for h in pending.result() if h.get("state", "open") == "open"],
                inbox=[message(m) for m in inbox.result() if m.get("state", "pending") == "pending"], errors=errors)


def main():
    scope, checkout = route()
    client = Reader(scope)
    if len(sys.argv) > 1:
        expected, path = json.loads(sys.argv[1])
        if scope != expected:
            raise Unavailable("Project changed. Refresh to reload.")
        detail = client.read("read_page", path=path)
        if detail["path"] != path:
            raise Unavailable("The requested page is unavailable.")
        return dict(scope=scope, body=detail["body"])
    return dict(scope=scope, checkout=checkout, **snapshot(client))


if __name__ == "__main__":
    try:
        print(json.dumps(main(), ensure_ascii=False))
    except Unavailable as error:
        print(json.dumps({"error": str(error)}))
    except urllib.error.HTTPError as error:
        print(json.dumps({"error": "AI Memory returned HTTP %d. Check server access." % error.code}))
    except (urllib.error.URLError, TimeoutError):
        print(json.dumps({"error": "Cannot reach AI Memory. Try refreshing."}))
    except (OSError, tomllib.TOMLDecodeError):
        print(json.dumps({"error": "Cannot read the checkout or AI Memory configuration."}))
    except Exception:
        print(json.dumps({"error": "Unexpected AI Memory response. Try refreshing."}))
