# TreeViewer

A desktop app that maps any folder as a tree. Search the results, copy paths, and export to JSON, CSV or text.

One Python file, standard library only. Nothing to install with pip.

```
├── 📄 README.md (812 B)
├── 📁 docs/
│   └── 📄 guide.pdf (47.2 KB)
└── 📁 src/
    ├── 📄 app.py (4.2 KB)
    └── 📁 utils/
        └── 📄 helpers.py (1.2 KB)
```

## Features

- Scans in the background with a live count and a Stop button
- Skips folders by name (`node_modules`) or by path
- Filters by file extension, depth, file count and hidden files
- Detects symbolic link loops
- Marks folders it can't open instead of showing them as empty
- Searches results and steps through each match
- Right-click to copy a full path
- Light and dark mode, and results that pop out into their own window

## Run it

Needs Python 3.8 or newer.

```
python TreeViewer.py
```

Built for Windows. It should also run on macOS and Linux. If Linux reports that `tkinter` is missing, install it with `sudo apt install python3-tk`.

## How to use

1. Choose a folder with **Browse**.
2. Add exclusions or filters if you need them.
3. Press **Start Scan**.
4. Search the results, or export them.

| Option | What it does |
| --- | --- |
| Exclude Subfolders | A folder name, a path inside the scanned folder, or a full path |
| File Extension Filter | For example `.py,.txt`. Leave empty for all files |
| Max depth | How many levels to show. 1 is the top level only |
| Max files | Stops the scan after this many files. 0 means no limit |
| Follow symbolic links | Off by default. Linked folders are listed but not opened |

## Exports

| Format | Best for |
| --- | --- |
| JSON | Scripts. Keeps the full folder structure |
| CSV | Excel. One row per item, with sizes in bytes for sorting |
| TXT | Documentation. The tree as shown on screen |

In the CSV, names that start with `=`, `+`, `-` or `@` get a leading `'` so a spreadsheet can't run them as formulas.

Exports contain full folder paths and file names, so check them before sharing.
