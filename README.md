# TreeViewer

See any folder as a ginkgo tree you can walk around. Subfolders are limbs and files are leaves. New files grow a sapling, and years-old files grow an ancient giant.

![TreeViewer by day](pictures/day.jpg)

Runs on your own computer with Python and a browser. Nothing to install, and no file or folder name leaves your machine.

## Run it

```
python start.py
```

Your browser opens. Choose a folder, then press **Start scan**. Needs Python 3.8 or newer and a browser with WebGL 2.

## Reading the tree

| On the tree | In the folder |
| --- | --- |
| Age of the tree | The typical (middle) age of the files: sapling under a month, young under a year, mature up to 3 years, old beyond that |
| Trunk | The folder you are looking at. If one subfolder outweighs the rest, it carries the trunk on upward |
| Limb | A subfolder. Thicker limbs hold more |
| Leaf cluster | One file. Bigger leaves are bigger files, and in small folders each file gets several clusters |
| Leaf color | Age, from green (new) through gold to brown (old), or file type |
| Bare pale branch | A folder that could not be read |
| Sawn stub | A folder you left out |

The same folder grows the same tree every time, until its files change or get older. The wooden stake beside a sapling is only for show.

## What it does

- Scans with exclusions, file types, depth and file limits, hidden files, and link loop detection
- Finds files by name and flies to each match
- Shows only one limb at a time, for big folders
- Copies full paths, and exports JSON, CSV and text
- Lists everything in an outline, which can open in its own window
- Works by day and by night, with a mouse, touch or keyboard

Keys: `/` find, `S` scan, `O` outline, `E` export, `N` night, arrows and `+` `-` to move, `Backspace` to step out, `Esc` to close.

![TreeViewer by night](pictures/night.jpg)

## How it is built

- `start.py` is the scanner and a small local server, using only Python's standard library
- `src/` is strict TypeScript drawing in raw WebGL2, with no libraries
- `docs/` is the built page
- `classic/` is the first version, a Tkinter window

Two parts worth a look:

- `src/grow.ts` turns folders into wood using Leonardo's rule for branch thickness, the golden angle for spacing, and a growth habit that changes with age
- `src/gl.ts` reads shader inputs out of the GLSL text at compile time, so a wrong name or value is a type error

To change the page: `npm install`, then `npm run build`. To run the tests: `python -m unittest discover tests`.

## Security

- Listens on `127.0.0.1` only, and checks the host name of every request
- Needs a random token, made fresh each run, before it lists or scans anything
- Only reads names, sizes and dates. It never opens, changes or deletes files
- Neutralizes file names that a spreadsheet would run as formulas

Exports contain full folder paths, so check them before sharing.

## Credits

Lettering is Fira Sans, under the SIL Open Font License (`docs/fira-OFL.txt`).
