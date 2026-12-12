"use strict";
// tools/lappu-completion.bash: the Tab completion of the lappu command. The suggestions are
// compared with the app's logic.js suggestions() on the same history, so the two pick and
// order the names alike; then what Tab puts on the line, and tools/lappu writing the cache.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { load, fakeDatabase } = require("./load");

const L = load("logic.js");
const S = load("storage.js");
const TOOLS = path.join(__dirname, "..", "tools");
const COMPLETION = path.join(TOOLS, "lappu-completion.bash");

function run(cmd, args, env, input) {
    const r = spawnSync(cmd, args, { input, encoding: "utf8",
        env: Object.assign({}, process.env, { LC_ALL: "C.UTF-8" }, env || {}) });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
}

// A database with a history of different counts and dates, some items on the list.
function setUp() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lappu-comp-"));
    const file = path.join(dir, "db.sqlite");
    const db = fakeDatabase(file);
    S.init(db);
    const adds = [["Maito", 1], ["Maitorahka", 2], ["maitorahka", 3], ["Pippurinen kinkku", 4],
        ["Kinkku", 5], ["Kinkkukiusaus", 6], ["Äidinmaito", 7], ["Ämpäri", 8], ["Öljy", 9],
        ["Leipä", 10], ["Ruisleipä", 11], ["leipä", 12], ["Jogurtti", 13], ["Mansikkajogurtti", 14],
        ["Ben & Jerry's", 15], ["Pippurinen kinkku", 16], ["Kaura juoma", 17]];
    for (const [name, now] of adds)
        S.add(db, name, now);
    // Collected: no longer on the list, so suggested again. Leipä and Jogurtti stay on it.
    for (const t of S.items(db))
        if (!["leipä", "jogurtti"].includes(L.normalize(t.name)))
            S.toggleCollected(db, t.id, 20);
    const out = run("python3", ["-B", path.join(TOOLS, "lappu.py")],
                    { LAPPU_DB: file, LAPPU_CACHE: "1", LAPPU_NOW: "30" });
    const cache = path.join(dir, "history.tsv");
    fs.writeFileSync(cache, out.split("\x1e\n")[1]);
    const onList = {};
    for (const t of S.items(db))
        if (!t.collected)
            onList[L.normalize(t.name)] = true;
    return { dir, db, cache, onList, out };
}

test("lappu.py prints the cache after the list and the separator", () => {
    const s = setUp();
    const [list, data] = s.out.split("\x1e\n");
    assert.match(list, /^To buy \(2\):\n {2}Leipä\n {2}Jogurtti\n$/);
    const lines = data.trim().split("\n");
    assert.deepEqual(lines.filter((l) => l.startsWith("L\t")), ["L\tjogurtti", "L\tleipä"]);
    // Most often first (bought twice), then most recently.
    assert.deepEqual(lines.slice(0, 4), ["H\tpippurinen kinkku\tPippurinen kinkku", "H\tleipä\tleipä",
                                         "H\tmaitorahka\tmaitorahka", "H\tkaura juoma\tKaura juoma"]);
    fs.rmSync(s.dir, { recursive: true });
});

test("suggestions: the same names in the same order as the app's suggestions()", () => {
    const s = setUp();
    const history = S.history(s.db);
    const prefixes = ["m", "mai", "MAI", "maito", "k", "kin", "kinkku", "pip", "pippurinen ki",
        "  pippurinen   ki ", "ä", "äi", "Ö", "le", "leipä", "jog", "jogurtti", "b", "ben &",
        "x", "", "  ", "juoma", "kaura j"];
    for (const p of prefixes) {
        const r = spawnSync("bash", ["-c", "source \"$1\"; _lappu_ehdotukset \"$2\" 6",
                                     "bash", COMPLETION, p],
                            { encoding: "utf8", env: Object.assign({}, process.env,
                              { LC_ALL: "C.UTF-8", LAPPU_CACHE_FILE: s.cache }) });
        assert.equal(r.status, 0, r.stderr);
        const got = r.stdout === "" ? [] : r.stdout.replace(/\n$/, "").split("\n");
        assert.deepEqual(got, [...L.suggestions(history, p, s.onList, 6)], "prefix " + JSON.stringify(p));
    }
    fs.rmSync(s.dir, { recursive: true });
});

