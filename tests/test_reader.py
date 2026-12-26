"""Offline checks. No server, home credentials or existing repositories required."""
import json
import os
from contextlib import chdir
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "mods/ai-memory"))
import reader


class Routing(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.root = Path(work.name).resolve()
        self.enterContext(chdir(self.root))
        self.enterContext(patch.dict(os.environ, HOME=str(self.root), GIT_CONFIG_NOSYSTEM="1"))

    def test_git_free_and_nearest_marker(self):
        Path(".ai-memory.toml").write_text('workspace="work"\nproject="client"')
        Path("nested").mkdir()
        with chdir("nested"), patch("reader.shutil.which", return_value=None):
            self.assertEqual(reader.route()[0], dict(workspace="work", project="client"))
            Path(".ai-memory.toml").write_text('[capture]\nignore_paths=["tmp"]')
            self.assertEqual(reader.route()[0]["project"], "client")
            Path(".ai-memory.toml").write_text('project="another"')
            self.assertEqual(reader.route()[0], dict(workspace="default", project="another"))

    def test_no_guess(self):
        with self.assertRaises(reader.Unavailable):
            reader.route()
        for text in ('project=""', 'project="_global"', 'server="team"\nproject="demo"'):
            Path(".ai-memory.toml").write_text(text)
            with self.assertRaises(reader.Unavailable):
                reader.route()

    def test_worktree_and_upstream(self):
        def git(*args):
            subprocess.run(["git", *args], check=True, capture_output=True)
        git("init", "main")
        with chdir("main"):
            git("-c", "user.name=Test", "-c", "user.email=test@example.invalid",
                "commit", "--allow-empty", "-m", "Base")
            git("remote", "add", "origin", "git@example.invalid:fork/repo.git")
            git("remote", "add", "upstream", "https://example.invalid/Group/Sub/Repo.git")
            git("worktree", "add", "--detach", "../linked")
        with chdir("linked"):
            self.assertEqual(reader.route()[0]["project"], "group-sub-repo")
            git("remote", "remove", "upstream")
            self.assertEqual(reader.route()[0]["project"], "fork-repo")
            git("remote", "remove", "origin")
            self.assertEqual(reader.route()[0]["project"], "main")
            Path("../main/.ai-memory.toml").write_text('project="canonical"')
            self.assertEqual(reader.route()[0]["project"], "canonical")
            Path(".ai-memory.toml").write_text('project="override"')
            self.assertEqual(reader.route()[0]["project"], "override")


class ReadOnly(unittest.TestCase):
    def test_snapshot(self):
        calls = {}
        class Client:
            def read(self, name, **args):
                calls[name] = args
                if name == "recent":
                    raise TimeoutError()
                return {
                    "briefing": {"recent_pages": [{"path": "sessions/example.md", "kind": "session"}]},
                    "query": {"hits": [{"path": "decisions/example.md"}, {"path": "other.md"}],
                              "global_scope_hits": [{"path": "decisions/unrelated.md"}]},
                    "handoff_list": {"handoffs": [{"id": "h", "summary": "Summary", "next_steps": ["Step"]}]},
                    "message_list": {"messages": [{"id": "m", "subject": "Review", "body": "Request",
                                                   "from_workspace": "work", "from_project": "sender"}]}
                }[name]
        result = reader.snapshot(Client())
        self.assertEqual(set(calls), {"briefing", "recent", "query", "handoff_list", "message_list"})
        self.assertEqual(calls["message_list"]["box"], "inbox")
        self.assertEqual(result["errors"], ["recent"])
        self.assertEqual(len(result["memories"]), 1)
        self.assertEqual([d["path"] for d in result["decisions"]], ["decisions/example.md"])
        self.assertIn("Step", result["handoffs"][0]["body"])
        self.assertEqual(result["inbox"][0]["message_id"], "m")
        self.assertEqual(result["inbox"][0]["origin"], "work / sender")

    def test_scope_guard(self):
        client = reader.Reader.__new__(reader.Reader)
        client.scope = dict(workspace="work", project="expected")
        client.token, client.url = None, "https://example.invalid/mcp"
        data = {"scope": {"workspace": "work", "project": "wrong"}}
        with patch("reader.urllib.request.build_opener") as opener:
            response = opener.return_value.open.return_value.__enter__.return_value
            response.read.return_value = json.dumps({"result": {"content": [{"text": json.dumps(data)}]}}).encode()
            with self.assertRaises(reader.Unavailable):
                client.read("briefing")
            req = opener.return_value.open.call_args.args[0]
            self.assertEqual(json.loads(req.data)["params"]["arguments"], client.scope)
            with self.assertRaises(ValueError):
                client.read("write_page")
            self.assertEqual(opener.return_value.open.call_count, 1)


if __name__ == "__main__":
    unittest.main()
