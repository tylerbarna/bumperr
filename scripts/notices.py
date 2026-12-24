#!/usr/bin/env python3
"""Writes THIRD_PARTY_NOTICES.md from what is really built into the Windows program."""
import json, pathlib, subprocess
root = pathlib.Path(__file__).resolve().parent.parent
meta = json.loads(subprocess.check_output(["cargo", "metadata", "--locked", "--format-version", "1", "--filter-platform", "x86_64-pc-windows-gnu"], cwd=root, stderr=subprocess.DEVNULL))
packages = {p["id"]: p for p in meta["packages"]}
nodes = {n["id"]: n for n in meta["resolve"]["nodes"]}
seen, todo = set(), [meta["resolve"]["root"]]
while todo:
    i = todo.pop()
    if i in seen:
        continue
    seen.add(i)
    # Only what ends up in the program: no build or test tools, no macros.
    todo += [d["pkg"] for d in nodes[i]["deps"] if any(k["kind"] is None for k in d["dep_kinds"])
             and not any("proc-macro" in t["kind"] for t in packages[d["pkg"]]["targets"])]
seen.discard(meta["resolve"]["root"])
out = ["# Third-party notices", "", "Plex for Handhelds (Unofficial) is under the MIT License. It contains these open source parts.", "",
       "## Phone remote page", "", "[TweetNaCl.js](https://github.com/dchest/tweetnacl-js) 1.0.3, public domain (Unlicense).", "",
       "## Microsoft Edge WebView2 loader (WebView2Loader.dll)", "", "```text", """Copyright (C) Microsoft Corporation. All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are
met:

   * Redistributions of source code must retain the above copyright
notice, this list of conditions and the following disclaimer.
   * Redistributions in binary form must reproduce the above
copyright notice, this list of conditions and the following disclaimer
in the documentation and/or other materials provided with the
distribution.
   * The name of Microsoft Corporation, or the names of its contributors
may not be used to endorse or promote products derived from this
software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.""", "```", "",
       "## Windows program", "", "| Part | Version | License |", "| :--- | :--- | :--- |"]
texts = {}
for p in sorted((packages[i] for i in seen), key=lambda p: p["name"]):
    out.append(f"| [{p['name']}]({p['repository'] or 'https://crates.io/crates/' + p['name']}) | {p['version']} | {p['license']} |")
    folder = pathlib.Path(p["manifest_path"]).parent
    for f in sorted(folder.glob("*")):
        if f.is_file() and f.name.upper().startswith(("LICENSE", "COPYING", "NOTICE", "UNLICENSE")) and "APACHE" not in f.name.upper():
            texts.setdefault(f.read_text(errors="replace").strip(), []).append(p["name"])
out += ["", "Where a part offers a choice of licenses including MIT, it is used under MIT.", "", "## License texts", ""]
for text, names in sorted(texts.items(), key=lambda t: t[1]):
    out += [f"### {', '.join(sorted(set(names)))}", "", "```text", text.replace("```", "'''"), "```", ""]
(root / "THIRD_PARTY_NOTICES.md").write_text("\n".join(out))
print(len(seen), "parts;", sorted({packages[i]["license"] for i in seen}, key=str))