// What Tab offers for the line typed so far (the cursor at its end).
function complete(cache, line) {
    const r = spawnSync("bash", ["-c", "source \"$1\"; COMP_LINE=$2; COMP_POINT=${#2}; _lappu; "
                                 + "printf '%s\\n' \"${COMPREPLY[@]}\"", "bash", COMPLETION, line],
                        { encoding: "utf8", env: Object.assign({}, process.env,
                          { LC_ALL: "C.UTF-8", LAPPU_CACHE_FILE: cache }) });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.replace(/\n$/, "").split("\n").filter((x) => x !== "");
}

test("Tab: the word at the cursor is completed, after the last \", \" too", () => {
    const s = setUp();
    assert.deepEqual(complete(s.cache, "lappu mai"), ["maitorahka", "Maito"]);
    assert.deepEqual(complete(s.cache, "lappu pip"), ["Pippurinen\\ kinkku"]);
    // Two words typed: only the rest of the name replaces the word at the cursor.
    assert.deepEqual(complete(s.cache, "lappu pippurinen ki"), ["kinkku"]);
    // A name completed earlier is one escaped shell word.
    assert.deepEqual(complete(s.cache, "lappu Pippurinen\\ ki"), ["Pippurinen\\ kinkku"]);
    // A match inside a name only as the first word: "juoma" in "Kaura juoma".
    assert.deepEqual(complete(s.cache, "lappu juo"), ["Kaura\\ juoma"]);
    assert.deepEqual(complete(s.cache, "lappu iso juo"), []);
    // After the item separator; "1,5 l" has no space after the comma.
    assert.deepEqual(complete(s.cache, "lappu leipä 2, pip"), ["Pippurinen\\ kinkku"]);
    assert.deepEqual(complete(s.cache, "lappu pepsi 1,5 l, öl"), ["Öljy"]);
    assert.deepEqual(complete(s.cache, "lappu ben"), ["Ben\\ \\&\\ Jerry\\'s"]);
    // On the list (not collected): not suggested.
    assert.deepEqual(complete(s.cache, "lappu jog"), []);
    assert.deepEqual(complete(s.cache, "lappu mans"), ["Mansikkajogurtti"]);
    assert.deepEqual(complete(s.cache, "lappu "), []);
    assert.deepEqual(complete(path.join(s.dir, "puuttuu.tsv"), "lappu mai"), []);
    fs.rmSync(s.dir, { recursive: true });
});

test("tools/lappu prints the list and writes the cache (ssh replaced)", () => {
    const s = setUp();
    const bin = path.join(s.dir, "bin");
    fs.mkdirSync(bin);
    // The fake ssh runs the remote command here; the database is the test's.
    fs.writeFileSync(path.join(bin, "ssh"), "#!/bin/bash\nexec bash -c \"${@: -1}\"\n", { mode: 0o755 });
    const cache = path.join(s.dir, "cache", "history.tsv");
    const env = { PATH: bin + ":" + process.env.PATH, LAPPU_DB: path.join(s.dir, "db.sqlite"),
                  LAPPU_CACHE_FILE: cache, LAPPU_NOW: "40", LAPPU_HOST: "phone" };
    const out = run(path.join(TOOLS, "lappu"), ["Kinkku 300 g,", "voi"], env);
    assert.equal(out, "back on the list: Kinkku (300 g)\nadded: voi\n"
                 + "To buy (4):\n  Leipä\n  Jogurtti\n  Kinkku  300 g\n  voi\n");
    const data = fs.readFileSync(cache, "utf8");
    assert.match(data, /^H\tkinkku\tKinkku$/m);
    assert.match(data, /^L\tkinkku$/m);
    assert.equal(fs.statSync(cache).mode & 0o777, 0o600);
    assert.deepEqual(complete(cache, "lappu kin"), ["Kinkkukiusaus", "Pippurinen\\ kinkku"]);
    // Without LAPPU_HOST it says what to set and does not call ssh.
    const r = require("node:child_process").spawnSync(path.join(TOOLS, "lappu"), [],
        { env: { PATH: env.PATH, LAPPU_CACHE_FILE: cache }, encoding: "utf8" });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /set LAPPU_HOST/);
    fs.rmSync(s.dir, { recursive: true });
});
