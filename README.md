# Kauppalappu

> **Made with an LLM.** This app was built with heavy use of an LLM tool: most of the code,
> tests and translations were written by **Claude** (Claude Opus 5.5, Anthropic) through
> Claude Code. The author directed the work, tested every change on a Jolla phone and a
> watch, and reviewed the result.

A shopping list for Sailfish OS (5.2). *Kauppalappu* is Finnish for a shopping note. Pure
QML + JavaScript (`sailfish-qml`): no C++ and no Sailfish SDK needed. Data is kept in an
SQLite database on the phone (QtQuick.LocalStorage), in the Sailjail data directory
`~/.local/share/fi.jmp/kauppalappu/`.

- Input: `2 l milk`, `Pepsi Max 1,5 l`, `eggs x2`, `Milk 3 + 2 skimmed` (parts joined with
  plus signs are kept as the quantity verbatim). Adding the same item again merges the
  quantities: equal units are summed, anything else is chained with a plus.
- Tap to tick an item, long press to edit or delete. Pull-down menu: settings, clear collected.
  A ticked item moves to the collected ones after a three-second countdown in the row; tap the
  row meanwhile to cancel. When the last item is collected, a large tick and “All collected” are
  shown over the list for a moment (a tap closes them), and the header and the cover say so too.
- Saved lists: pull-down → Save list puts the items to buy aside under a name (for example
  tomorrow's list while Wednesday's is started) and empties the list; collected items stay.
  Pull-down → Saved lists shows them, and tapping one adds its items back after the items to
  buy (an item already to buy gets the quantities merged). Long press to delete one.
- Order: drag an item to buy by its handle (≡); the list scrolls by itself at the edges.
  A new item goes to the end.
- Suggestions from items added before: a tap fills the name into the field (`Onion `), and
  the quantity can be typed after it. A long press on a suggestion forgets it. All of them
  can be fixed (typos) or deleted in Settings → Edit suggestions; fixing a typo into a name
  that is already a suggestion combines the two.
- Watch (optional, off by default): turn on Settings → Watch list, then pull-down → Send
  to watch posts the items to buy as a notification, which a watch app such as
  [Amazfish](https://github.com/piggz/harbour-amazfish) forwards to the watch (read only).
  Adding, editing, deleting and ticking items update the list on the watch by themselves
  until everything is collected. The app does not look for a watch app or read its settings.
- Settings also show the version, license and a link to the source code.

Recognised units are listed in `UNITS` in `qml/js/logic.js` (metric units, a few Finnish
packaging abbreviations, `pcs`, `oz`, `lb`); extending the list is a one-line change.

## Install

### With Harpoon (recommended)

[Harpoon](https://github.com/JuhaniLehtimaeki/Harpoon) installs apps straight from their
GitHub releases and keeps them up to date.

<img src="docs/harpoon-qr.svg" width="160" align="right" alt="QR code: github.com/jmpx448/harbour-kauppalappu">

1. Install Harpoon from its [latest release](https://github.com/JuhaniLehtimaeki/Harpoon/releases/latest)
   (Sailfish OS 5.0+, allow untrusted software in Settings).
2. In Harpoon, add an app: **scan the QR code**, or paste
   `https://github.com/jmpx448/harbour-kauppalappu`.

New versions then come through Harpoon. The release RPMs are built and signed by the
[Release workflow](.github/workflows/release.yml), so Harpoon can check where a package was
built: set **Check build provenance** to **Refuse unless verified**. Install updates from one
place only: if you also have Kauppalappu from another source, use just one of them.

### By hand

Download the `.noarch.rpm` from the [latest release](https://github.com/jmpx448/harbour-kauppalappu/releases/latest)
and install it with the file manager (allow untrusted software in Settings), or in developer mode:
`devel-su pkcon install-local harbour-kauppalappu-<version>-<release>.noarch.rpm`.
`gh attestation verify <rpm> --repo jmpx448/harbour-kauppalappu` checks that a file was built
from this repository.

## Command line (optional)

`tools/lappu` lists and adds items from a computer over ssh. It pipes `tools/lappu.py` to the
phone's python3, so nothing is installed on the phone. It needs developer mode with SSH turned
on (Settings → Developer tools); a key login saves typing the password every time.

    export LAPPU_HOST=defaultuser@192.168.1.20   # or a Host from ~/.ssh/config
    lappu                       # list the items to buy
    lappu milk 2 l, bread       # add items, separated by a comma and a space

Adding works like the app's input field: quantities are recognised, the same item merges, a
collected item goes back on the list, and the suggestions learn the name. An open app shows the
change within two seconds. Tab completion of item names from the history:
`ln -s "$PWD/tools/lappu-completion.bash" ~/.local/share/bash-completion/completions/lappu`
(it reads a cache that every `lappu` run refreshes, so Tab never waits for the phone).

## Translations

Qt Linguist files in `translations/` (`harbour-kauppalappu-<lang>.ts`); the source language
is English. Finnish (the app's original language) is reviewed by the author. **German,
Spanish, French, Italian, Dutch, Polish, Russian and Swedish were translated by the LLM** —
the texts are short and generic, but corrections from native speakers are very welcome.

New language: copy an existing `.ts` file to `harbour-kauppalappu-<lang>.ts`, set
`language="<lang>"`, run `make ts` and translate (Qt Linguist or a text editor).

## Development

    make test     # Node >= 22: logic, storage (node:sqlite as a LocalStorage stand-in), ES5 guard
    make ts       # refresh translations/*.ts from the sources (lupdate-qt5)
    make copy     # builds the noarch RPM (needs lrelease-qt5, rpmbuild) and copies it to the phone's /tmp
    # on the phone: devel-su pkcon -y -p install-local /tmp/harbour-kauppalappu-<version>-<release>.noarch.rpm

The spec builds from a source tarball (`Source0`): `make rpm` packs the work tree into
`dist/`, and on the Sailfish OS OBS ([SailfishOS:Chum](https://github.com/sailfishos-chum/main))
the `tar_git` service packs a git tag. The `.qm` translations are built in `%build`. The
same spec gives the Harbour RPM; the Chum metadata at the end of `%description` is only
included in Chum builds (`%{?_chum}`). OBS `_service` for a release:

    <services>
      <service name="tar_git">
        <param name="url">https://github.com/jmpx448/harbour-kauppalappu.git</param>
        <param name="branch">main</param>
        <param name="revision">0.2.4-2</param>
      </service>
    </services>

**Qt 5.6 = ES5:** no `let`/`const`/arrow functions/template strings under `qml/`
(`tests/test_es5.js`). QtQuick imports are `2.0`, no Qt >= 5.7 features (e.g. `padding`).
Sailjail prevents starting the app over SSH — open it from the phone's UI.

The icon is drawn by `icons/draw.sh` (ImageMagick 7).

## License

GPL-3.0-or-later, see [LICENSE](LICENSE). © 2026 jmpx448.

Versions up to 0.2.9 were released under the MIT license.
