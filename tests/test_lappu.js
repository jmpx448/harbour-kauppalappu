"use strict";
// tools/lappu.py (the command line tool, Python because it runs on the phone) is a port of
// logic.js parse/mergeQuantities and storage.js add. These tests run the same inputs through
// both and compare, so the two cannot drift apart unnoticed.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { load, fakeDatabase } = require("./load");

const L = load("logic.js");
const S = load("storage.js");
const j = (x) => JSON.parse(JSON.stringify(x));
const SCRIPT = path.join(__dirname, "..", "tools", "lappu.py");

function python(args, env, input) {
    const r = spawnSync("python3", ["-B"].concat(args), { input, encoding: "utf8",
                                           env: Object.assign({}, process.env, env || {}) });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
}

// Calls a function of lappu.py for every input; returns the results.
function pyMap(fn, inputs) {
    const code = "import importlib.util, json, sys\n"
        + "s = importlib.util.spec_from_file_location('lappu', sys.argv[1])\n"
        + "m = importlib.util.module_from_spec(s); s.loader.exec_module(m)\n"
        + "f = getattr(m, sys.argv[2])\n"
        + "print(json.dumps([f(*a) for a in json.load(sys.stdin)]))\n";
    return JSON.parse(python(["-I", "-c", code, SCRIPT, fn], {},
                             JSON.stringify(inputs.map((a) => (Array.isArray(a) ? a : [a])))));
}

const PARSE = ["  Milk  ", "", "   ", "2 milk", "500 g minced meat", "2kpl banaaneja",
    "Pepsi Max 1,5 l", "Water 0.5L", "eggs x2", "eggs × 3", "Apple 6", "3 pcs lemons",
    "2 lb flour", "Maito 3 + 2sin", "Milk 3+2", "Yoghurt 2 strawberry + 1 vanilla",
    "Coffee 2 + 1 + 1", "Detergent 2 + softener", "Disney+ 2", "1 % milk", "7up", "Box 2",
    "2 lohta", "3 grillimakkaraa", "Jauheliha 400 G", "2 PKT. kahvia", "Leipä\t2",
    "Äidinmaito ½", "Kaura  juoma   1,5l", "x2", "2", "Tomaatti x", "12,25 kg perunaa"];

test("parse: Python port gives the same result as logic.js", () => {
    assert.deepEqual(pyMap("parse", PARSE), PARSE.map((s) => j(L.parse(s))));
});

const MERGE = [["", ""], ["2", ""], ["", "3"], ["2", "3"], ["1,5 l", "1 l"], ["0.1 kg", "0.2 kg"],
    ["500 g", "1 kg"], ["big bag", "2"], ["3 + 2sin", "1"], ["0.7 l", "0.2 l"], ["1,05", "2"],
    ["2 KPL", "3 kpl"], ["0.0005 kg", "0.0005 kg"], ["10", "0.125"]];

test("mergeQuantities: Python port gives the same result as logic.js", () => {
    assert.deepEqual(pyMap("merge_quantities", MERGE), MERGE.map((a) => L.mergeQuantities(a[0], a[1])));
});

test("add: the same sequence gives the same tables in both", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lappu-"));
    try {
        const js = fakeDatabase();
        const py = fakeDatabase(path.join(dir, "db.sqlite"));
        S.init(js);
        S.init(py);
        const steps = [["2 l milk", 1], ["Leipä", 2], ["MILK 3 l", 3], ["Munat x6", 4],
                       ["collect", "leipä", 5], ["leipä 2", 6], ["Kahvi", 7], ["kahvi 500 g", 8]];
        for (const s of steps) {
            if (s[0] === "collect") {
                for (const db of [js, py]) {
                    const id = S.items(db).find((t) => L.normalize(t.name) === s[1]).id;
                    S.toggleCollected(db, id, s[2]);
                }
                continue;
            }
            S.add(js, s[0], s[1]);
            python([SCRIPT, s[0]], { LAPPU_DB: path.join(dir, "db.sqlite"), LAPPU_NOW: String(s[1]) });
        }
        // Several items in one call, separated by ", " — "1,5 l" stays whole.
        for (const part of ["Pepsi 1,5 l", "omenat 6"])
            S.add(js, part, 9);
        const out = python([SCRIPT, "Pepsi 1,5 l,", "omenat", "6"],
                           { LAPPU_DB: path.join(dir, "db.sqlite"), LAPPU_NOW: "9" });
        assert.match(out, /added: Pepsi \(1,5 l\)/);
        for (const table of ["items", "history"]) {
            const q = "SELECT * FROM " + table + " ORDER BY 1";
            assert.deepEqual(j(py.sqlite.prepare(q).all()), j(js.sqlite.prepare(q).all()), table);
        }
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
