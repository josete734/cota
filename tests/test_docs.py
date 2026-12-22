"""Keep versions, the MCP tool table and the links between guides in step with the code."""

import json
from pathlib import Path
import re
import unittest

from cota import __version__, mcp_server

ROOT = Path(__file__).resolve().parents[1]


def read(path):
    return (ROOT / path).read_text(encoding="utf-8")


def anchors(text):
    """Return the heading IDs GitHub creates."""
    text = re.sub(r"^```.*?^```", "", text, flags=re.M | re.S)
    return {re.sub(r"[^\w\- ]", "", title.lower()).strip().replace(" ", "-")
            for title in re.findall(r"^#{1,6} (.+)$", text, re.M)}


class Docs(unittest.TestCase):
    def test_every_part_has_the_same_version(self):
        self.assertEqual(json.loads(read("package.json"))["version"], __version__)
        for path in ("cloud/peer.py", "cloud/worker.mjs"):
            self.assertIn(f'VERSION = "{__version__}"', read(path), path)
        self.assertRegex(read("CHANGELOG.md"), rf"\A# Changelog\n\n## \[{re.escape(__version__)}\]")
        self.assertIn(f"placeholder: {__version__}", read(".github/ISSUE_TEMPLATE/bug_report.yml"))
        quick = read("README.md")
        self.assertEqual(set(re.findall(r"(?:Cota[ -]|cota-studio-|/v)(\d+\.\d+\.\d+)", quick)), {__version__})

    def test_guide_lists_every_tool_as_the_server_describes_it(self):
        rows = [f"| `{t['name']}` | `{t['scope']}` | {t['description']} |"
                for t in mcp_server.setup_profile()["tools"]]
        self.assertEqual(re.findall(r"^\| `cota_\w+` .+$", read("docs/MCP.md"), re.M), rows)

    def test_links_between_guides_resolve(self):
        for guide in [*ROOT.glob("*.md"), *ROOT.glob("docs/*.md"), *ROOT.glob("cloud/*.md")]:
            name, text = guide.name, guide.read_text(encoding="utf-8")
            for target in re.findall(r"\]\(([^)\s]+)\)|(?:href|src)=\"([^\"]+)\"", text):
                target = target[0] or target[1]
                if re.match(r"[a-z]+:", target):
                    continue
                path, _, anchor = target.partition("#")
                file = guide.parent / path if path else guide
                self.assertTrue(file.exists(), f"{name}: {target}")
                if anchor:
                    self.assertIn(anchor, anchors(file.read_text(encoding="utf-8")), f"{name}: {target}")


if __name__ == "__main__":
    unittest.main()
