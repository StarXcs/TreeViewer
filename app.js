"use strict";
(() => {
  // src/model.ts
  function match(node, handlers) {
    return handlers[node.kind](node);
  }
  var emptySummary = () => ({
    total_files: 0,
    total_folders: 0,
    total_size: 0,
    excluded_items: 0,
    symlinks_found: 0,
    symlinks_followed: 0,
    unreadable_items: 0,
    depth_limited_folders: 0,
    limit_reached: false,
    stopped: false
  });
  var WIRE_KINDS = ["folder", "file", "error", "excluded"];
  var Flag = { Link: 1, NotFollowed: 2, DepthLimited: 4, Unreadable: 8 };
  var newTotals = () => ({ files: 0, folders: 0, size: 0, newest: 0 });
  var Forest = class {
    constructor(rootPath, sep, time, options) {
      this.rootPath = rootPath;
      this.sep = sep;
      this.time = time;
      this.options = options;
      const trimmed = rootPath.replace(/[\\/]+$/, "");
      const name = trimmed.slice(Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\")) + 1);
      this.root = {
        id: 0,
        kind: "folder",
        name: name || rootPath,
        parent: null,
        children: [],
        link: null,
        depthLimited: false,
        error: null,
        totals: newTotals()
      };
      this.nodes = [this.root];
    }
    rootPath;
    sep;
    time;
    options;
    root;
    nodes;
    summary = emptySummary();
    add([parentId, kind, name, size, modified, flags, extra]) {
      const parent = this.nodes[parentId];
      if (parent?.kind !== "folder") throw new Error("The scan sent an item with no folder.");
      const base = { id: this.nodes.length, name, parent };
      const link = flags & Flag.Link && typeof extra === "string" ? { target: extra, followed: !(flags & Flag.NotFollowed) } : null;
      const node = (() => {
        switch (WIRE_KINDS[kind]) {
          case "folder":
            return {
              ...base,
              kind: "folder",
              children: [],
              link,
              error: null,
              depthLimited: Boolean(flags & Flag.DepthLimited),
              totals: newTotals()
            };
          case "file":
            return { ...base, kind: "file", size, modified, link };
          case "excluded":
            return { ...base, kind: "excluded" };
          default:
            return typeof extra === "string" || extra === null ? { ...base, kind: "error", reason: extra ?? "Could not be read", target: null } : { ...base, kind: "error", reason: extra[0], target: extra[1] };
        }
      })();
      parent.children.push(node);
      this.nodes.push(node);
    }
    markUnreadable(id, error) {
      const node = this.nodes[id];
      if (node?.kind === "folder") node.error = error;
    }
    /** Add up what each folder holds. Children always come after their parent. */
    tally() {
      for (const node of this.nodes) if (node.kind === "folder") node.totals = newTotals();
      for (let i = this.nodes.length - 1; i > 0; i--) {
        const node = this.nodes[i];
        const up = node.parent.totals;
        if (node.kind === "file") {
          up.files += 1;
          up.size += node.size ?? 0;
          up.newest = Math.max(up.newest, node.modified ?? 0);
        } else if (node.kind === "folder") {
          up.files += node.totals.files;
          up.folders += node.totals.folders + 1;
          up.size += node.totals.size;
          up.newest = Math.max(up.newest, node.totals.newest);
        }
      }
    }
    path(node) {
      if (!node.parent) return this.rootPath;
      const folder = this.path(node.parent);
      return folder.endsWith(this.sep) ? folder + node.name : folder + this.sep + node.name;
    }
  };
  function lineage(node) {
    const line = [];
    for (let step2 = node; step2; step2 = step2.parent) line.unshift(step2);
    return line;
  }
  function isInside(node, folder) {
    for (let step2 = node; step2; step2 = step2.parent) if (step2 === folder) return true;
    return false;
  }

  // src/format.ts
  var count = (value) => value.toLocaleString("en-US");
  var plural = (value, one, many = `${one}s`) => `${count(value)} ${value === 1 ? one : many}`;
  function oneDecimal(value) {
    const tenths = value * 10;
    const floor = Math.floor(tenths);
    const rounded = tenths - floor === 0.5 ? floor + floor % 2 : Math.round(tenths);
    return (rounded / 10).toFixed(1);
  }
  function formatSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    const units = ["KB", "MB", "GB", "TB"];
    let value = bytes / 1024;
    let unit2 = 0;
    while (value >= 1024 && unit2 < units.length - 1) {
      value /= 1024;
      unit2++;
    }
    return `${oneDecimal(value)} ${units[unit2]}`;
  }
  var formatDate = (seconds) => new Date(seconds * 1e3).toLocaleDateString(void 0, { day: "numeric", month: "long", year: "numeric" });
  var extensionOf = (name) => {
    const dot2 = name.lastIndexOf(".");
    return dot2 > 0 ? name.slice(dot2).toLowerCase() : "";
  };
  var lineFor = (node) => match(node, {
    folder: (folder) => {
      const mark = folder.link && !folder.link.followed ? " \u{1F517}" : "";
      const note = folder.error ? ` \u274C ${folder.error}` : folder.depthLimited ? " (not opened: max depth)" : "";
      return `\u{1F4C1} ${folder.name}${mark}/${note}`;
    },
    file: (file) => {
      const mark = file.link && !file.link.followed ? " \u{1F517}" : "";
      return `\u{1F4C4} ${file.name}${mark}${file.size === null ? "" : ` (${formatSize(file.size)})`}`;
    },
    error: (error) => `\u274C ${error.name}${error.target === null ? "" : " \u{1F517}\u{1F504}"} (${error.reason})`,
    excluded: (excluded) => `\u{1F6AB} ${excluded.name}/ (excluded)`
  }).replaceAll("\n", " ");
  var FILE_TYPES = {
    code: [
      ".py",
      ".js",
      ".ts",
      ".tsx",
      ".jsx",
      ".mjs",
      ".c",
      ".h",
      ".cpp",
      ".cs",
      ".java",
      ".go",
      ".rs",
      ".rb",
      ".php",
      ".swift",
      ".kt",
      ".sh",
      ".ps1",
      ".psm1",
      ".bat",
      ".cmd",
      ".html",
      ".css",
      ".scss",
      ".vue",
      ".sql",
      ".lua",
      ".r"
    ],
    documents: [".md", ".txt", ".pdf", ".doc", ".docx", ".odt", ".rtf", ".ppt", ".pptx", ".tex", ".epub", ".log"],
    images: [
      ".png",
      ".jpg",
      ".jpeg",
      ".gif",
      ".svg",
      ".webp",
      ".bmp",
      ".ico",
      ".tif",
      ".tiff",
      ".heic",
      ".psd",
      ".ai",
      ".mp4",
      ".mov",
      ".avi",
      ".mkv",
      ".webm",
      ".mp3",
      ".wav",
      ".flac",
      ".m4a",
      ".ogg"
    ],
    data: [
      ".json",
      ".csv",
      ".xml",
      ".yaml",
      ".yml",
      ".toml",
      ".ini",
      ".cfg",
      ".conf",
      ".xlsx",
      ".xls",
      ".db",
      ".sqlite",
      ".parquet",
      ".lock",
      ".env",
      ".reg",
      ".tsv"
    ],
    other: []
  };
  var TYPE_BY_EXTENSION = new Map(
    Object.keys(FILE_TYPES).flatMap((type) => FILE_TYPES[type].map((ext) => [ext, type]))
  );
  var typeOf = (file) => TYPE_BY_EXTENSION.get(extensionOf(file.name)) ?? "other";

  // src/math.ts
  var TAU = Math.PI * 2;
  var clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  var mix = (a, b, t) => a + (b - a) * t;
  var smooth = (low, high, value) => {
    const t = clamp((value - low) / (high - low), 0, 1);
    return t * t * (3 - 2 * t);
  };
  var add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  var sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  var scale = (a, by) => [a[0] * by, a[1] * by, a[2] * by];
  var dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  var cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
  var length = (a) => Math.hypot(a[0], a[1], a[2]);
  var unit = (a) => scale(a, 1 / (length(a) || 1));
  var mix3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
  function sidesOf(axis) {
    const helper = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const side = unit(cross(helper, axis));
    return [side, cross(axis, side)];
  }
  function lean(axis, angle, around) {
    const [side, front] = sidesOf(axis);
    const out = add(scale(side, Math.cos(around)), scale(front, Math.sin(around)));
    return unit(add(scale(axis, Math.cos(angle)), scale(out, Math.sin(angle))));
  }
  function multiply(a, b) {
    const out = new Float32Array(16);
    for (let col = 0; col < 4; col++) {
      for (let row = 0; row < 4; row++) {
        let sum = 0;
        for (let k = 0; k < 4; k++) sum += a[k * 4 + row] * b[col * 4 + k];
        out[col * 4 + row] = sum;
      }
    }
    return out;
  }
  function perspective(fov, aspect, near, far, shift) {
    const f = 1 / Math.tan(fov / 2);
    return new Float32Array([
      f / aspect,
      0,
      0,
      0,
      0,
      f,
      0,
      0,
      -shift[0],
      -shift[1],
      (far + near) / (near - far),
      -1,
      0,
      0,
      2 * far * near / (near - far),
      0
    ]);
  }
  var orthographic = (size, near, far) => new Float32Array([
    1 / size,
    0,
    0,
    0,
    0,
    1 / size,
    0,
    0,
    0,
    0,
    -2 / (far - near),
    0,
    0,
    0,
    -(far + near) / (far - near),
    1
  ]);
  function lookAt(eye, target) {
    const back = unit(sub(eye, target));
    const right = unit(cross([0, 1, 0], back));
    const up = cross(back, right);
    return new Float32Array([
      right[0],
      up[0],
      back[0],
      0,
      right[1],
      up[1],
      back[1],
      0,
      right[2],
      up[2],
      back[2],
      0,
      -dot(right, eye),
      -dot(up, eye),
      -dot(back, eye),
      1
    ]);
  }
  function project(m, p) {
    const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
    return [
      (m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w,
      (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w,
      w
    ];
  }
  function randomFrom(seed) {
    let state = 2166136261;
    for (let i = 0; i < seed.length; i++) state = Math.imul(state ^ seed.charCodeAt(i), 16777619);
    return () => {
      state = state + 1831565813 | 0;
      let t = Math.imul(state ^ state >>> 15, 1 | state);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  // src/age.ts
  var DAY = 86400;
  var STAGES = [
    { stage: "sapling", label: "Sapling", below: 31 },
    { stage: "young", label: "Young tree", below: 366 },
    { stage: "mature", label: "Mature tree", below: 1100 },
    { stage: "old", label: "Old tree", below: Infinity }
  ];
  var GROWTH = [[1, 0], [31, 0.28], [183, 0.52], [366, 0.66], [1100, 0.86], [2400, 1]];
  function maturityAt(days) {
    const after = GROWTH.findIndex(([at]) => days < at);
    if (after === 0) return 0;
    if (after < 0) return 1;
    const [from, low] = GROWTH[after - 1];
    const [to, high] = GROWTH[after];
    return mix(low, high, Math.log(days / from) / Math.log(to / from));
  }
  function treeAge(folder, now2) {
    const dates = [];
    const queue = [folder];
    for (const next of queue) {
      for (const child of next.children) {
        if (child.kind === "folder") queue.push(child);
        else if (child.kind === "file" && child.modified) dates.push(child.modified);
      }
    }
    if (!dates.length) return { stage: "young", label: "Young tree", days: null, maturity: 0.55 };
    dates.sort((a, b) => a - b);
    const days = clamp((now2 - dates[Math.floor(dates.length / 2)]) / DAY, 0, 36500);
    const { stage, label } = STAGES.find(({ below }) => days < below);
    return { stage, label, days, maturity: maturityAt(days) };
  }
  var span = (days) => {
    const [value, one] = days < 2 ? [Math.max(1, Math.round(days * 24)), "hour"] : days < 60 ? [Math.round(days), "day"] : days < 730 ? [Math.round(days / 30.44), "month"] : [Math.floor(days / 365.25), "year"];
    return `${count(value)} ${one}${value === 1 ? "" : "s"}`;
  };
  var describeAge = ({ label, days }) => days === null ? label : `${label}, files around ${span(days)} old`;

  // src/colors.ts
  var hex = (code) => [1, 3, 5].map((at) => parseInt(code.slice(at, at + 2), 16));
  var DAY2 = 86400;
  var LINK_COLOR = hex("#b3a2d6");
  var NO_DATE = hex("#d4a017");
  var AGES = [
    { label: "This week", days: 7, color: hex("#8fbf3f") },
    { label: "This month", days: 31, color: hex("#c3c832") },
    { label: "This year", days: 366, color: hex("#efbb1c") },
    { label: "1 to 3 years", days: 1100, color: hex("#dd9413") },
    { label: "Older", days: Infinity, color: hex("#ad6424") }
  ];
  var TYPES = {
    code: { label: "Code", color: hex("#efbb1c") },
    documents: { label: "Documents", color: hex("#9dbd4a") },
    images: { label: "Images and media", color: hex("#e0703a") },
    data: { label: "Data", color: hex("#5fae9b") },
    other: { label: "Other", color: hex("#b59a86") }
  };
  function ageOf(modified, now2) {
    const days = (now2 - modified) / DAY2;
    return AGES.findIndex((age) => days < age.days);
  }
  function ageColor(modified, now2) {
    const days = Math.max(0.5, (now2 - modified) / DAY2);
    const stops = [2, 18, 190, 760, 2e3];
    const last = stops.length - 1;
    const i = stops.findIndex((stop) => days < stop);
    if (i === 0) return AGES[0].color;
    if (i < 0) return AGES[last].color;
    const t = clamp(Math.log(days / stops[i - 1]) / Math.log(stops[i] / stops[i - 1]), 0, 1);
    const a = AGES[i - 1].color, b = AGES[i].color;
    return [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
  }
  function leafColor(node, mode, now2) {
    if (node.kind === "folder") {
      if (node.link) return LINK_COLOR;
      return mode === "age" && node.totals.newest ? ageColor(node.totals.newest, now2) : NO_DATE;
    }
    if (node.kind !== "file") return NO_DATE;
    if (node.link) return LINK_COLOR;
    if (mode === "type") return TYPES[typeOf(node)].color;
    return node.modified ? ageColor(node.modified, now2) : NO_DATE;
  }
  function legend(mode, now2) {
    return mode === "age" ? AGES.map(({ label, color }, i) => ({
      label,
      color,
      holds: (file) => file.modified !== null && ageOf(file.modified, now2) === i
    })) : Object.keys(TYPES).map((type) => ({ ...TYPES[type], holds: (file) => typeOf(file) === type }));
  }

  // src/dom.ts
  function elements(types) {
    const found = Object.entries(types).map(([id, type]) => {
      const element = document.getElementById(id);
      if (!(element instanceof type)) throw new Error(`#${id} is missing from the page`);
      return [id, element];
    });
    return Object.fromEntries(found);
  }
  function make(tag, props = {}, ...children) {
    const { aria, ...rest } = props;
    const element = Object.assign(document.createElement(tag), rest);
    for (const [name, value] of Object.entries(aria ?? {})) element.setAttribute(name === "role" ? name : `aria-${name}`, value);
    element.append(...children);
    return element;
  }
  var cssColor = ([r, g, b]) => `rgb(${r | 0} ${g | 0} ${b | 0})`;
  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const area = make("textarea", { value: text, className: "offscreen" });
      document.body.append(area);
      area.select();
      const worked = document.execCommand("copy");
      area.remove();
      return worked;
    }
  }
  var remember = {
    get(key) {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem(key, value);
      } catch {
      }
    }
  };

  // src/exports.ts
  var buildExport = (forest2, format) => EXPORTERS[format](forest2);
  var EXPORTERS = {
    json: (forest2) => ({ extension: "json", type: "application/json", text: toJson(forest2) }),
    csv: (forest2) => ({ extension: "csv", type: "text/csv", text: toCsv(forest2) }),
    txt: (forest2) => ({ extension: "txt", type: "text/plain", text: toText(forest2) })
  };
  var listed = (folder) => folder.children.filter((child) => child.kind !== "excluded");
  var marked = (name, link) => link && !link.followed ? `${name} \u{1F517}` : name;
  function exportName(node) {
    switch (node.kind) {
      case "folder":
      case "file":
        return marked(node.name, node.link);
      case "error":
        return node.target === null ? node.name : `${node.name} \u{1F517}\u{1F504}`;
      case "excluded":
        return node.name;
    }
  }
  function toJson(forest2) {
    const linkFields = (link) => link ? { symlink: true, target: link.target } : {};
    const describe = (node) => {
      const path = forest2.path(node);
      switch (node.kind) {
        case "folder":
          return {
            type: "folder",
            path,
            ...linkFields(node.link),
            ...node.link && !node.link.followed ? {} : { children: structure(node) },
            ...node.depthLimited ? { depth_limited: true } : {},
            ...node.error ? { error: node.error } : {}
          };
        case "file":
          return { type: "file", path, ...linkFields(node.link), ...node.size === null ? {} : { size: node.size } };
        case "error":
          return {
            type: "error",
            path,
            error: node.reason,
            ...node.target === null ? {} : { symlink: true, target: node.target }
          };
        case "excluded":
          return { type: "excluded", path };
      }
    };
    const structure = (folder) => new Pairs(listed(folder).map((child) => [exportName(child), describe(child)]));
    return stringify({
      root_path: forest2.rootPath,
      scan_time: forest2.time,
      excluded_folders: forest2.options.exclusions,
      extension_filter: forest2.options.extensions,
      sizes_included: forest2.options.sizes,
      structure: structure(forest2.root),
      summary: { ...forest2.summary }
    });
  }
  var Pairs = class {
    constructor(entries) {
      this.entries = entries;
    }
    entries;
  };
  function stringify(value, indent = "") {
    if (value === null || typeof value !== "object") return JSON.stringify(value);
    const inner = `${indent}  `;
    if (Array.isArray(value)) {
      if (!value.length) return "[]";
      return `[
${value.map((item) => inner + stringify(item, inner)).join(",\n")}
${indent}]`;
    }
    const entries = value instanceof Pairs ? value.entries : Object.entries(value);
    if (!entries.length) return "{}";
    return `{
${entries.map(([key, item]) => `${inner}${JSON.stringify(key)}: ${stringify(item, inner)}`).join(",\n")}
${indent}}`;
  }
  var safe = (value) => {
    const text = typeof value === "string" && /^[=+\-@\t\r]/.test(value) ? `'${value}` : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  function toCsv(forest2) {
    const rows = [
      ["Path", "Name", "Type", "Size", "Parent Directory", "Status", "Symlink", "Target", "Size (Bytes)"]
    ];
    const visit = (folder, parentPath) => {
      for (const node of listed(folder)) {
        const path = forest2.path(node);
        const size = node.kind === "file" ? node.size : null;
        const status = node.kind === "error" ? node.reason : node.kind !== "folder" ? "Normal" : node.depthLimited ? "Not opened (max depth)" : node.error ?? "Normal";
        const link = node.kind === "folder" || node.kind === "file" ? node.link : null;
        const target = node.kind === "error" ? node.target : link?.target ?? null;
        rows.push([
          path,
          exportName(node),
          node.kind,
          size === null ? "" : formatSize(size),
          parentPath,
          status,
          target === null ? "No" : "Yes",
          target ?? "",
          size ?? ""
        ]);
        if (node.kind === "folder") visit(node, path);
      }
    };
    visit(forest2.root, "");
    return `\uFEFF${rows.map((row) => `${row.map(safe).join(",")}\r
`).join("")}`;
  }
  function treeLines(root) {
    const lines = [];
    const visit = (folder, prefix) => {
      const children = listed(folder);
      children.forEach((node, i) => {
        const last = i === children.length - 1;
        lines.push(`${prefix}${last ? "\u2514\u2500\u2500 " : "\u251C\u2500\u2500 "}${lineFor(node)}`);
        if (node.kind === "folder") visit(node, prefix + (last ? "    " : "\u2502   "));
      });
    };
    visit(root, "");
    return lines;
  }
  function toText(forest2) {
    const { summary, options } = forest2;
    const [day = "", clock = ""] = forest2.time.split("T");
    const header = [
      "\u{1F4C2} DIRECTORY MAP",
      "\u2550".repeat(81),
      "",
      `\u{1F4C1} Root Directory: ${forest2.rootPath}`,
      `\u23F0 Scan Time: ${day} ${clock.slice(0, 8)}`,
      `\u{1F4C4} Total Files: ${count(summary.total_files)}`,
      `\u{1F4C1} Total Folders: ${count(summary.total_folders)}`,
      `\u{1F4BE} Total Size: ${options.sizes ? formatSize(summary.total_size) : "Size not calculated"}`
    ];
    if (summary.excluded_items) header.push(`\u{1F6AB} Excluded Items: ${count(summary.excluded_items)}`);
    if (summary.stopped) header.push("\u23F9 SCAN STOPPED - Results are incomplete");
    if (summary.unreadable_items) header.push(`\u274C Could Not Read: ${count(summary.unreadable_items)}`);
    if (summary.depth_limited_folders) {
      header.push(`\u26A0\uFE0F  MAX DEPTH REACHED - ${count(summary.depth_limited_folders)} folder(s) not opened`);
    }
    if (summary.limit_reached) header.push("\u26A0\uFE0F  FILE LIMIT REACHED - Results may be incomplete");
    if (summary.symlinks_found) {
      const followed = summary.symlinks_followed ? ` (${count(summary.symlinks_followed)} followed)` : "";
      header.push(`\u{1F517} Symbolic Links: ${count(summary.symlinks_found)}${followed}`);
    }
    if (options.extensions.length) header.push(`\u{1F50D} Extension Filter: ${options.extensions.join(", ")}`);
    if (options.exclusions.length) {
      header.push("", "\u{1F6AB} EXCLUDED FOLDERS:", ...options.exclusions.map((folder) => `   \u2022 ${folder}`), "");
    }
    return `${header.join("\n")}
${"\u2550".repeat(85)}

${treeLines(forest2.root).join("\n")}
`;
  }

  // src/outline.ts
  var Outline = class {
    constructor(list, events) {
      this.list = list;
      this.events = events;
      list.append(this.sheet);
      list.addEventListener("scroll", () => this.draw(), { passive: true });
      list.addEventListener("click", (event) => this.onClick(event));
      list.addEventListener("dblclick", (event) => {
        const node = this.nodeAt(event);
        if (node?.kind === "folder") this.events.open(node);
      });
      list.addEventListener("contextmenu", (event) => {
        const node = this.nodeAt(event);
        if (!node) return;
        event.preventDefault();
        this.events.choose(node);
      });
      list.addEventListener("keydown", (event) => this.onKey(event));
      new ResizeObserver(() => this.refresh()).observe(list);
    }
    list;
    events;
    rows = [];
    place = /* @__PURE__ */ new Map();
    closed = /* @__PURE__ */ new Set();
    sheet = make("div", { className: "rows" });
    root = null;
    chosen = null;
    matches = /* @__PURE__ */ new Set();
    rowHeight = 30;
    drawn = "";
    show(root, items) {
      this.root = root;
      this.closed.clear();
      if (items > 3e5) for (const child of root.children) this.closed.add(child);
      this.chosen = null;
      this.list.scrollTop = 0;
      this.layOut();
    }
    /** Close or open every folder at once. */
    foldAll(fold) {
      this.closed.clear();
      const visit = (folder) => {
        for (const child of folder.children) {
          if (child.kind !== "folder") continue;
          this.closed.add(child);
          visit(child);
        }
      };
      if (fold && this.root) visit(this.root);
      this.layOut();
    }
    setMatches(matches) {
      this.matches = matches;
      this.refresh();
    }
    choose(node) {
      this.chosen = node;
      if (node) {
        let hidden = false;
        for (let up = node.parent; up; up = up.parent) hidden = this.closed.delete(up) || hidden;
        if (hidden) this.layOut();
        const at = this.place.get(node);
        if (at !== void 0) {
          const top = at * this.rowHeight;
          const { scrollTop, clientHeight } = this.list;
          if (top < scrollTop + this.rowHeight || top > scrollTop + clientHeight - this.rowHeight * 2) {
            this.list.scrollTop = top - clientHeight / 2;
          }
        }
      }
      this.refresh();
    }
    refresh() {
      this.drawn = "";
      this.draw();
    }
    layOut() {
      this.rows = [];
      this.place = /* @__PURE__ */ new Map();
      const visit = (folder, depth) => {
        for (const node of folder.children) {
          this.place.set(node, this.rows.length);
          this.rows.push({ node, depth });
          if (node.kind === "folder" && !this.closed.has(node)) visit(node, depth + 1);
        }
      };
      if (this.root) visit(this.root, 0);
      this.refresh();
    }
    draw() {
      const { list, rows } = this;
      if (!list.clientHeight) return;
      this.rowHeight = parseFloat(getComputedStyle(list).getPropertyValue("--row")) || 30;
      const first = Math.max(0, Math.floor(list.scrollTop / this.rowHeight) - 6);
      const last = Math.min(rows.length, first + Math.ceil(list.clientHeight / this.rowHeight) + 12);
      const key = `${first}-${last}`;
      if (key === this.drawn) return;
      this.drawn = key;
      this.sheet.style.height = `${rows.length * this.rowHeight}px`;
      this.sheet.replaceChildren(...rows.slice(first, last).map(({ node, depth }, i) => this.row(node, depth, first + i)));
      const active = this.chosen && this.place.get(this.chosen);
      if (typeof active === "number" && active >= first && active < last) list.setAttribute("aria-activedescendant", `row-${active}`);
      else list.removeAttribute("aria-activedescendant");
    }
    row(node, depth, index) {
      const folder = node.kind === "folder" && node.children.length > 0;
      const open2 = folder && !this.closed.has(node);
      const twist = make("span", { className: folder ? "twist" : "twist none" });
      const mark = make("span", { className: `mark ${node.kind}` });
      if (node.kind === "file" || node.kind === "folder" && node.link) mark.style.background = cssColor(this.events.color(node));
      const note = node.kind === "folder" ? node.error ?? (node.depthLimited ? "not opened" : node.link && !node.link.followed ? "link" : `${count(node.totals.files)}`) : node.kind === "file" ? node.size === null ? "" : formatSize(node.size) : node.kind === "error" ? node.reason : "left out";
      const row = make("div", {
        id: `row-${index}`,
        className: `row ${node.kind}${node === this.chosen ? " chosen" : ""}${this.matches.has(node) ? " match" : ""}`,
        title: node.name,
        aria: {
          role: "treeitem",
          level: String(depth + 1),
          selected: String(node === this.chosen),
          ...folder ? { expanded: String(open2) } : {}
        }
      }, twist, mark, make("span", { className: "name", textContent: node.name }), make("span", { className: "note", textContent: note }));
      row.dataset["index"] = String(index);
      row.style.setProperty("--depth", String(depth));
      row.style.transform = `translateY(${index * this.rowHeight}px)`;
      return row;
    }
    nodeAt(event) {
      const row = event.target.closest(".row");
      return row ? this.rows[Number(row.dataset["index"])]?.node ?? null : null;
    }
    onClick(event) {
      const node = this.nodeAt(event);
      if (!node) return;
      if (event.target.classList.contains("twist") && node.kind === "folder") this.toggle(node);
      else this.events.choose(node);
    }
    toggle(node) {
      if (!this.closed.delete(node)) this.closed.add(node);
      this.layOut();
    }
    onKey(event) {
      const at = this.chosen ? this.place.get(this.chosen) ?? -1 : -1;
      const node = this.rows[at]?.node;
      const page = Math.floor(this.list.clientHeight / this.rowHeight) - 1;
      const go = (index) => {
        const next = this.rows[Math.max(0, Math.min(this.rows.length - 1, index))];
        if (next) this.events.choose(next.node);
      };
      const keys = {
        ArrowDown: () => go(at + 1),
        ArrowUp: () => go(at - 1),
        PageDown: () => go(at + page),
        PageUp: () => go(at - page),
        Home: () => go(0),
        End: () => go(this.rows.length - 1),
        ArrowRight: () => {
          if (node?.kind === "folder" && this.closed.has(node)) this.toggle(node);
          else go(at + 1);
        },
        ArrowLeft: () => {
          if (node?.kind === "folder" && node.children.length && !this.closed.has(node)) this.toggle(node);
          else if (node?.parent && this.place.has(node.parent)) this.events.choose(node.parent);
        },
        Enter: () => {
          if (node?.kind === "folder") this.events.open(node);
        }
      };
      const action = keys[event.key];
      if (!action || event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      event.stopPropagation();
      action();
    }
  };

  // src/sources.ts
  var Engine = class {
    constructor(token2) {
      this.token = token2;
    }
    token;
    id = "engine";
    async post(route, body, signal) {
      const response = await fetch(`/api/${route}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-TreeViewer-Token": this.token },
        body: JSON.stringify(body),
        ...signal ? { signal } : {}
      }).catch((error) => {
        if (signal?.aborted) throw error;
        throw new Error("TreeViewer has been closed. Run start.py again.");
      });
      if (!response.ok) {
        const { error } = await response.json();
        throw new Error(error);
      }
      return response;
    }
    async start() {
      return (await this.post("start", {})).json();
    }
    async folders(path) {
      return (await this.post("folders", { path })).json();
    }
    async *scan(options, signal) {
      const response = await this.post("scan", options, signal);
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let rest = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) return;
        const lines = (rest + value).split("\n");
        rest = lines.pop();
        for (const line of lines) if (line) yield JSON.parse(line);
      }
    }
  };
  var memoryFolder = () => ({ folders: /* @__PURE__ */ new Map(), files: /* @__PURE__ */ new Map(), links: /* @__PURE__ */ new Map() });
  var MemorySource = class _MemorySource {
    constructor(id, root) {
      this.id = id;
      this.root = root;
    }
    id;
    root;
    /** Group the browser's flat file list back into folders. */
    static fromFiles(files) {
      const top = memoryFolder();
      for (const [path, file] of files) {
        const parts = path.split("/").filter(Boolean);
        const name = parts.pop();
        if (name === void 0) continue;
        let folder = top;
        for (const part of parts) {
          let next = folder.folders.get(part);
          if (!next) folder.folders.set(part, next = memoryFolder());
          folder = next;
        }
        folder.files.set(name, { size: file.size, modified: Math.round(file.lastModified / 1e3) });
      }
      const [only] = top.folders;
      return only && top.folders.size === 1 && !top.files.size ? { name: only[0], source: new _MemorySource("browser", only[1]) } : { name: "Dropped files", source: new _MemorySource("browser", top) };
    }
    async *scan(options, signal) {
      const now2 = /* @__PURE__ */ new Date();
      const local = new Date(now2.getTime() - now2.getTimezoneOffset() * 6e4).toISOString().replace("Z", "");
      yield { root: options.root, sep: "/", time: local };
      const summary = emptySummary();
      const names = new Set(options.exclusions.filter((path) => !/[\\/]/.test(path)));
      const paths = new Set(options.exclusions.filter((path) => /[\\/]/.test(path)).map((path) => path.replaceAll("\\", "/").replace(/^\.?\/+|\/+$/g, "")));
      let batch = [];
      let patches = [];
      let nextId = 1;
      const wanted = (name) => !options.extensions.length || options.extensions.some((ext) => name.toLowerCase().endsWith(ext.toLowerCase()));
      function* walk(folder, id, prefix, depth) {
        const entries = [...folder.folders.keys(), ...folder.files.keys(), ...folder.links?.keys() ?? []].sort();
        for (const name of entries) {
          if (options.files && summary.total_files >= options.files) {
            summary.limit_reached = true;
            return;
          }
          if (!options.hidden && name.startsWith(".")) continue;
          const target = folder.links?.get(name);
          const child = folder.folders.get(name);
          if (target !== void 0) {
            summary.symlinks_found++;
            summary.total_folders++;
            batch.push([id, 0, name, null, null, Flag.Link | Flag.NotFollowed, target]);
            nextId++;
          } else if (child) {
            const path = prefix + name;
            if (names.has(name) || paths.has(path) || paths.has(`${options.root}/${path}`.replace(/^\/+/, ""))) {
              summary.excluded_items++;
              batch.push([id, 3, name, null, null, 0, null]);
              nextId++;
              continue;
            }
            summary.total_folders++;
            const childId = nextId++;
            const limited = depth >= options.depth;
            batch.push([id, 0, name, null, null, limited ? Flag.DepthLimited : 0, null]);
            if (limited) summary.depth_limited_folders++;
            else if (child.locked) {
              patches.push([childId, Flag.Unreadable, "Permission denied"]);
              summary.unreadable_items++;
            } else yield* walk(child, childId, `${path}/`, depth + 1);
          } else if (wanted(name)) {
            const file = folder.files.get(name);
            summary.total_files++;
            if (options.sizes) summary.total_size += file.size;
            batch.push([id, 1, name, options.sizes ? file.size : null, file.modified, 0, null]);
            nextId++;
            if (batch.length >= 2e3) yield;
          }
        }
      }
      for (const _pause of walk(this.root, 0, "", 1)) {
        yield { nodes: batch, patches, summary: { ...summary } };
        batch = [];
        patches = [];
        await new Promise((resolve) => setTimeout(resolve));
        if (signal.aborted) return;
      }
      yield { nodes: batch, patches, summary: { ...summary } };
      yield { done: true };
    }
  };
  async function collect(source2, options, signal, progress) {
    let forest2 = null;
    let finished = false;
    try {
      for await (const message of source2.scan(options, signal)) {
        if ("root" in message) forest2 = new Forest(message.root, message.sep, message.time, options);
        else if ("error" in message) throw new Error(message.error);
        else if ("done" in message) finished = true;
        else if (forest2) {
          for (const node of message.nodes) forest2.add(node);
          for (const [id, , error] of message.patches) forest2.markUnreadable(id, error);
          forest2.summary = message.summary;
          progress(forest2.summary);
        }
      }
    } catch (error) {
      if (!signal.aborted) throw error;
    }
    if (!forest2) throw new Error(signal.aborted ? "The scan was stopped before it found anything." : "The scan sent nothing back.");
    if (!finished) {
      if (!signal.aborted) throw new Error("The scan ended early. Run start.py again, then rescan.");
      forest2.summary = { ...forest2.summary, stopped: true };
    }
    forest2.tally();
    return forest2;
  }

  // src/sample.ts
  var SAMPLE_NAME = "harbor-museum";
  var numbered = (from, to, name) => Array.from({ length: to - from + 1 }, (_, i) => name(String(from + i).padStart(3, "0"))).join(" ");
  var ROWS = [
    ["", "README.md LICENSE package.json tsconfig.json Makefile", 2400, 120],
    [".git", "HEAD config index", 900, 2],
    ["archive", "catalog.csv accession-rules.pdf index.json", 42e4, 2990],
    ["archive/photographs/1890s", numbered(1, 22, (n) => `plate-${n}.tif`), 24e6, 4830],
    ["archive/photographs/1920s", numbered(23, 52, (n) => `plate-${n}.tif`), 21e6, 3910],
    ["archive/photographs/1950s", numbered(53, 72, (n) => `negative-${n}.jpg`), 52e5, 3450],
    ["archive/letters", numbered(1, 18, (n) => `letter-${n}.pdf`), 64e4, 2530],
    ["archive/letters/transcripts", numbered(1, 14, (n) => `letter-${n}.txt`), 5200, 2070],
    ["archive/maps", "harbor-1874.tif harbor-1901.tif soundings-1922.tif dry-dock.svg light-stations.svg pilot-chart.pdf", 38e6, 4370],
    ["archive/oral-histories", "keeper-alvarez.wav keeper-brandt.wav cannery-shift.wav ferry-crew.mp3 net-mender.mp3 notes.md", 61e6, 1840],
    ["exhibits", "schedule.xlsx floor-plan.svg", 88e3, 40],
    ["exhibits/lamplighters", "brief.md wall-text.docx budget.xlsx loans.csv panel-01.ai panel-02.ai panel-03.ai", 94e4, 14],
    ["exhibits/lamplighters/renders", numbered(1, 9, (n) => `view-${n}.png`), 31e5, 6],
    ["exhibits/shipwrights", "brief.md wall-text.docx tools.csv model-list.csv poster.psd", 14e5, 874],
    ["exhibits/shipwrights/photos", numbered(1, 16, (n) => `bench-${n}.jpg`), 44e5, 966],
    ["exhibits/storm-of-1911", "brief.md timeline.json barometer.csv soundscape.wav", 22e5, 1403],
    ["exhibits/storm-of-1911/panels", numbered(1, 8, (n) => `panel-${n}.ai`), 78e5, 1472],
    ["website", "index.html vite.config.ts package.json robots.txt sitemap.xml", 3100, 25],
    ["website/node_modules", "installed.json", 18e4, 60],
    ["website/public/images", numbered(1, 13, (n) => `hero-${n}.webp`), 31e4, 90],
    ["website/public/fonts", "text.woff2 text-bold.woff2 display.woff2", 42e3, 1610],
    ["website/src", "main.ts app.ts router.ts styles.css", 5200, 9],
    ["website/src/pages", "home.ts visit.ts exhibits.ts archive.ts tickets.ts about.ts not-found.ts", 6100, 12],
    ["website/src/components", "header.ts footer.ts card.ts gallery.ts map.ts audio-player.ts opening-hours.ts search-box.ts ticket-form.ts banner.ts", 3700, 30],
    ["website/src/lib", "dates.ts prices.ts fetcher.ts cache.ts", 2100, 200],
    ["website/tests", "home.test.ts tickets.test.ts dates.test.ts prices.test.ts", 2600, 45],
    ["tools", "rename-scans.py make-thumbnails.py check-links.py backup.ps1", 4800, 598],
    ["tools/importers", "catalog.py photographs.py letters.py audio.py __init__.py", 6900, 759],
    ["operations", "opening-checklist.md volunteers.xlsx insurance.pdf", 71e3, 150],
    ["operations/minutes/2023", numbered(1, 11, (n) => `board-${n}.docx`), 38e3, 2070],
    ["operations/minutes/2024", numbered(1, 12, (n) => `board-${n}.docx`), 39e3, 1380],
    ["operations/minutes/2025", numbered(1, 12, (n) => `board-${n}.docx`), 41e3, 552],
    ["operations/payroll", "", 0, 0],
    ["operations/signage", "entrance.svg stairs.svg cafe.svg lift.svg toilets.svg", 15e3, 1150],
    ["newsletter", "template.html subscribers.csv", 52e3, 20],
    ["newsletter/issues", numbered(31, 58, (n) => `issue-${n}.html`), 26e3, 966]
  ];
  function sampleSource() {
    const random = randomFrom(SAMPLE_NAME);
    const root = memoryFolder();
    const now2 = Date.now() / 1e3;
    const open2 = (path) => {
      let folder = root;
      for (const part of path.split("/").filter(Boolean)) {
        let next = folder.folders.get(part);
        if (!next) folder.folders.set(part, next = part === "payroll" ? { ...memoryFolder(), locked: true } : memoryFolder());
        folder = next;
      }
      return folder;
    };
    for (const [path, names, size, age] of ROWS) {
      const folder = open2(path);
      for (const name of names.split(" ").filter(Boolean)) {
        folder.files.set(name, {
          size: Math.round(size * (0.35 + 1.5 * random() ** 1.6)),
          modified: Math.round(now2 - age * 86400 * (0.45 + 1.1 * random()))
        });
      }
    }
    open2("exhibits").links.set("current", "lamplighters");
    return new MemorySource("sample", root);
  }

  // src/gl.ts
  var sizeOf = (layout) => Object.values(layout).reduce((sum, size) => sum + size, 0);
  var Program = class {
    constructor(gl, uniforms, attributes, vertex, fragment) {
      this.gl = gl;
      const head = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
${uniforms}
`;
      const program = gl.createProgram();
      for (const [type, source2] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, head + source2);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
          throw new Error(`Shader: ${gl.getShaderInfoLog(shader)}`);
        }
        gl.attachShader(program, shader);
      }
      attributes.forEach((name, i) => gl.bindAttribLocation(program, i, name));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
        throw new Error(`Shader link: ${gl.getProgramInfoLog(program)}`);
      }
      this.program = program;
      const total = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) ?? 0;
      for (let i = 0; i < total; i++) {
        const { name, type } = gl.getActiveUniform(program, i);
        this.setters.set(name, this.setterFor(gl.getUniformLocation(program, name), type));
      }
    }
    gl;
    program;
    setters = /* @__PURE__ */ new Map();
    setterFor(at, type) {
      const { gl } = this;
      switch (type) {
        case gl.FLOAT:
          return (value) => gl.uniform1f(at, value);
        case gl.FLOAT_VEC2:
          return (value) => gl.uniform2f(at, ...value);
        case gl.FLOAT_VEC3:
          return (value) => gl.uniform3f(at, ...value);
        case gl.FLOAT_MAT4:
          return (value) => gl.uniformMatrix4fv(at, false, value);
        case gl.SAMPLER_2D_SHADOW:
          return (value) => {
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, value);
            gl.uniform1i(at, 0);
          };
        default:
          throw new Error(`No setter for uniform type ${type}`);
      }
    }
    use(values) {
      this.gl.useProgram(this.program);
      for (const [name, value] of Object.entries(values)) this.setters.get(name)?.(value);
    }
  };
  var Mesh = class {
    gl;
    array;
    buffers = [];
    liveBuffer = null;
    indexCount;
    copies;
    constructor(gl, source2) {
      this.gl = gl;
      this.array = gl.createVertexArray();
      gl.bindVertexArray(this.array);
      let slot = this.attach(source2.layout, source2.vertices, 0, 0);
      this.copies = 1;
      if (source2.instances) {
        slot = this.attach(source2.instances.layout, source2.instances.data, slot, 1);
        this.copies = source2.instances.data.length / sizeOf(source2.instances.layout);
      }
      if (source2.live) {
        this.liveBuffer = this.buffer(gl.ARRAY_BUFFER, source2.live, gl.DYNAMIC_DRAW);
        gl.enableVertexAttribArray(slot);
        gl.vertexAttribPointer(slot, 4, gl.UNSIGNED_BYTE, true, 0, 0);
        gl.vertexAttribDivisor(slot, source2.instances ? 1 : 0);
      }
      this.buffer(gl.ELEMENT_ARRAY_BUFFER, source2.indices, gl.STATIC_DRAW);
      this.indexCount = source2.indices.length;
      gl.bindVertexArray(null);
    }
    buffer(target, data, usage) {
      const buffer = this.gl.createBuffer();
      this.gl.bindBuffer(target, buffer);
      this.gl.bufferData(target, data, usage);
      this.buffers.push(buffer);
      return buffer;
    }
    attach(layout, data, slot, divisor) {
      const { gl } = this;
      this.buffer(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      const stride = sizeOf(layout) * 4;
      let offset = 0;
      for (const size of Object.values(layout)) {
        gl.enableVertexAttribArray(slot);
        gl.vertexAttribPointer(slot, size, gl.FLOAT, false, stride, offset);
        gl.vertexAttribDivisor(slot, divisor);
        offset += size * 4;
        slot++;
      }
      return slot;
    }
    updateLive(data) {
      if (!this.liveBuffer) return;
      this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.liveBuffer);
      this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, data);
    }
    draw() {
      if (!this.copies || !this.indexCount) return;
      this.gl.bindVertexArray(this.array);
      this.gl.drawElementsInstanced(this.gl.TRIANGLES, this.indexCount, this.gl.UNSIGNED_INT, 0, this.copies);
    }
    free() {
      for (const buffer of this.buffers) this.gl.deleteBuffer(buffer);
      this.gl.deleteVertexArray(this.array);
    }
  };
  var ShadowMap = class {
    constructor(gl, size) {
      this.gl = gl;
      this.size = size;
      this.texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, size, size);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
      this.target = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.target);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.texture, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    gl;
    size;
    texture;
    target;
    capture(draw) {
      const { gl } = this;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.target);
      gl.viewport(0, 0, this.size, this.size);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(2, 4);
      draw();
      gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
  };

  // src/shaders.ts
  var WORLD = `
uniform mat4 uCamera; uniform mat4 uSunView; uniform vec3 uEye; uniform vec3 uSun; uniform float uNight;
uniform float uTime; uniform float uGrow; uniform float uShed; uniform float uWind; uniform float uFocus;
uniform vec3 uCenter; uniform float uRadius; uniform float uAge; uniform float uTall; uniform float uDepthOnly; uniform sampler2DShadow uShadows;
`;
  var SKY = `${WORLD} uniform mat4 uUnproject; uniform float uPixels;`;
  var LEAF = `${WORLD} uniform float uMode;`;
  var NOISE = `
float hash(vec2 p){ p=fract(p*vec2(.1031,.1030)); p+=dot(p,p.yx+33.33); return fract((p.x+p.y)*p.x); }
float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ float s=0.,a=.5; for(int i=0;i<4;i++){ s+=a*noise(p); p=p*2.03+17.; a*=.5; } return s; }
`;
  var AIR = `
const float LOW=.30; // the disc sits lower than its light, so it can share the picture
const vec3 DAY_LOW=vec3(.60,.475,.40), DAY_MID=vec3(.405,.365,.42), DAY_HIGH=vec3(.205,.195,.265);
const vec3 NIGHT_LOW=vec3(.075,.062,.105), NIGHT_MID=vec3(.032,.029,.056), NIGHT_HIGH=vec3(.010,.010,.022);
vec3 air(vec3 d){
  float h=clamp(d.y,0.,1.);
  vec3 day=mix(mix(DAY_LOW,DAY_MID,smoothstep(0.,.26,h)),DAY_HIGH,smoothstep(.16,.85,h));
  vec3 night=mix(mix(NIGHT_LOW,NIGHT_MID,smoothstep(0.,.3,h)),NIGHT_HIGH,smoothstep(.2,.9,h));
  float s=max(dot(d,normalize(uSun*vec3(1.,LOW,1.))),0.);
  day+=vec3(.55,.33,.12)*pow(s,6.)*.55+vec3(.9,.7,.4)*pow(s,60.)*.35;
  night+=vec3(.10,.11,.17)*pow(s,8.)*.5+vec3(.3,.32,.4)*pow(s,90.)*.25;
  return mix(day,night,uNight);
}
vec3 finish(vec3 c){ c=max(c,0.); c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14); return pow(clamp(c,0.,1.),vec3(1./2.2)); }
vec3 haze(vec3 c,vec3 p,float amount){
  // the air is clear as far as the tree, then thickens
  vec3 d=p-uEye; float far=length(d); vec3 to=d/far; far=max(0.,far-length(uEye-uCenter)*.92);
  return mix(c,air(normalize(vec3(to.x,.02,to.z)))*mix(.80,1.,uNight),1.-exp(-pow(far*amount,1.35)));
}
float lit(vec3 p){
  vec4 q=uSunView*vec4(p,1.); vec3 s=q.xyz/q.w*.5+.5;
  if(s.x<.01||s.x>.99||s.y<.01||s.y>.99||s.z>1.) return 1.;
  float sum=0.; float o=.0009;
  sum+=texture(uShadows,vec3(s.xy+vec2(-o,-o*.4),s.z-.0012)); sum+=texture(uShadows,vec3(s.xy+vec2(o*.4,-o),s.z-.0012));
  sum+=texture(uShadows,vec3(s.xy+vec2(o,o*.4),s.z-.0012)); sum+=texture(uShadows,vec3(s.xy+vec2(-o*.4,o),s.z-.0012));
  return sum*.25;
}
vec3 sunlight(){ return mix(vec3(2.6,2.0,1.36),vec3(.62,.68,.92),uNight); }
vec3 skylight(vec3 n){
  float up=n.y*.5+.5;
  return mix(mix(vec3(.30,.235,.20),vec3(.52,.50,.60),up),mix(vec3(.050,.043,.060),vec3(.115,.117,.185),up),uNight);
}
`;
  var WIND = `
vec3 wind(vec3 p){
  // tall trees sway slowly, saplings quickly
  float high=smoothstep(.08,1.,p.y/uTall), quick=mix(1.7,1.,uAge);
  float gust=sin(uTime*.62*quick+p.x*.22+p.z*.17)*.62+sin(uTime*1.27*quick+p.z*.45-p.x*.1)*.38;
  return p+vec3(.17,-.03,.11)*high*gust*uWind*mix(.45,1.1,uAge);
}
float grown(float birth,float span){ return smoothstep(birth,birth+span,uGrow); }
`;
  var mound = (radius) => 0.42 * Math.exp(-radius * radius / 14);
  var SKY_VERTEX = `
in vec2 aCorner; out vec3 vRay;
void main(){ gl_Position=vec4(aCorner,.99999,1.); vec4 p=uUnproject*vec4(aCorner,1.,1.); vRay=p.xyz/p.w-uEye; }
`;
  var SKY_FRAGMENT = `${NOISE}${AIR}
in vec3 vRay; out vec4 color;
void main(){
  vec3 d=normalize(vRay); vec3 c=air(d);
  float around=atan(d.x,d.z), h=d.y/length(d.xz);
  // stars and moon
  if(uNight>.01&&d.y>0.){
    vec2 cell=vec2(around*42.,asin(d.y)*46.); vec2 id=floor(cell); float r=hash(id);
    vec2 off=fract(cell)-.5-(vec2(hash(id+7.),hash(id+13.))-.5)*.7;
    float star=step(.80,r)*smoothstep(.055*r,0.,length(off))*smoothstep(.05,.4,d.y);
    c+=star*vec3(.75,.78,.95)*uNight*(.35+.65*hash(id+3.));
    float moon=dot(d,normalize(uSun*vec3(1.,LOW,1.))); float disc=smoothstep(.99930,.99942,moon);
    c=mix(c,vec3(.82,.80,.74)*(.72+.28*noise(d.xy*70.)),disc*uNight);
  } else if(uNight<.99){
    float sun=smoothstep(.9988,.9993,dot(d,normalize(uSun*vec3(1.,LOW,1.)))); c+=sun*vec3(1.2,1.,.7)*(1.-uNight);
  }
  // thin high cloud
  float veil=fbm(normalize(d.xz)*2.1+vec2(uTime*.004,h*9.)); c=mix(c,c*1.13+mix(.035,.003,uNight),smoothstep(.5,.85,veil)*smoothstep(.04,.3,h));
  // four ridges of heather, each nearer one darker and less hazy
  for(int i=0;i<4;i++){
    float k=float(i);
    // sampled around a circle, so the hills join up behind you
    vec2 ring=normalize(d.xz)*(1.5+k*.9)+k*9.3;
    float base=.098-k*.025+(fbm(ring)-.5)*(.13-k*.014);
    float woods=smoothstep(.42,.6,noise(ring*4.3+2.));
    float ridge=base+woods*(.0022+k*.0016)*(.5+fbm(ring*62.));
    float edge=smoothstep(-uPixels,uPixels,ridge-h);
    vec3 day=mix(vec3(.345,.300,.365),vec3(.118,.088,.112),k/3.);
    vec3 night=mix(vec3(.046,.040,.070),vec3(.016,.014,.024),k/3.);
    vec3 body=mix(day,night,uNight);
    float mist=smoothstep(-.01,.085,base-h); body=mix(body,air(normalize(vec3(d.x,.02,d.z)))*mix(.8,1.,uNight),mist*(.66-k*.06));
    c=mix(c,body,edge);
  }
  color=vec4(finish(c),1.);
}
`;
  var GROUND_VERTEX = `
in vec3 aPosition; out vec3 vWorld;
void main(){ vWorld=aPosition; gl_Position=uCamera*vec4(aPosition,1.); }
`;
  var GROUND_FRAGMENT = `${NOISE}${AIR}
in vec3 vWorld; out vec4 color;
void main(){
  float r=length(vWorld.xz);
  float away=length(uEye-vWorld); float clear=smoothstep(95.,18.,away);
  float rough=fbm(vWorld.xz*1.3), fine=mix(.47,fbm(vWorld.xz*7.),clear);
  vec3 soil=mix(vec3(.105,.080,.066),vec3(.165,.135,.085),rough);
  vec3 grass=mix(vec3(.085,.098,.042),vec3(.175,.158,.068),fine);
  vec3 c=mix(soil,grass,smoothstep(.36,.62,rough+.22*smoothstep(2.,11.,r)));
  // heather in drifts further out
  float drift=smoothstep(.46,.74,fbm(vWorld.xz*.19+40.)+(fine-.5)*.35)*smoothstep(6.,20.,r);
  c=mix(c,mix(vec3(.135,.085,.115),vec3(.235,.165,.205),fine),drift*.7);
  // gold litter under the crown
  float litter=smoothstep(.34,.62,fine*.62+noise(vWorld.xz*19.)*.4)*smoothstep(uRadius*1.05,uRadius*.25,r);
  c=mix(c,mix(vec3(.50,.31,.045),vec3(.66,.44,.07),noise(vWorld.xz*31.)),litter*.72*mix(.25,1.,uGrow)*smoothstep(.1,.7,uAge));
  vec3 n=normalize(vec3(-dFdx(fine)*.0,1.,0.)+vec3((noise(vWorld.xz*9.)-.5)*.5,0.,(noise(vWorld.xz*9.+50.)-.5)*.5));
  float shade=lit(vWorld);
  float under=mix(1.,smoothstep(0.,uRadius*1.1,r)*.6+.4,uGrow);
  c*=sunlight()*max(dot(n,uSun),0.)*shade+skylight(n)*under;
  color=vec4(finish(haze(c,vWorld,.020)),1.);
}
`;
  var WOOD_VERTEX = `${WIND}
in vec3 aPosition; in vec3 aNormal; in vec2 aBark; in vec4 aLife; in vec4 aState;
out vec3 vWorld; out vec3 vNormal; out vec2 vBark; out vec4 vLife; out float vState;
void main(){
  // aLife: birth, radius here, bark ridges around, kind of wood
  // wood appears from the ground up, then goes on thickening until the end
  float g=grown(aLife.x,.07)*mix(.34,1.,smoothstep(aLife.x,min(1.,aLife.x+.62),uGrow));
  vec3 p=aPosition-aNormal*aLife.y*(1.-g);
  p=wind(p);
  vWorld=p; vNormal=aNormal; vBark=aBark; vLife=aLife; vState=aState.x*255.;
  gl_Position=(uDepthOnly>.5?uSunView:uCamera)*vec4(p,1.);
}
`;
  var WOOD_FRAGMENT = `${NOISE}${AIR}
in vec3 vWorld; in vec3 vNormal; in vec2 vBark; in vec4 vLife; in float vState; out vec4 color;
float around(vec2 p,float n){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); float a=mod(i.x,n),b=mod(i.x+1.,n);
  return mix(mix(hash(vec2(a,i.y)),hash(vec2(b,i.y)),f.x),mix(hash(vec2(a,i.y+1.)),hash(vec2(b,i.y+1.)),f.x),f.y); }
float bark(vec2 b,float n){
  float bend=(around(vec2(b.x*3.,b.y*.9),3.)-.5)*1.7+(around(vec2(b.x*n,b.y*2.6),n)-.5)*.8;
  float x=b.x*n+bend; float y=b.y*1.5;
  float plate=around(vec2(x,y),n)*.62+around(vec2(x*2.+3.,y*2.6),n*2.)*.38;
  float crack=1.-abs(around(vec2(x+5.,y*.75),n)*2.-1.);
  return smoothstep(.2,.92,plate*.75+(1.-crack*crack)*.45);
}
void main(){
  if(uDepthOnly>.5){ color=vec4(1.); return; }
  vec3 n=normalize(vNormal); vec3 view=normalize(uEye-vWorld);
  float ridges=vLife.z, thick=vLife.y, kind=vLife.w;
  float h=bark(vBark,ridges);
  float strength=smoothstep(.02,.22,thick);
  // slope of the bark, measured across it and along it
  vec3 px=dFdx(vWorld),py=dFdy(vWorld); vec2 bx=dFdx(vBark),by=dFdy(vBark);
  vec3 along=normalize((px*by.x-py*bx.x)*(bx.y*by.x-by.y*bx.x)+vec3(1e-6)); vec3 across=normalize(cross(along,n));
  if(dot(across,(px*by.y-py*bx.y)*(bx.x*by.y-by.x*bx.y))<0.) across=-across;
  float step1=.11/ridges,step2=.05;
  float hx=bark(vBark+vec2(step1,0.),ridges)-h, hy=bark(vBark+vec2(0.,step2),ridges)-h;
  n=normalize(n-(across*hx*2.1+along*hy*.8)*strength);
  vec3 deep=mix(vec3(.12,.092,.074),vec3(.052,.038,.033),uAge), ridge=mix(vec3(.27,.215,.175),vec3(.215,.170,.150),uAge);
  vec3 c=mix(deep,ridge,mix(.55,h,strength));
  c*=mix(.82,1.18,around(vec2(vBark.x*ridges*4.,vBark.y*9.),ridges*4.));
  // lichen on the open side, moss near the ground and on top of limbs
  float patchy=fbm(vWorld.xz*1.9+vWorld.y*1.4);
  c=mix(c,vec3(.36,.355,.30)*(.6+.6*h),smoothstep(.60,.74,patchy)*.42*strength*smoothstep(.45,.9,uAge));
  float moss=smoothstep(.35,.95,vNormal.y*.7+patchy*.75)*strength+smoothstep(1.9,.1,vWorld.y)*smoothstep(.36,.62,patchy)*.75;
  c=mix(c,mix(vec3(.060,.075,.022),vec3(.165,.185,.055),h),clamp(moss,0.,.8)*smoothstep(.4,.9,uAge));
  if(kind>.5&&kind<1.5) c=mix(vec3(.46,.43,.40),vec3(.72,.68,.63),h);            // dead: bleached
  if(kind>1.5&&kind<2.5) c=mix(vec3(.45,.30,.17),vec3(.70,.52,.33),.5+.5*sin(vBark.x*0.+thick*180.)); // fresh cut face
  if(kind>3.5) c=mix(vec3(.30,.20,.115),vec3(.46,.33,.20),around(vec2(vBark.x*9.,vBark.y*3.),9.)); // the stake
  float shade=lit(vWorld+vNormal*(.04+thick*.12))*smoothstep(.04,.34,dot(vNormal,uSun));
  float cave=mix(1.,.30+.70*h,strength);
  float inside=kind>.5&&kind<1.5?1.:mix(.45,1.,smoothstep(.1,.95,length((vWorld-uCenter)/uRadius)))*mix(1.,.62,smoothstep(.5,0.,vWorld.y));
  float facing=dot(n,uSun);
  vec3 light=sunlight()*max(facing,0.)*shade+skylight(n)*cave*inside;
  float rim=pow(1.-max(dot(vNormal,view),0.),3.)*max(dot(-view,uSun)*.5+.5,0.);
  light+=sunlight()*rim*.22*shade;
  c*=light;
  float dim=step(.5,vState)*step(vState,1.5)*uFocus, glow=step(1.5,vState)*uFocus;
  c=mix(c,vec3(dot(c,vec3(.33)))*.42,dim*.75);
  c+=glow*(mix(vec3(.25,.148,.022),vec3(.24,.145,.025),uNight)*(.35+.65*h)+vec3(.8,.52,.1)*rim*.6);
  color=vec4(finish(haze(c,vWorld,.0125)),1.);
}
`;
  var LEAF_VERTEX = `${WIND}
in vec3 aPoint; in vec4 aPlace; in vec4 aStem; in vec4 aFace; in vec4 aTint;
out vec3 vWorld; out vec3 vNormal; out vec2 vLeaf; out vec3 vTint; out float vState; out float vSeed;
void main(){
  // aPlace: position, birth. aStem: direction, size. aFace: which way it faces, seed. aTint: color, state
  float seed=aFace.w, state=floor(aTint.w*255.+.5);
  float size=aStem.w; vec3 at=aPlace.xyz; vec3 up=normalize(aStem.xyz), face=normalize(aFace.xyz);
  float open=1.;
  if(uMode<.5){
    open=grown(aPlace.w,.10); open*=1.+.35*sin(open*3.1416);
    at=wind(at);
    if(state>1.5) open*=1.+.26*uFocus;
    else if(state>.5) open*=1.-.18*uFocus;
  } else if(uMode>1.5&&uMode<2.5){
    // a few leaves always on their way down
    float t=fract(uTime*(.028+.02*seed)+seed*7.); at.y=mix(aPlace.y,.1,t);
    at.x+=sin(uTime*.9+seed*40.)*.7+t*2.2; at.z+=cos(uTime*.7+seed*60.)*.6; open=uGrow*smoothstep(0.,.05,t)*smoothstep(1.,.96,t);
  } else open=smoothstep(.55,1.,uGrow);
  if(uMode>2.5) open=1.;
  float loose=uMode<.5?clamp(uShed*1.7-seed*.7,0.,1.):0.;
  if(loose>0.){ at.y=mix(at.y,.05+.1*seed,loose*loose); at.x+=sin(loose*7.+seed*30.)*.9*loose; at.z+=cos(loose*6.+seed*50.)*.9*loose; open*=1.-smoothstep(.8,1.,loose); }
  float flutter=uMode<.5?sin(uTime*(2.+seed*2.)+seed*50.+at.x)*.16*uWind:0.;
  float turn=flutter+loose*9.+(uMode>1.5&&uMode<2.5?uTime*(1.2+seed):0.);
  vec3 side=normalize(cross(up,face)); face=cross(side,up);
  vec3 s2=side*cos(turn)+face*sin(turn), f2=face*cos(turn)-side*sin(turn);
  vec3 p=at+(s2*aPoint.x+up*aPoint.y+f2*aPoint.z)*size*open;
  if(uMode>2.5) p.xz+=vec2(.05,.03)*aPoint.y*aPoint.y*sin(uTime*1.6+at.x*1.3+at.z+seed)*uWind;
  vWorld=p; vLeaf=aPoint.xy; vTint=aTint.rgb*aTint.rgb; vState=state; vSeed=seed;
  vNormal=normalize(f2+up*aPoint.z*.6+s2*aPoint.x*.45);
  gl_Position=(uDepthOnly>.5?uSunView:uCamera)*vec4(p,1.);
}
`;
  var LEAF_FRAGMENT = `${AIR}
in vec3 vWorld; in vec3 vNormal; in vec2 vLeaf; in vec3 vTint; in float vState; in float vSeed; out vec4 color;
void main(){
  if(uDepthOnly>.5){ color=vec4(1.); return; }
  vec3 view=normalize(uEye-vWorld); vec3 n=normalize(vNormal); if(dot(n,view)<0.) n=-n;
  vec3 c=vTint*(.86+.28*vSeed);
  if(uMode>2.5){ // grass takes the ground's light, so it belongs to it
    vec3 g=c*(sunlight()*max(uSun.y,0.)*lit(vWorld)*(.45+.65*vLeaf.y)+skylight(vec3(0.,1.,0.))*(.35+.6*vLeaf.y));
    color=vec4(finish(haze(g,vWorld,.020)),1.); return;
  }
  // veins fan out from the stem, and the rim is paler
  vec2 q=vLeaf-vec2(0.,.42); float angle=atan(q.x,q.y), reach=length(q);
  float vein=.5+.5*sin(angle*58.); float near=1.-smoothstep(9.,26.,length(uEye-vWorld)/1.6);
  c*=1.-.16*vein*near; c=mix(c,c*vec3(1.18,1.12,.9),smoothstep(.45,.75,reach));
  if(reach<.02||q.y<0.) c=mix(vec3(.22,.17,.05),c,.35);
  float facing=dot(n,uSun);
  float shade=lit(vWorld);
  float front=max(facing,0.)*.75+.12, through=max(-facing,0.)*.62+pow(max(dot(-view,uSun),0.),3.)*.55;
  vec3 warm=mix(vec3(1.25,1.02,.45),vec3(1.),uNight);
  float inside=mix(.30,1.06,smoothstep(.15,1.05,length((vWorld-uCenter)/uRadius)));
  if(uMode>.5&&uMode<1.5) inside=.62;
  vec3 result=c*(sunlight()*(front+through*warm)*mix(.13,1.,shade)+skylight(n)*inside*1.05);
  float dim=step(.5,vState)*step(vState,1.5)*uFocus, glow=step(1.5,vState)*uFocus;
  float grey=dot(result,vec3(.3,.5,.2));
  result=mix(result,mix(vec3(grey),air(vec3(0.,.3,1.))*.35,.35)*.62,dim*.86);
  result+=glow*vTint*mix(.55,.95,uNight);
  color=vec4(finish(haze(result,vWorld,.0125)),1.);
}
`;

  // src/grow.ts
  var GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
  var SPURS_PER_TWIG = 7;
  var BUNDLE = 24;
  var LEONARDO = 1 / 2.3;
  var LEAD = 0.64;
  function habitOf(maturity, mass) {
    const fed = clamp(0.5 + 0.25 * Math.log10(1 + mass), 0.55, 1);
    const height = (2.7 + 16.3 * maturity ** 1.25) * fed;
    return {
      height,
      trunk: (0.045 + 1.42 * maturity ** 2.4) * fed,
      crown: height * mix(0.28, 0.6, smooth(0.15, 0.95, maturity)),
      bole: mix(0.24, 0.27, maturity),
      gnarl: mix(0.1, 0.27, maturity),
      sag: mix(0, 0.055, maturity),
      lowAngle: mix(0.8, 1.24, maturity),
      highAngle: mix(0.45, 0.62, maturity)
    };
  }
  function outline(up, maturity) {
    const cone = 0.16 + 0.84 * (1 - up) ** 0.85;
    const dome = Math.sqrt(Math.max(0.16, 1 - ((up - 0.34) / 0.8) ** 2));
    return mix(cone, dome, smooth(0.2, 0.9, maturity));
  }
  var split = (list, runs) => Array.from({ length: runs }, (_, i) => list.slice(Math.round(i * list.length / runs), Math.round((i + 1) * list.length / runs)));
  var grow = (folder, age, budget) => new Grower(folder, age, budget).finish();
  var Grower = class _Grower {
    constructor(folder, age, budget) {
      this.folder = folder;
      this.age = age;
      this.budget = budget;
      this.random = randomFrom(folder.name + folder.children.length);
      let room = budget.limbs;
      let wanted = 0;
      for (let level = [folder]; level.length; ) {
        const inside = (next) => next.children.reduce((sum, child) => sum + (child.kind === "file" ? 0 : 1), 0);
        const share = Math.min(1, room / Math.max(1, level.reduce((sum, next) => sum + inside(next), 0)));
        const deeper = [];
        for (const next of level) {
          const limbs = inside(next);
          const tooFew = share < 0.5 && Math.floor(limbs * share) < 2;
          if (limbs && next !== folder && (tooFew || room < 1)) {
            wanted += Math.min(BUNDLE, next.totals.files);
            continue;
          }
          this.opened.add(next);
          this.most.set(next, Math.max(1, Math.floor(limbs * share)));
          wanted += next.children.length - limbs;
          const drawn = this.limbsIn(next);
          room -= drawn.length;
          for (const child of drawn) if (child.kind === "folder") deeper.push(child);
        }
        level = deeper;
      }
      this.share = Math.min(1, budget.spurs / Math.max(1, wanted));
      this.repeat = clamp(Math.round(mix(70, 850, age.maturity) / Math.max(1, wanted)), 1, 18);
      this.weigh(folder);
      this.habit = habitOf(age.maturity, folder.totals.files + folder.totals.folders);
      this.size = this.habit.height / 12;
      this.growStem();
      this.growRoots();
      if (age.stage === "sapling") this.addStake();
    }
    folder;
    age;
    budget;
    limbs = [];
    spurs = [];
    limbOf = /* @__PURE__ */ new Map();
    opened = /* @__PURE__ */ new Set();
    mass = /* @__PURE__ */ new Map();
    parts = /* @__PURE__ */ new Map();
    /** The most limbs each opened folder may show. */
    most = /* @__PURE__ */ new Map();
    /** The share of files that can be drawn, and how many spurs each one gets. */
    share;
    repeat;
    random;
    habit;
    size;
    filesDrawn = 0;
    finish() {
      const end = Math.max(0.01, this.limbs.reduce((most, limb) => Math.max(most, limb.birth + limb.span), 0));
      for (const limb of this.limbs) {
        limb.birth *= 0.86 / end;
        limb.span *= 0.86 / end;
      }
      for (const spur of this.spurs) spur.birth *= 0.86 / end;
      let low = [Infinity, Infinity, Infinity];
      let high = [-Infinity, -Infinity, -Infinity];
      const points = [...this.spurs.map((spur) => spur.at), ...this.limbs.filter((limb) => limb.wood !== "root").map((limb) => limb.points.at(-1))];
      for (const p of points) {
        low = [Math.min(low[0], p[0]), Math.min(low[1], p[1]), Math.min(low[2], p[2])];
        high = [Math.max(high[0], p[0]), Math.max(high[1], p[1]), Math.max(high[2], p[2])];
      }
      const center = mix3(low, high, 0.5);
      const reaches = points.map((p) => Math.hypot(p[0] - center[0], p[2] - center[2])).sort((a, b) => b - a);
      const spread = Math.max(0.4 * this.size, reaches[Math.floor(reaches.length * 0.01)] ?? 0) + 0.3 * this.size;
      const crown = 12 * spread * Math.max(spread, (high[1] - low[1]) / 2);
      const spurs = Math.max(1, this.spurs.length);
      const leavesPerSpur = clamp(Math.round(Math.min(this.budget.leaves, crown / 0.165 ** 2) / spurs), 1, 26);
      return {
        folder: this.folder,
        age: this.age,
        limbs: this.limbs,
        spurs: this.spurs,
        leavesPerSpur,
        leafSize: clamp(Math.sqrt(crown / (spurs * leavesPerSpur)), 0.075, 0.27),
        cloud: clamp(0.05 * spread + 0.05, 0.07, 0.46) * Math.min(1, 0.35 + leavesPerSpur / 9),
        center,
        radius: Math.max(0.6, length(sub(high, low)) / 2),
        spread,
        height: high[1] + 0.25 * this.size,
        scale: this.size,
        trunkRadius: this.habit.trunk,
        filesDrawn: this.filesDrawn,
        limbOf: this.limbOf
      };
    }
    // ---- how heavy each folder is
    filesOf(folder) {
      const files = folder.children.filter((child) => child.kind === "file");
      if (this.share === 1 || !files.length) return files;
      const keep = Math.max(1, Math.round(files.length * this.share));
      return Array.from({ length: keep }, (_, i) => files[Math.floor(i * files.length / keep)]);
    }
    /** Subfolders to draw. If a folder has more than it has room for, the biggest win. */
    limbsIn(folder) {
      const inside = folder.children.filter((child) => child.kind !== "file");
      const most = this.most.get(folder) ?? 0;
      if (inside.length <= most) return inside;
      const files = (node) => node.kind === "folder" ? node.totals.files : 0;
      return inside.sort((a, b) => files(b) - files(a)).slice(0, most);
    }
    bundleSize(folder) {
      return Math.max(1, Math.ceil(Math.min(BUNDLE, folder.totals.files) * this.share));
    }
    weigh(folder) {
      let mass = 1.5;
      if (!this.opened.has(folder)) mass += this.bundleSize(folder) * this.repeat;
      else {
        mass += this.filesOf(folder).length * this.repeat;
        for (const child of this.limbsIn(folder)) mass += child.kind === "folder" ? this.weigh(child) : 1;
      }
      this.mass.set(folder, mass);
      return mass;
    }
    /** What grows from a folder: its subfolders, and its own files in groups. Heaviest first. */
    partsOf(folder, onStem = false) {
      const known = this.parts.get(folder);
      if (known) return known;
      const found = [];
      let spurs;
      if (this.opened.has(folder)) {
        for (const node of this.limbsIn(folder)) {
          found.push({ kind: "folder", node, mass: node.kind === "folder" ? this.mass.get(node) : 1.6 });
        }
        const files = this.filesOf(folder);
        this.filesDrawn += files.length;
        spurs = files.flatMap((file) => Array.from({ length: this.repeat }, () => file));
      } else {
        const small = folder.link || folder.depthLimited;
        spurs = Array.from({ length: (small ? 2 : this.bundleSize(folder)) * this.repeat }, () => folder);
      }
      if (spurs.length) {
        const most = onStem ? found.length ? 10 : 18 : found.length ? clamp(Math.ceil(found.length * 0.6), 2, 9) : 5;
        const each = clamp(spurs.length / (onStem ? 9 : 4), 2, SPURS_PER_TWIG);
        const groups = clamp(Math.ceil(spurs.length / each), 1, most);
        for (const nodes of split(spurs, groups)) {
          found.push({ kind: "spurs", folder, nodes, mass: nodes.length + 0.5 });
        }
      }
      found.sort((a, b) => b.mass - a.mass);
      this.parts.set(folder, found);
      return found;
    }
    static canLead = (part) => part.kind === "spurs" || part.node.kind === "folder" && !part.node.error;
    /** The part that carries a limb on from its tip: the heaviest living one. */
    leaderOf(parts) {
      return parts.find(_Grower.canLead) ?? null;
    }
    /** How many times its own first length a part will reach, with all that leads on from it. */
    reachOf(part) {
      if (part.kind === "folder") {
        if (part.node.kind !== "folder") return 1;
        const leader = this.leaderOf(this.partsOf(part.node));
        return leader ? 1 + LEAD * this.reachOf(leader) : 1;
      }
      let reach = 1;
      for (let n = part.nodes.length; n > SPURS_PER_TWIG; n /= clamp(Math.ceil(n / SPURS_PER_TWIG), 2, 5)) reach = 1 + LEAD * reach;
      return reach;
    }
    // ---- wood
    addLimb(limb) {
      const whole = { ...limb, continues: limb.continues ?? null, inside: limb.inside ?? 0, seed: this.random() };
      this.limbs.push(whole);
      return whole;
    }
    /** A place part of the way along a line of points. */
    static along(points, radii, t) {
      const last = points.length - 1;
      const place = clamp(t, 0, 1) * last;
      const i = Math.min(last - 1, Math.floor(place));
      return {
        point: mix3(points[i], points[i + 1], place - i),
        toward: unit(sub(points[Math.min(last, i + 2)], points[Math.max(0, i - 1)])),
        radius: mix(radii[i], radii[i + 1], place - i)
      };
    }
    /** The one stem, from the ground to the top, and everything that leaves it. */
    growStem() {
      const { habit, random, age } = this;
      const sections = [];
      const sides = [];
      let top = null;
      let node = this.folder;
      let from = 0;
      let low = habit.bole;
      const hang = (parts, start2, end) => {
        parts.forEach((part, i) => sides.push({ part, at: mix(start2, end, (i + 0.25 + random() * 0.5) / parts.length) }));
      };
      while (true) {
        const parts = this.partsOf(node, true);
        const total2 = parts.reduce((sum, part) => sum + part.mass, 0);
        const heir = parts.find((part) => part.kind === "folder" && part.node.kind === "folder" && _Grower.canLead(part));
        const share = heir ? heir.mass / total2 : 0;
        if (heir && low < 0.9 && (share > 0.34 || parts.length < 7 && share > 0.2)) {
          const rest = parts.filter((part) => part !== heir);
          const to = low + (1 - low) * (rest.length ? clamp((1 - share) * 0.85, 0.07, 0.5) : 0.05);
          const reach = rest[0] && rest[0].mass > heir.mass * 0.4 ? mix(to, 1, 0.45) : to;
          hang(rest, low, reach);
          sections.push({ node, from, to });
          node = heir.node;
          from = low = to;
          continue;
        }
        top = parts.find((part) => part.kind === "spurs") ?? [...parts].reverse().find((part) => _Grower.canLead(part) && part.mass > parts[0].mass * 0.25) ?? null;
        hang(parts.filter((part) => part !== top), low, 0.985);
        sections.push({ node, from, to: 1 });
        break;
      }
      const swing = habit.height * mix(0.012, 0.034, age.maturity);
      const [a, b, c, d] = [random() * TAU, random() * TAU, random() * TAU, random() * TAU];
      const long = habit.height * 0.93;
      const ground = mound(0) - 0.3 * habit.trunk - 0.12;
      const center = (t) => {
        const free = smooth(0, 0.35, t);
        return [
          free * swing * (Math.sin(t * 6.2 + a) + 0.4 * Math.sin(t * 13 + b)),
          ground + t * long,
          free * swing * (Math.sin(t * 5.4 + c) + 0.4 * Math.sin(t * 12 + d))
        ];
      };
      const total = sides.reduce((sum, side) => sum + side.part.mass, 0) + (top?.mass ?? 1);
      const fine = 120;
      let load = Array.from({ length: fine + 1 }, (_, i) => sides.reduce((sum, side) => sum + (side.at >= i / fine ? side.part.mass : 0), top?.mass ?? 1) / total);
      for (let pass = 0; pass < 3; pass++) {
        load = load.map((_, i) => {
          const near = load.slice(Math.max(0, i - 6), i + 7);
          return near.reduce((sum, value) => sum + value, 0) / near.length;
        });
      }
      const thickness = (t) => Math.max(0.011 * this.size, habit.trunk * load[Math.round(t * fine)] ** (LEONARDO * 0.8) * mix(1, 0.42, t ** 0.9));
      let below = null;
      sections.forEach(({ node: owner, from: start2, to: end }, depth) => {
        const steps = Math.max(2, Math.round((end - start2) * 26));
        const places = Array.from({ length: steps + 1 }, (_, i) => mix(start2, end, i / steps));
        below = this.addLimb({
          node: owner,
          wood: "live",
          depth,
          continues: below,
          points: places.map(center),
          radii: places.map(thickness),
          birth: start2 * 0.5,
          span: (end - start2) * 0.5
        });
        this.limbOf.set(owner, below);
      });
      const heaviest = sides.reduce((most, { part }) => Math.max(most, part.mass), 1);
      const turn = random() * TAU;
      sides.sort((x, y) => x.at - y.at).forEach(({ part, at }, i) => {
        const up = clamp((at - habit.bole) / (1 - habit.bole), 0, 1);
        const angle = mix(habit.lowAngle, habit.highAngle, up ** 0.8) + (random() - 0.5) * 0.2;
        const { point, toward, radius } = {
          point: center(at),
          toward: unit(sub(center(Math.min(1, at + 0.02)), center(at - 0.02))),
          radius: thickness(at)
        };
        const weight2 = (part.mass / heaviest) ** 0.2;
        const reach = habit.crown * outline(up, age.maturity) * clamp(weight2, 0.5, 1) * mix(1, 1.3, random());
        const thick = radius * clamp((part.mass / (load[Math.round(at * fine)] * total)) ** LEONARDO, 0.16, 0.62);
        this.growPart(part, point, lean(toward, angle, turn + i * GOLDEN_ANGLE), reach, thick, at * 0.5, 1, null, radius);
      });
      if (top) {
        const tip = _Grower.along(below.points, below.radii, 1);
        const reach = Math.max(habit.height * 0.07, habit.crown * outline(1, age.maturity) * 0.8);
        this.growPart(top, tip.point, tip.toward, reach, tip.radius, 0.5, sections.length, below);
      }
    }
    growPart(part, from, toward, reach, thick, birth, depth, continues, inside = 0) {
      const far = Math.max(reach, 0.32 * this.size);
      const girth = Math.max(0.011 * this.size, thick);
      if (part.kind === "spurs") this.bear(part.folder, part.nodes, from, toward, far / this.reachOf(part), girth, birth, depth, continues, inside);
      else if (part.node.kind === "folder" && _Grower.canLead(part)) {
        this.growLimb(part.node, from, toward, far, far / this.reachOf(part), girth, birth, depth, continues, inside);
      } else this.growBare(part.node, from, toward, far, girth, birth, depth, inside);
    }
    /** Lay down a line of wood that wanders, sags and turns up toward the light. */
    layLine(from, toward, long, steps, gnarl, sag, lift) {
      const { random } = this;
      const points = [from];
      let drift = [0, 0, 0];
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const kick = [random() - 0.5, (random() - 0.5) * 0.7, random() - 0.5];
        drift = add(scale(drift, 0.6), scale(kick, gnarl));
        const rise = (t < 0.4 ? -sag : lift * t) * (1.15 - Math.max(0, toward[1]));
        toward = unit(add(add(toward, i > 1 ? drift : [0, 0, 0]), [0, rise, 0]));
        if (toward[1] < -0.1) toward = unit([toward[0], -0.1, toward[2]]);
        points.push(add(points[i - 1], scale(toward, long / steps)));
      }
      return points;
    }
    /** A subfolder's limb. Its heaviest part leads on from the tip; the others leave at the sides. */
    growLimb(node, from, toward, reach, long, thick, birth, depth, continues, inside) {
      const { habit, random } = this;
      const parts = this.partsOf(node);
      const leader = this.leaderOf(parts);
      const total = parts.reduce((sum, part) => sum + part.mass, 0) || 1;
      const steps = clamp(Math.round(long / this.size * 4), 4, 12);
      const points = this.layLine(from, toward, long, steps, habit.gnarl, depth < 3 ? habit.sag : 0, 0.13);
      const tip = Math.max(0.01 * this.size, thick * clamp(((leader?.mass ?? 0.4) / total) ** LEONARDO, 0.3, 0.9) * 0.88);
      const radii = this.taper(steps, thick, tip);
      const span2 = Math.min(0.2, 0.035 + 0.17 * (long / habit.crown));
      const limb = this.addLimb({ node, wood: "live", points, radii, continues, inside, birth, span: span2, depth });
      this.limbOf.set(node, limb);
      const start2 = random() * TAU;
      const sides = parts.filter((part) => part !== leader);
      const heaviest = sides[0]?.mass ?? 1;
      sides.forEach((part, i) => {
        const t = mix(0.24, 0.97, (i + 0.3 + random() * 0.4) / sides.length);
        const place = _Grower.along(points, radii, t);
        let out = lean(place.toward, mix(0.98, 0.72, t) + (random() - 0.5) * 0.2, start2 + i * GOLDEN_ANGLE);
        if (out[1] < -0.1) out = unit([out[0], Math.abs(out[1]) * 0.6, out[2]]);
        const far = reach * mix(0.66, 0.44, t) * clamp((part.mass / heaviest) ** 0.2, 0.55, 1) * mix(0.88, 1.12, random());
        const girth = place.radius * clamp((part.mass / total) ** LEONARDO, 0.24, 0.72);
        this.growPart(part, place.point, out, far, girth, birth + span2 * t, depth + 1, null, place.radius);
      });
      if (leader) {
        const end = _Grower.along(points, radii, 1);
        this.growPart(leader, end.point, end.toward, Math.max(reach - long, long * 0.5), end.radius, birth + span2, depth + 1, limb);
      }
    }
    taper(steps, thick, tip) {
      return Array.from({ length: steps + 1 }, (_, i) => mix(thick, tip, (i / steps) ** 0.8));
    }
    /** Twigs that hold a folder's own files, splitting until each is lightly loaded. */
    bear(folder, nodes, from, toward, long, thick, birth, depth, continues, inside) {
      const { habit, random } = this;
      const many = nodes.length > SPURS_PER_TWIG;
      const steps = many ? 6 : 5;
      const span2 = Math.min(0.14, 0.03 + 0.14 * (long / habit.crown));
      const points = this.layLine(from, toward, long, steps, habit.gnarl, 0, 0.11);
      const groups = many ? clamp(Math.ceil(nodes.length / SPURS_PER_TWIG), 2, 5) : 1;
      const radii = this.taper(steps, thick, many ? thick * 0.62 : 6e-3 * this.size);
      const limb = this.addLimb({ node: folder, wood: "live", points, radii, continues, inside, birth, span: span2, depth });
      const start2 = random() * TAU;
      if (many) {
        split(nodes, groups).forEach((share, g) => {
          const last = g === groups - 1;
          const place = _Grower.along(points, radii, last ? 1 : mix(0.3, 0.92, g / (groups - 1)));
          let out = last ? place.toward : lean(place.toward, mix(0.7, 0.92, this.age.maturity), start2 + g * GOLDEN_ANGLE);
          if (out[1] < -0.12) out = unit([out[0], -out[1] * 0.5, out[2]]);
          this.bear(
            folder,
            share,
            place.point,
            out,
            Math.max(0.22 * this.size, long * LEAD),
            Math.max(9e-3 * this.size, place.radius * (last ? 1 : 0.68)),
            birth + span2 * (last ? 1 : 0.7),
            depth + 1,
            last ? limb : null,
            last ? 0 : place.radius
          );
        });
        return;
      }
      nodes.forEach((node, i) => {
        const t = nodes.length === 1 ? 1 : mix(0.28, 1, i / (nodes.length - 1));
        const place = _Grower.along(points, radii, t);
        const out = lean(place.toward, t === 1 ? 0.2 : 1.05, start2 + i * GOLDEN_ANGLE);
        this.spurs.push({ node, at: add(place.point, scale(out, 0.11 * this.size)), out, birth: birth + span2 * mix(0.5, 1, t) });
      });
    }
    /** Folders with nothing to show: clean stubs where one was left out, bare dead wood where one was locked. */
    growBare(node, from, toward, reach, thick, birth, depth, inside) {
      const cut = node.kind === "excluded";
      const { size } = this;
      const girth = Math.max(thick, 0.03 * size) * (cut ? 1.25 : 1);
      const long = cut ? girth * 4 + 0.16 * size + thick * 2 : Math.min(reach, 2.2 * size) * 0.85;
      const steps = cut ? 3 : 7;
      const points = this.layLine(from, toward, long, steps, cut ? 0.04 : 0.32, 0, 0.04);
      const radii = this.taper(steps, girth, cut ? girth * 0.86 : girth * 0.3);
      const span2 = cut ? 0.05 : 0.1;
      this.limbOf.set(node, this.addLimb({ node, wood: cut ? "cut" : "dead", points, radii, inside, birth, span: span2, depth }));
      if (cut) return;
      for (let i = 0; i < 4; i++) {
        const place = _Grower.along(points, radii, 0.35 + i * 0.17);
        this.addLimb({
          node,
          wood: "dead",
          depth: depth + 1,
          birth: birth + span2 * 0.6,
          span: span2 * 0.6,
          points: this.layLine(place.point, lean(place.toward, 0.8, i * GOLDEN_ANGLE), long * 0.34, 4, 0.3, 0, 0),
          radii: this.taper(4, place.radius * 0.6, 6e-3 * size)
        });
      }
    }
    /** Old trees grip the ground. Saplings barely show a root. */
    growRoots() {
      const { random, age } = this;
      const { trunk } = this.habit;
      const grip = smooth(0.3, 0.95, age.maturity);
      if (grip < 0.05) return;
      const roots = 6 + Math.round(random() * 2);
      const start2 = random() * TAU;
      for (let i = 0; i < roots; i++) {
        const around = start2 + i / roots * TAU + (random() - 0.5) * 0.45;
        const out = [Math.cos(around), 0, Math.sin(around)];
        const long = trunk * mix(1.4, mix(2.6, 4.4, random()), grip);
        const [side] = sidesOf(out);
        const bend = (random() - 0.5) * 0.9;
        const points = [];
        const radii = [];
        for (let s = 0; s <= 10; s++) {
          const t = s / 10;
          const spread = add(scale(out, trunk * 0.5 + long * t), scale(side, bend * long * t * t));
          const far = Math.hypot(spread[0], spread[2]);
          points.push([spread[0], mound(far) + trunk * (0.75 * (1 - t) ** 3 - 0.05 - 0.16 * t ** 2), spread[2]]);
          radii.push(trunk * mix(0.42, 0.05, t ** 0.65));
        }
        this.addLimb({ node: this.folder, wood: "root", points, radii, birth: 0.02, span: 0.35, depth: 0 });
      }
    }
    /** New trees are tied to a stake. Only for show. */
    addStake() {
      const { height, trunk } = this.habit;
      const away = trunk * 2 + 0.13;
      const base = mound(0);
      const post = (points, radius) => this.addLimb({
        node: this.folder,
        wood: "post",
        points,
        radii: points.map(() => radius),
        birth: 0,
        span: 0.06,
        depth: 0
      });
      const tall = height * 0.46;
      post([[away, base - 0.2, 0.02], [away, base + tall * 0.5, 0.02], [away, base + tall, 0.02]], 0.034);
      const stem = this.limbs[0];
      const tie = stem.points.find((point) => point[1] > base + tall * 0.86) ?? stem.points.at(-1);
      post([[away + 0.04, tie[1], 0.02], [(away + tie[0]) / 2, tie[1] - 0.015, 0.02], [tie[0] - trunk * 0.8, tie[1], tie[2]]], 0.014);
    }
  };

  // src/mesh.ts
  var WOOD = { aPosition: 3, aNormal: 3, aBark: 2, aLife: 4 };
  var LEAF2 = { aPoint: 3 };
  var LEAF_COPY = { aPlace: 4, aStem: 4, aFace: 4 };
  var attributesOf = {
    wood: [...Object.keys(WOOD), "aState"],
    leaf: [...Object.keys(LEAF2), ...Object.keys(LEAF_COPY), "aTint"]
  };
  var WOOD_KIND = { live: 0, dead: 1, cut: 2, root: 3, post: 4 };
  var ringSize = (radius) => radius > 0.45 ? 44 : radius > 0.2 ? 22 : radius > 0.08 ? 12 : radius > 0.03 ? 7 : radius > 0.014 ? 5 : 4;
  function unbroken(limbs) {
    const next = /* @__PURE__ */ new Map();
    limbs.forEach((limb, i) => {
      if (limb.continues) next.set(limb.continues, i);
    });
    return limbs.flatMap((head, i) => {
      if (head.continues) return [];
      const line = [];
      for (let at = i; at !== void 0; at = next.get(limbs[at])) {
        const limb = limbs[at];
        const last = limb.points.length - 1;
        limb.points.forEach((point, k) => {
          if (line.length && k === 0) return;
          line.push({ point, radius: limb.radii[k], birth: limb.birth + limb.span * k / last, owner: at });
        });
      }
      return [line];
    });
  }
  function curve(line, usual, collar) {
    if (usual === 1 && !collar) return [...line];
    const last = line.length - 1;
    const out = [];
    for (let i = 0; i < last; i++) {
      const a = line[Math.max(0, i - 1)], b = line[i], c = line[i + 1], d = line[Math.min(last, i + 2)];
      const cuts = collar && i < 3 ? Math.max(4, usual) : usual;
      for (let s = 0; s < cuts; s++) {
        const t = s / cuts, t2 = t * t, t3 = t2 * t;
        const blend = (k) => 0.5 * (2 * b.point[k] + (c.point[k] - a.point[k]) * t + (2 * a.point[k] - 5 * b.point[k] + 4 * c.point[k] - d.point[k]) * t2 + (3 * b.point[k] - a.point[k] - 3 * c.point[k] + d.point[k]) * t3);
        out.push({
          point: [blend(0), blend(1), blend(2)],
          radius: mix(b.radius, c.radius, t),
          birth: mix(b.birth, c.birth, t),
          owner: c.owner
        });
      }
    }
    out.push(line[last]);
    return out;
  }
  function woodMesh(tree) {
    const vertices = [];
    const indices = [];
    const owner = [];
    const old = smooth(0.25, 0.95, tree.age.maturity);
    const foot = mound(0);
    for (const line of unbroken(tree.limbs)) {
      const head = tree.limbs[line[0].owner];
      const stem = head.depth === 0 && head.wood === "live";
      const thickest = line.reduce((most, joint) => Math.max(most, joint.radius), 0) / tree.scale;
      const joints = curve(line, stem ? 4 : thickest > 0.1 ? 3 : thickest > 0.03 ? 2 : 1, head.inside > 0 && thickest > 0.02);
      const around = ringSize(thickest);
      const ridges = Math.max(3, Math.round(head.radii[0] * (stem ? 21 : 28)));
      const kind = WOOD_KIND[head.wood];
      const phase = head.seed * TAU;
      const last = joints.length - 1;
      const thick = head.radii[0];
      let along = head.seed * 20;
      let out = 0;
      let side = null;
      const first = vertices.length / 12;
      joints.forEach(({ point, radius: plain, birth, owner: limb }, ring) => {
        const axis = unit(sub(joints[Math.min(last, ring + 1)].point, joints[Math.max(0, ring - 1)].point));
        side = side ? unit(sub(side, scale(axis, dot(side, axis)))) : sidesOf(axis)[0];
        const front = cross(axis, side);
        const step2 = ring ? Math.hypot(...sub(point, joints[ring - 1].point)) : 0;
        along += step2;
        out += step2;
        const collar = !head.inside ? 1 : out < head.inside ? mix(0.5, 1.5, out / head.inside) : 1 + 0.5 * Math.exp((head.inside - out) / (thick * 1.1));
        const radius = plain * collar;
        const rough = head.wood === "post" ? 0 : smooth(0.04, 0.42, radius) * mix(0.15, 1, old);
        const flare = stem ? Math.exp(-Math.max(0, point[1] - foot) / (tree.trunkRadius * 0.95)) * mix(0.25, 1, old) : 0;
        for (let s = 0; s <= around; s++) {
          const angle = s / around * TAU;
          const twist = angle + along * 0.13;
          const bulge = 1 + rough * (0.085 * Math.sin(twist * 3 + phase) + 0.055 * Math.sin(twist * 5 - phase * 2 + along * 0.4) + 0.03 * Math.sin(twist * 9 + along * 1.3)) + flare * (0.55 + 0.36 * Math.sin(twist * 7 + phase * 3));
          const normal = unit(add(scale(side, Math.cos(angle)), scale(front, Math.sin(angle))));
          const place = add(point, scale(normal, radius * bulge));
          vertices.push(...place, ...normal, s / around, along, birth, radius * bulge, ridges, kind);
          owner.push(limb);
        }
      });
      const wide = around + 1;
      for (let ring = 0; ring < last; ring++) {
        for (let s = 0; s < around; s++) {
          const a = first + ring * wide + s;
          indices.push(a, a + 1, a + wide, a + 1, a + wide + 1, a + wide);
        }
      }
      const tip = first + last * wide;
      for (let s = 1; s < around - 1; s++) indices.push(tip, tip + s, tip + s + 1);
    }
    return {
      layout: WOOD,
      vertices: new Float32Array(vertices),
      indices: new Uint32Array(indices),
      owner: new Uint32Array(owner),
      live: new Uint8Array(owner.length * 4)
    };
  }
  var GINKGO = (() => {
    const vertices = [-0.018, 0, 0, 0.018, 0, 0, 0, 0.46, 0];
    const indices = [0, 1, 2];
    const parts = 10;
    const apex = 2;
    for (let i = 0; i <= parts; i++) {
      const t = i / parts;
      const angle = mix(-1.28, 1.28, t);
      const fromMiddle = Math.abs(t - 0.5) * 2;
      const notch = 0.24 * Math.max(0, 1 - fromMiddle * 4.2);
      const reach = 0.62 * (1 - 0.12 * fromMiddle ** 3) - notch + (i % 2 ? 0.02 : 0);
      const x = Math.sin(angle) * reach;
      vertices.push(x, 0.42 + Math.cos(angle) * reach, 0.16 * fromMiddle ** 2 + (i % 2 ? 0.018 : -0.018));
      if (i) indices.push(apex, apex + i, apex + i + 1);
    }
    return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
  })();
  function leafMesh(tree, sizeOf2) {
    const copies = tree.spurs.length * tree.leavesPerSpur;
    const data = new Float32Array(copies * 12);
    const owner = new Uint32Array(copies);
    const random = randomFrom(`${tree.folder.name}leaves`);
    let at = 0;
    tree.spurs.forEach((spur, spurIndex) => {
      const size = tree.leafSize * sizeOf2(spur);
      for (let i = 0; i < tree.leavesPerSpur; i++) {
        const out = lean(spur.out, Math.sqrt(random()) * 1.5, random() * TAU);
        const place = add(spur.at, scale(out, tree.cloud * Math.cbrt(random())));
        const stem = unit(add(out, [0, random() * 0.5 - 0.38, 0]));
        const face = lean(unit(add(out, [0, 0.9, 0])), random() * 0.9, random() * TAU);
        data.set([
          ...place,
          Math.min(0.9, spur.birth + random() * 0.05),
          ...stem,
          size * mix(0.72, 1.22, random()),
          ...face,
          random()
        ], at * 12);
        owner[at++] = spurIndex;
      }
    });
    return {
      layout: LEAF2,
      ...GINKGO,
      instances: { layout: LEAF_COPY, data },
      owner,
      live: new Uint8Array(copies * 4)
    };
  }
  function litterMesh(tree, count2, falling) {
    const data = new Float32Array(count2 * 12);
    const live = new Uint8Array(count2 * 4);
    const random = randomFrom(`${tree.folder.name}${falling}`);
    for (let i = 0; i < count2; i++) {
      const angle = random() * TAU;
      const far = falling ? tree.spread * (0.3 + 0.7 * random()) : tree.trunkRadius + tree.spread * 1.7 * random() ** 0.8;
      const x = Math.cos(angle) * far, z = Math.sin(angle) * far;
      const flat = falling ? 1.2 : 0.35;
      const face = lean([0, 1, 0], random() * flat, random() * TAU);
      const stem = lean(face, Math.PI / 2, random() * TAU);
      data.set([
        x,
        falling ? tree.center[1] + (random() - 0.4) * tree.height * 0.5 : mound(far) + 0.015 + random() * 0.03,
        z,
        0,
        ...stem,
        tree.leafSize * mix(0.9, 1.35, random()),
        ...face,
        random()
      ], i * 12);
      const old = random();
      live.set([mix(214, 150, old), mix(158, 92, old), mix(34, 30, old), 0], i * 4);
    }
    return { layout: LEAF2, ...GINKGO, instances: { layout: LEAF_COPY, data }, live };
  }
  var BLADE = {
    vertices: new Float32Array([-0.035, 0, 0, 0.035, 0, 0, -0.026, 0.55, 0.05, 0.026, 0.55, 0.05, 0, 1, 0.2]),
    indices: new Uint32Array([0, 1, 2, 1, 3, 2, 2, 3, 4])
  };
  function grassMesh(tree, tufts) {
    const blades = 6;
    const data = new Float32Array(tufts * blades * 12);
    const live = new Uint8Array(tufts * blades * 4);
    const random = randomFrom("grass");
    const field = 5 + tree.spread * 1.5;
    for (let t = 0, i = 0; t < tufts; t++) {
      const angle = random() * TAU;
      const far = tree.trunkRadius * 1.5 + 0.12 + field * random() ** 0.62;
      const tall = mix(0.13, 0.34, random() ** 2);
      const dry = random();
      for (let b = 0; b < blades; b++, i++) {
        const x = Math.cos(angle) * far + (random() - 0.5) * 0.16, z = Math.sin(angle) * far + (random() - 0.5) * 0.16;
        const stem = lean([0, 1, 0], random() * 0.5, random() * TAU);
        const face = lean([0, 1, 0], Math.PI / 2, random() * TAU);
        data.set([x, mound(Math.hypot(x, z)) - 0.01, z, 0, ...stem, tall * mix(0.7, 1.2, random()), ...face, random()], i * 12);
        live.set([mix(92, 142, dry), mix(104, 122, dry), mix(48, 62, dry), 0], i * 4);
      }
    }
    return { layout: LEAF2, ...BLADE, instances: { layout: LEAF_COPY, data }, live };
  }
  function groundMesh() {
    const vertices = [];
    const indices = [];
    const rings = 40, around = 72;
    for (let r = 0; r <= rings; r++) {
      const far = (r / rings) ** 2.2 * 190;
      for (let s = 0; s < around; s++) {
        const angle = s / around * TAU;
        vertices.push(Math.cos(angle) * far, mound(far) - Math.max(0, far - 40) * 0.012, Math.sin(angle) * far);
        if (r < rings) {
          const a = r * around + s, b = r * around + (s + 1) % around;
          indices.push(a, a + around, b, b, a + around, b + around);
        }
      }
    }
    return { layout: { aPosition: 3 }, vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
  }

  // src/scene.ts
  var STATE = { plain: 0, faded: 1, lit: 2 };
  var START = 0.5;
  var lightFrom = (degrees, high) => {
    const around = START + degrees * Math.PI / 180;
    return unit([Math.sin(around), high, Math.cos(around)]);
  };
  var DAY_SUN = lightFrom(-84, 0.72);
  var MOON = lightFrom(-171, 0.5);
  var FOV = 0.56;
  var Scene = class {
    constructor(canvas, painter, afterDraw) {
      this.canvas = canvas;
      this.painter = painter;
      this.afterDraw = afterDraw;
      const gl = canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "high-performance" });
      if (!gl) throw new Error("This browser has no WebGL 2, which drawing the tree needs. The outline still works.");
      this.gl = gl;
      this.sky = new Program(gl, SKY, ["aCorner"], SKY_VERTEX, SKY_FRAGMENT);
      this.ground = new Program(gl, WORLD, ["aPosition"], GROUND_VERTEX, GROUND_FRAGMENT);
      this.wood = new Program(gl, WORLD, attributesOf.wood, WOOD_VERTEX, WOOD_FRAGMENT);
      this.leaf = new Program(gl, LEAF, attributesOf.leaf, LEAF_VERTEX, LEAF_FRAGMENT);
      this.corner = new Mesh(gl, {
        layout: { aCorner: 2 },
        vertices: new Float32Array([-1, -1, 3, -1, -1, 3]),
        indices: new Uint32Array([0, 1, 2])
      });
      this.field = new Mesh(gl, groundMesh());
      const small = Math.min(screen.width, screen.height) < 600;
      this.shadows = new ShadowMap(gl, small ? 1024 : 2048);
      this.budget = small ? { limbs: 420, spurs: 3200, leaves: 7e3, grass: 700 } : { limbs: 900, spurs: 7e3, leaves: 18e3, grass: 1500 };
      gl.enable(gl.DEPTH_TEST);
      this.listen();
      requestAnimationFrame(this.tick);
    }
    canvas;
    painter;
    afterDraw;
    gl;
    sky;
    ground;
    wood;
    leaf;
    corner;
    field;
    shadows;
    budget;
    calm = matchMedia("(prefers-reduced-motion: reduce)");
    now = null;
    next = null;
    view = { yaw: START, pitch: 0.09, distance: 20, target: [0, 5, 0] };
    aim = { ...this.view };
    insets = { top: 0, right: 0, bottom: 0, left: 0 };
    shift = [0, 0];
    grown = 0;
    shed = 0;
    night = 0;
    nightAim = 0;
    focus = 0;
    focusAim = 0;
    time = 0;
    last = 0;
    slow = 0;
    sharpness = Math.min(devicePixelRatio || 1, 2);
    frame = 0;
    dirty = 3;
    camera = new Float32Array(16);
    get tree() {
      return this.now?.tree ?? null;
    }
    /** True once enough has grown to hang labels on. */
    get standing() {
      return this.grown > 0.45 && !this.next;
    }
    // ---- what to show
    /** Grow a new tree. The old one drops its leaves first. */
    plant(folder, age, started) {
      this.next = { folder, age, started };
      if (!this.now || this.calm.matches) this.replant();
      this.dirty = 3;
    }
    replant() {
      const { folder, age, started } = this.next;
      this.next = null;
      if (this.now) for (const mesh of [this.now.wood, this.now.leaves, this.now.litter, this.now.falling, this.now.grass]) mesh.free();
      const tree = grow(folder, age, this.budget);
      const woodSource = woodMesh(tree);
      const leafSource = leafMesh(tree, (spur) => this.painter.size(spur.node));
      const { gl } = this;
      this.now = {
        tree,
        woodSource,
        leafSource,
        wood: new Mesh(gl, woodSource),
        leaves: new Mesh(gl, leafSource),
        litter: new Mesh(gl, litterMesh(tree, clamp(tree.spurs.length * tree.leavesPerSpur * 0.4 * age.maturity, 12, 3200) | 0, false)),
        falling: new Mesh(gl, litterMesh(tree, Math.round(2 + 14 * age.maturity), true)),
        grass: new Mesh(gl, grassMesh(tree, this.budget.grass))
      };
      this.shed = 0;
      this.grown = this.calm.matches ? 1 : 0;
      this.paint();
      this.home(true);
      started();
    }
    /** Read colors and emphasis again from the painter. */
    paint() {
      if (!this.now) return;
      const { tree, wood, woodSource, leaves, leafSource } = this.now;
      const limbStates = tree.limbs.map((limb) => STATE[this.painter.emphasis(limb.node)]);
      woodSource.owner.forEach((limb, i) => {
        woodSource.live[i * 4] = limbStates[limb];
      });
      wood.updateLive(woodSource.live);
      const looks = tree.spurs.map((spur) => [...this.painter.color(spur.node), STATE[this.painter.emphasis(spur.node)]]);
      leafSource.owner.forEach((spur, i) => {
        const [r, g, b, state] = looks[spur];
        const vary = 0.86 + 0.22 * ((i * 2654435761 >>> 0) / 4294967296);
        leafSource.live.set([Math.min(255, r * vary), Math.min(255, g * vary), b * vary, state], i * 4);
      });
      leaves.updateLive(leafSource.live);
      this.focusAim = limbStates.some((state) => state !== STATE.plain) || looks.some((look) => look[3] !== STATE.plain) ? 1 : 0;
      this.dirty = 3;
    }
    setNight(night, instantly = false) {
      this.nightAim = night ? 1 : 0;
      if (instantly || this.calm.matches) this.night = this.nightAim;
      this.dirty = 3;
    }
    setInsets(insets) {
      this.insets = insets;
      this.dirty = 3;
    }
    // ---- moving around
    /** Stand back far enough to see the whole tree. */
    home(instantly = false) {
      const { tree } = this.now ?? {};
      if (!tree) return;
      const { clientWidth: width, clientHeight: height } = this.canvas;
      const free = {
        width: Math.max(160, width - this.insets.left - this.insets.right),
        height: Math.max(160, height - this.insets.top - this.insets.bottom)
      };
      const half = Math.tan(FOV / 2);
      const frame = this.frameOf(tree);
      const wide = tree.spread * 1.06 + (frame - tree.height) * 0.12, tall = frame * 0.545;
      const distance = Math.max(wide / (half * (free.width / height)), tall / (half * (free.height / height))) + tree.spread * 0.4;
      this.aim = { ...this.aim, pitch: 0.05, distance, target: [tree.center[0] * 0.6, frame * 0.475, tree.center[2] * 0.6] };
      if (instantly) {
        this.view = { ...this.aim, distance: this.calm.matches ? distance : distance * 1.16, yaw: this.aim.yaw - (this.calm.matches ? 0 : 0.35) };
      }
      this.dirty = 3;
    }
    frameOf(tree) {
      return tree.height + Math.max(0, 20 - tree.height) * 0.2;
    }
    /** Move in close to one limb or leaf. */
    visit(node) {
      const place = this.placeOf(node);
      const { tree } = this.now ?? {};
      if (!place || !tree) return;
      const limb = tree.limbOf.get(node);
      const room = Math.max(1, limb ? tree.radius * mix(0.95, 0.42, clamp((limb.depth - 1) / 4, 0, 1)) : tree.radius * 0.45);
      const target = mix3(place, tree.center, 0.08);
      const narrow = clamp(this.canvas.clientWidth / this.canvas.clientHeight * 1.25, 0.55, 1);
      const yaw = Math.atan2(place[0] - tree.center[0] * 0.5, place[2] - tree.center[2] * 0.5);
      const turn = Math.atan2(Math.sin(yaw - this.aim.yaw), Math.cos(yaw - this.aim.yaw));
      this.aim = { yaw: this.aim.yaw + turn * 0.94, pitch: 0.06, distance: room / Math.tan(FOV / 2) * (0.62 / narrow), target };
      this.dirty = 3;
    }
    orbit(across, up) {
      this.aim.yaw -= across;
      this.aim.pitch = clamp(this.aim.pitch + up, -0.02, 1.25);
      this.dirty = 3;
    }
    zoom(by) {
      const reach = this.now?.tree.radius ?? 6;
      this.aim.distance = clamp(this.aim.distance * by, 1.2, 25 + reach * 8);
      this.dirty = 3;
    }
    pan(across, up) {
      const { yaw, distance, target } = this.aim;
      const by = distance * Math.tan(FOV / 2) * 2 / this.canvas.clientHeight;
      const reach = (this.now?.tree.radius ?? 6) + 1;
      const moved = add(target, [-Math.cos(yaw) * across * by, up * by, Math.sin(yaw) * across * by]);
      this.aim.target = [clamp(moved[0], -reach, reach), clamp(moved[1], 0.3, (this.now?.tree.height ?? 9) + 1), clamp(moved[2], -reach, reach)];
      this.dirty = 3;
    }
    listen() {
      const { canvas } = this;
      const down = /* @__PURE__ */ new Map();
      canvas.addEventListener("pointerdown", (event) => {
        canvas.setPointerCapture(event.pointerId);
        down.set(event.pointerId, { x: event.clientX, y: event.clientY });
      });
      canvas.addEventListener("pointermove", (event) => {
        const from = down.get(event.pointerId);
        if (!from) return;
        const dx = event.clientX - from.x, dy = event.clientY - from.y;
        const others = [...down].filter(([id]) => id !== event.pointerId).map(([, point]) => point);
        const [other] = others;
        if (other) {
          const before = Math.hypot(from.x - other.x, from.y - other.y);
          const after = Math.hypot(event.clientX - other.x, event.clientY - other.y);
          if (before > 8 && after > 8) this.zoom(before / after);
          this.pan(dx / 2, dy / 2);
        } else if (event.buttons & 6 || event.shiftKey) this.pan(dx, dy);
        else this.orbit(dx * 6e-3, dy * 4e-3);
        down.set(event.pointerId, { x: event.clientX, y: event.clientY });
      });
      for (const type of ["pointerup", "pointercancel"]) {
        canvas.addEventListener(type, (event) => {
          down.delete(event.pointerId);
        });
      }
      canvas.addEventListener("wheel", (event) => {
        event.preventDefault();
        this.zoom(Math.exp(clamp(event.deltaY, -120, 120) * (event.ctrlKey ? 8e-3 : 16e-4)));
      }, { passive: false });
      new ResizeObserver(() => {
        this.dirty = 3;
      }).observe(canvas);
    }
    // ---- finding things
    placeOf(node) {
      const { tree } = this.now ?? {};
      if (!tree) return null;
      const limb = tree.limbOf.get(node);
      if (limb) return limb.points[Math.floor(limb.points.length * 0.62)];
      return tree.spurs.find((spur) => spur.node === node)?.at ?? null;
    }
    /** Where a point is in the window, or null when it is out of sight. */
    toScreen(point) {
      const [x, y, depth] = project(this.camera, point);
      if (depth <= 0 || Math.abs(x) > 1.05 || Math.abs(y) > 1.05) return null;
      return { x: (x * 0.5 + 0.5) * this.canvas.clientWidth, y: (0.5 - y * 0.5) * this.canvas.clientHeight, depth };
    }
    /** The limb or leaf under a point in the window. */
    pick(x, y, reach) {
      const { tree } = this.now ?? {};
      if (!tree || this.grown < 0.5) return null;
      const { clientHeight: height } = this.canvas;
      const perUnit = height / 2 / Math.tan(FOV / 2);
      let best = null;
      let bestScore = Infinity;
      const offer = (node, away, size, depth, weight2) => {
        if (away > size + reach) return;
        const score = depth * weight2 + away / (size + reach) * tree.radius * 0.55;
        if (score < bestScore) {
          bestScore = score;
          best = node;
        }
      };
      for (const spur of tree.spurs) {
        const at = this.toScreen(spur.at);
        if (at) offer(spur.node, Math.hypot(at.x - x, at.y - y), tree.cloud * perUnit / at.depth, at.depth, 1);
      }
      for (const limb of tree.limbs) {
        let from = this.toScreen(limb.points[0]);
        for (let i = 1; i < limb.points.length; i++) {
          const to = this.toScreen(limb.points[i]);
          if (from && to) {
            const dx = to.x - from.x, dy = to.y - from.y;
            const t = clamp(((x - from.x) * dx + (y - from.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
            const depth = mix(from.depth, to.depth, t);
            const size = limb.radii[i] * 1.1 * perUnit / depth;
            const away = Math.hypot(x - from.x - dx * t, y - from.y - dy * t);
            if (away < size + reach * 0.5) offer(limb.node, away, size, depth - limb.radii[i] * 2, 1);
          }
          from = to;
        }
      }
      return best;
    }
    // ---- drawing
    tick = (stamp) => {
      requestAnimationFrame(this.tick);
      const busy = this.dirty > 0 || this.grown < 1 || this.next !== null;
      if (!busy && stamp - this.last < 30) return;
      const step2 = Math.min(0.05, (stamp - this.last) / 1e3);
      if (busy) this.adapt(stamp - this.last);
      this.last = stamp;
      this.advance(step2);
      if (this.calm.matches && this.dirty <= 0) return;
      this.dirty--;
      this.draw();
      this.afterDraw();
    };
    /** Jump the animation forward. Used for still pictures and tests. */
    settle(seconds) {
      for (let t = 0; t < seconds; t += 1 / 30) this.advance(1 / 30);
      this.draw();
      this.afterDraw();
    }
    /** Lower the sharpness a little when the computer can't keep up. */
    adapt(milliseconds) {
      if (milliseconds > 200) return;
      this.slow = clamp(this.slow + (milliseconds > 30 ? 1 : -0.5), 0, 60);
      if (this.slow >= 60 && this.sharpness > 0.8) {
        this.sharpness = Math.max(0.8, this.sharpness * 0.82);
        this.slow = 0;
      }
    }
    advance(step2) {
      this.time += this.calm.matches ? 0 : step2;
      if (this.next) {
        this.shed += step2 / 0.95;
        if (this.shed >= 1) this.replant();
      } else if (this.now) this.grown = Math.min(1, this.grown + step2 / mix(2.4, 5, this.now.tree.age.maturity));
      const ease = this.calm.matches ? 1 : 1 - Math.exp(-step2 * 4.2);
      const before = { ...this.view };
      this.view = {
        yaw: mix(this.view.yaw, this.aim.yaw, ease),
        pitch: mix(this.view.pitch, this.aim.pitch, ease),
        distance: mix(this.view.distance, this.aim.distance, ease),
        target: mix3(this.view.target, this.aim.target, ease)
      };
      this.night = mix(this.night, this.nightAim, this.calm.matches ? 1 : 1 - Math.exp(-step2 * 2.6));
      this.focus = mix(this.focus, this.focusAim, this.calm.matches ? 1 : 1 - Math.exp(-step2 * 7));
      const { clientWidth: width, clientHeight: height } = this.canvas;
      const shift = [(this.insets.left - this.insets.right) / (width || 1), (this.insets.bottom - this.insets.top) / (height || 1)];
      this.shift = [mix(this.shift[0], shift[0], ease), mix(this.shift[1], shift[1], ease)];
      const moved = Math.abs(before.yaw - this.view.yaw) + Math.abs(before.distance - this.view.distance) + Math.abs(before.pitch - this.view.pitch) + Math.abs(this.focus - this.focusAim) + Math.abs(this.night - this.nightAim);
      if (moved > 2e-3) this.dirty = 3;
    }
    draw() {
      const { gl, canvas, now: now2 } = this;
      const width = Math.max(1, Math.round(canvas.clientWidth * this.sharpness));
      const height = Math.max(1, Math.round(canvas.clientHeight * this.sharpness));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      const { yaw, pitch, distance, target } = this.view;
      let eye = add(target, scale([Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)], distance));
      if (eye[1] < 0.6) eye = [eye[0], 0.6, eye[2]];
      const seen = lookAt(eye, target);
      this.camera = multiply(perspective(FOV, width / height, 0.2, 420, this.shift), seen);
      const sun = unit(mix3(DAY_SUN, MOON, this.night));
      const center = now2?.tree.center ?? [0, 5, 0];
      const radius = now2?.tree.radius ?? 6;
      const reach = radius * 1.75;
      const sunView = multiply(orthographic(reach, 1, reach * 5), lookAt(add(scale(center, 0.8), scale(sun, reach * 2.5)), scale(center, 0.8)));
      const world = {
        uCamera: this.camera,
        uSunView: sunView,
        uEye: eye,
        uSun: sun,
        uNight: smooth(0, 1, this.night),
        uTime: this.time,
        uGrow: this.grown,
        uShed: this.shed,
        uWind: this.calm.matches ? 0 : 1,
        uFocus: this.focus,
        uCenter: center,
        uRadius: radius,
        uAge: now2?.tree.age.maturity ?? 1,
        uTall: now2?.tree.height ?? 10,
        uShadows: this.shadows.texture
      };
      if (now2 && (this.grown < 1 || this.next || this.frame % 2 === 0)) {
        this.shadows.capture(() => {
          const { uShadows: _unused, ...rest } = world;
          this.wood.use({ ...rest, uDepthOnly: 1 });
          now2.wood.draw();
          this.leaf.use({ ...rest, uDepthOnly: 1, uMode: 0 });
          now2.leaves.draw();
        });
      }
      this.frame++;
      gl.viewport(0, 0, width, height);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.depthFunc(gl.LEQUAL);
      this.ground.use({ ...world, uDepthOnly: 0 });
      this.field.draw();
      if (now2) {
        this.wood.use({ ...world, uDepthOnly: 0 });
        now2.wood.draw();
        this.leaf.use({ ...world, uDepthOnly: 0, uMode: 0 });
        now2.leaves.draw();
        this.leaf.use({ uMode: 1 });
        now2.litter.draw();
        this.leaf.use({ uMode: 3 });
        now2.grass.draw();
        if (!this.calm.matches) {
          this.leaf.use({ uMode: 2 });
          now2.falling.draw();
        }
      }
      const inverse = unproject(FOV, width / height, this.shift, seen, eye);
      this.sky.use({ ...world, uUnproject: inverse, uPixels: 2 * Math.tan(FOV / 2) / height });
      this.corner.draw();
    }
  };
  function unproject(fov, aspect, shift, view, eye) {
    const f = Math.tan(fov / 2);
    const axis = (i) => [view[i], view[4 + i], view[8 + i]];
    const right = scale(axis(0), f * aspect), up = scale(axis(1), f), ahead = scale(axis(2), -1);
    const middle = add(add(add(ahead, scale(right, -shift[0])), scale(up, -shift[1])), eye);
    return new Float32Array([...right, 0, ...up, 0, 0, 0, 0, 0, ...middle, 1]);
  }

  // src/main.ts
  var el = elements({
    view: HTMLCanvasElement,
    tags: HTMLDivElement,
    tip: HTMLDivElement,
    frame: HTMLElement,
    board: HTMLElement,
    trail: HTMLElement,
    age: HTMLElement,
    facts: HTMLElement,
    notes: HTMLUListElement,
    tools: HTMLElement,
    openScan: HTMLButtonElement,
    openFind: HTMLButtonElement,
    openOutline: HTMLButtonElement,
    openExport: HTMLButtonElement,
    night: HTMLButtonElement,
    find: HTMLFormElement,
    query: HTMLInputElement,
    found: HTMLOutputElement,
    previous: HTMLButtonElement,
    nextMatch: HTMLButtonElement,
    scan: HTMLElement,
    scanForm: HTMLFormElement,
    engineFolder: HTMLElement,
    folder: HTMLInputElement,
    browse: HTMLButtonElement,
    picker: HTMLElement,
    places: HTMLElement,
    folders: HTMLElement,
    browserFolder: HTMLElement,
    chooseFolder: HTMLLabelElement,
    files: HTMLInputElement,
    browserHint: HTMLElement,
    exclusion: HTMLInputElement,
    addExclusion: HTMLButtonElement,
    exclusions: HTMLElement,
    extensions: HTMLInputElement,
    depth: HTMLInputElement,
    most: HTMLInputElement,
    mostHint: HTMLElement,
    hidden: HTMLInputElement,
    sizes: HTMLInputElement,
    links: HTMLInputElement,
    scanProblem: HTMLElement,
    startScan: HTMLButtonElement,
    outline: HTMLElement,
    fold: HTMLButtonElement,
    popOut: HTMLButtonElement,
    list: HTMLElement,
    export: HTMLElement,
    copyTree: HTMLButtonElement,
    plate: HTMLElement,
    closePlate: HTMLButtonElement,
    plateName: HTMLElement,
    plateKind: HTMLElement,
    plateFacts: HTMLElement,
    plateActions: HTMLElement,
    legend: HTMLElement,
    byAge: HTMLButtonElement,
    byType: HTMLButtonElement,
    swatches: HTMLElement,
    progress: HTMLElement,
    rings: SVGSVGElement,
    progressText: HTMLElement,
    stop: HTMLButtonElement,
    status: HTMLElement
  });
  var SHEETS = { scan: el.openScan, outline: el.openOutline, export: el.openExport };
  var phone = matchMedia("(max-width: 720px)");
  var token = takeToken();
  var engine = token ? new Engine(token) : null;
  var source = sampleSource();
  var forest = null;
  var shown = null;
  var chosen = null;
  var spotlight = { by: "nothing" };
  var sheet = null;
  var colorMode = "age";
  var exclusions = [];
  var running = null;
  var popped = null;
  var now = Date.now() / 1e3;
  var tags = [];
  var emphasis = (node) => {
    switch (spotlight.by) {
      case "nothing":
        return "plain";
      case "choice":
        if (node === spotlight.node) return "lit";
        return isInside(node, spotlight.node) ? "plain" : "faded";
      default:
        return spotlight.set.has(node) ? "lit" : "faded";
    }
  };
  var scene = (() => {
    try {
      return new Scene(el.view, {
        emphasis,
        color: (node) => leafColor(node, colorMode, now),
        size: (node) => node.kind === "file" && node.size !== null ? clamp(0.66 + Math.log10(node.size + 1) / 15, 0.66, 1.3) : 1
      }, placeTags);
    } catch (error) {
      queueMicrotask(() => {
        say(error instanceof Error ? error.message : String(error), 12);
        openSheet("outline");
      });
      return null;
    }
  })();
  var outline2 = new Outline(el.list, {
    color: (node) => leafColor(node, colorMode, now),
    choose: (node) => choose(node, "outline"),
    open: (folder) => show(folder)
  });
  function show(folder, keepSpotlight = false) {
    if (!forest) return;
    shown = folder;
    flown = false;
    if (!keepSpotlight) choose(null);
    renderBoard();
    for (const { element } of tags) element.remove();
    tags = [];
    scene?.plant(folder, treeAge(folder, now), () => {
      renderNotes();
      hangTags();
      if (chosen) flyTo(chosen);
    });
  }
  function flyTo(node) {
    if (!shown || !isInside(node, shown)) return;
    const drawn = lineage(node).reverse().find((step2) => step2 !== shown && scene?.placeOf(step2));
    if (!drawn) return;
    scene?.visit(drawn);
    flown = true;
  }
  var flown = false;
  function choose(node, from = null) {
    if (node === forest?.root) node = null;
    chosen = node;
    if (from !== "search") {
      if (spotlight.by === "search") clearSearch();
      spotlight = node ? { by: "choice", node } : { by: "nothing" };
    }
    if (node && phone.matches && sheet && from !== "outline") openSheet(null);
    renderPlate();
    outline2.choose(node);
    renderLegend();
    scene?.paint();
    for (const tag of tags) tag.element.classList.toggle("chosen", tag.node === node);
    if (node && from && from !== "tree") flyTo(node);
    if (!node && flown) {
      scene?.home();
      flown = false;
    }
    measure();
  }
  function renderBoard() {
    if (!forest || !shown) return;
    el.trail.replaceChildren(...lineage(shown).flatMap((folder, i, all) => {
      const button = make("button", {
        type: "button",
        textContent: folder.name,
        title: forest.path(folder),
        onclick: () => folder === shown ? (choose(null), scene?.home()) : show(folder),
        ...i === all.length - 1 ? { aria: { current: "page" } } : {}
      });
      return i ? [make("span", { textContent: "/" }), button] : [button];
    }));
    const { files, folders, size } = shown.totals;
    el.facts.textContent = [
      plural(files, "file"),
      plural(folders, "folder"),
      ...forest.options.sizes ? [formatSize(size)] : []
    ].join(", ");
    el.age.textContent = describeAge(treeAge(shown, now));
    renderNotes();
  }
  function renderNotes() {
    if (!forest) return;
    const { summary } = forest;
    const drawn = scene?.tree?.folder === shown ? scene?.tree?.filesDrawn : void 0;
    const files = shown?.totals.files ?? 0;
    const notes = [
      source.id === "sample" && "Sample folder, all invented",
      summary.stopped && "The scan was stopped, so this is only part of the folder.",
      summary.limit_reached && `The scan stopped at ${plural(forest.options.files, "file")}.`,
      summary.unreadable_items && `${plural(summary.unreadable_items, "item")} could not be read.`,
      summary.depth_limited_folders && `${plural(summary.depth_limited_folders, "folder")} not opened: ${plural(forest.options.depth, "level")} deep is the limit.`,
      drawn !== void 0 && drawn < files && `${drawn ? `The tree shows ${count(drawn)} of these files.` : "There are too many files to draw each one."} Show one limb to see more of it.`
    ].filter((note) => typeof note === "string");
    el.notes.replaceChildren(...notes.map((textContent) => make("li", { textContent })));
  }
  function renderPlate() {
    const node = chosen;
    el.plate.hidden = !node || !forest;
    if (!node || !forest) return;
    const path = forest.path(node);
    el.plateName.textContent = node.name;
    el.plateKind.textContent = match(node, {
      folder: ({ totals, link, depthLimited, error }) => error ? `Folder that could not be read: ${error.toLowerCase()}` : depthLimited ? "Folder, not opened because of the depth limit" : link && !link.followed ? "Link to a folder" : `Folder with ${plural(totals.files, "file")} and ${plural(totals.folders, "folder")}`,
      file: ({ name, link }) => `${extensionOf(name).slice(1).toUpperCase() || "Plain"} file${link ? ", reached by a link" : ""}`,
      error: ({ reason }) => reason,
      excluded: () => "Folder left out of this scan"
    });
    const facts = match(node, {
      folder: ({ totals, link }) => [
        ...forest.options.sizes && totals.files ? [["Size", formatSize(totals.size)]] : [],
        ...totals.newest ? [["Newest file", formatDate(totals.newest)]] : [],
        ...link ? [["Links to", link.target]] : []
      ],
      file: ({ size, modified, link }) => [
        ...size === null ? [] : [["Size", formatSize(size)]],
        ...modified ? [["Changed", formatDate(modified)]] : [],
        ...link ? [["Links to", link.target]] : []
      ],
      error: ({ target }) => target ? [["Links to", target]] : [],
      excluded: () => []
    });
    el.plateFacts.replaceChildren(...[...facts, ["Path", path]].flatMap(([term, value]) => [
      make("dt", { textContent: term }),
      make("dd", { textContent: value })
    ]));
    const action = (textContent, onclick, main = false) => make("button", { type: "button", textContent, onclick, className: main ? "main" : "" });
    const actions = [
      action("Copy path", () => void copy(path, "Path copied")),
      action("Copy line", () => void copy(lineFor(node), "Line copied"))
    ];
    if (node.kind === "folder" && node.children.length && node !== shown) {
      actions.unshift(action("Show only this", () => show(node), true));
    }
    if (node.kind === "folder" && !node.link) actions.push(action("Leave out", () => leaveOut(node)));
    if (node.kind === "excluded") actions.unshift(action("Include it", () => includeAgain(node), true));
    el.plateActions.replaceChildren(...actions);
  }
  function renderLegend() {
    el.byAge.setAttribute("aria-checked", String(colorMode === "age"));
    el.byType.setAttribute("aria-checked", String(colorMode === "type"));
    el.swatches.replaceChildren(...legend(colorMode, now).map(({ label, color, holds }, index) => {
      const active = spotlight.by === "legend" && spotlight.index === index;
      const swatch = make("i");
      swatch.style.background = cssColor(color);
      return make("button", {
        type: "button",
        aria: { pressed: String(active) },
        onclick: () => {
          chosen = null;
          clearSearch();
          spotlight = active || !forest ? { by: "nothing" } : { by: "legend", index, set: new Set(forest.nodes.filter((node) => node.kind === "file" && holds(node))) };
          if (spotlight.by === "legend") say(`${plural(spotlight.set.size, "file")}: ${label.toLowerCase()}`);
          renderPlate();
          outline2.choose(null);
          renderLegend();
          scene?.paint();
        }
      }, swatch, label);
    }));
  }
  var quiet = 0;
  function say(message, seconds = 3) {
    el.status.textContent = message;
    el.status.hidden = false;
    clearTimeout(quiet);
    quiet = window.setTimeout(() => {
      el.status.hidden = true;
    }, seconds * 1e3);
  }
  async function copy(text, done) {
    say(await copyText(text) ? done : "Your browser blocked copying. Select the text and copy it instead.");
  }
  function openSheet(name) {
    if (popped && name === "outline") {
      popped.focus();
      return;
    }
    sheet = name;
    for (const [key, button] of Object.entries(SHEETS)) {
      if (key !== "outline" || !popped) el[key].hidden = key !== name;
      button.setAttribute("aria-expanded", String(key === name));
    }
    if (name && phone.matches) {
      openFind(false);
      if (chosen) choose(null);
    }
    el.legend.hidden = phone.matches && name !== null;
    if (name === "outline") outline2.refresh();
    if (name === "scan" && !phone.matches && engine) el.folder.focus();
    measure();
  }
  function measure() {
    const width = innerWidth, height = innerHeight;
    const insets = phone.matches ? {
      left: 0,
      right: 0,
      top: el.board.getBoundingClientRect().bottom,
      bottom: height - Math.min(...[el.plate, el.legend, el.tools].filter((board) => !board.hidden).map((board) => board.getBoundingClientRect().top))
    } : {
      top: 0,
      bottom: 74,
      left: width > 1e3 ? Math.min(160, el.board.getBoundingClientRect().right * 0.35) : 0,
      right: sheet ? width - el[sheet].getBoundingClientRect().left : 0
    };
    scene?.setInsets(insets);
  }
  function hangTags() {
    const tree = scene?.tree;
    if (!tree) return;
    tags = tree.folder.children.filter((node) => tree.limbOf.has(node)).sort((a, b) => weight(b) - weight(a)).slice(0, phone.matches ? 5 : 12).map((node) => {
      const element = make("button", {
        type: "button",
        className: "tag",
        textContent: node.name,
        onclick: () => choose(node, "tree"),
        ondblclick: () => {
          if (node.kind === "folder") show(node);
        }
      });
      element.style.visibility = "hidden";
      return { node, element };
    });
    el.tags.replaceChildren(...tags.map((tag) => tag.element));
  }
  var weight = (node) => node.kind === "folder" ? node.totals.files + 1 : 0.5;
  var labelSizes = /* @__PURE__ */ new WeakMap();
  function placeTags() {
    if (!tags.length || !scene) return;
    if (!scene.standing) {
      for (const { element } of tags) element.style.visibility = "hidden";
      return;
    }
    const blocked = [el.board, el.tools, el.find, el.plate, el.legend, el.progress, el.status, el.scan, el.outline, el.export].filter((board) => !board.hidden && board.isConnected && board.ownerDocument === document).map((board) => board.getBoundingClientRect());
    const taken = [...blocked];
    for (const { node, element } of tags) {
      let size = labelSizes.get(element);
      if (!size?.width) labelSizes.set(element, size = { width: element.offsetWidth, height: element.offsetHeight });
      const place = scene.placeOf(node);
      const at = place && scene.toScreen(place);
      if (!at) {
        element.style.visibility = "hidden";
        continue;
      }
      const left = Math.round(at.x - size.width / 2), top = Math.round(at.y - size.height / 2);
      const box = { left: left - 4, top: top - 3, right: left + size.width + 4, bottom: top + size.height + 3 };
      const clear = box.left > 0 && box.right < innerWidth && box.top > 0 && box.bottom < innerHeight && taken.every((other) => box.right < other.left || box.left > other.right || box.bottom < other.top || box.top > other.bottom);
      element.style.visibility = clear ? "visible" : "hidden";
      element.style.transform = `translate(${left}px, ${top}px)`;
      if (clear) taken.push(box);
    }
  }
  function search() {
    const query = el.query.value.trim().toLowerCase();
    const nodes = query && forest ? forest.nodes.filter((node) => node.parent && node.name.toLowerCase().includes(query)) : [];
    if (query) {
      chosen = null;
      renderPlate();
      spotlight = nodes.length ? { by: "search", matches: nodes, set: new Set(nodes), at: -1 } : { by: "nothing" };
    } else if (spotlight.by === "search") spotlight = { by: "nothing" };
    outline2.setMatches(new Set(nodes));
    el.found.textContent = !query ? "" : nodes.length ? count(nodes.length) : "None";
    el.previous.disabled = el.nextMatch.disabled = !nodes.length;
    renderLegend();
    scene?.paint();
  }
  function step(by) {
    if (spotlight.by !== "search") search();
    if (spotlight.by !== "search") return;
    const { matches } = spotlight;
    const at = spotlight.at < 0 && by < 0 ? matches.length - 1 : (spotlight.at + by + matches.length) % matches.length;
    spotlight = { ...spotlight, at };
    const node = matches[at];
    if (shown && !isInside(node, shown)) {
      show(forest.root, true);
    }
    choose(node, "search");
    el.found.textContent = `${count(at + 1)} of ${count(matches.length)}`;
  }
  function clearSearch() {
    if (!el.query.value && spotlight.by !== "search") return;
    el.query.value = "";
    el.found.textContent = "";
    el.previous.disabled = el.nextMatch.disabled = true;
    outline2.setMatches(/* @__PURE__ */ new Set());
    if (spotlight.by === "search") spotlight = { by: "nothing" };
  }
  function openFind(open2) {
    el.find.classList.toggle("open", open2);
    el.openFind.setAttribute("aria-expanded", String(open2));
    if (open2) {
      if (phone.matches) openSheet(null);
      el.query.focus();
      el.query.select();
    }
  }
  function renderExclusions() {
    el.exclusions.replaceChildren(...exclusions.map((folder) => make("button", {
      type: "button",
      textContent: folder,
      aria: { label: `Stop leaving out ${folder}` },
      onclick: () => {
        exclusions = exclusions.filter((other) => other !== folder);
        renderExclusions();
      }
    })));
  }
  function addExclusion(folder) {
    const name = folder.trim();
    if (name && !exclusions.includes(name)) exclusions = [...exclusions, name];
    el.exclusion.value = "";
    renderExclusions();
  }
  var insidePath = (node) => lineage(node).slice(1).map((step2) => step2.name).join(forest?.sep ?? "/");
  function leaveOut(node) {
    addExclusion(insidePath(node));
    void scan();
  }
  function includeAgain(node) {
    const path = insidePath(node);
    const fold = (text) => text.replaceAll("\\", "/").toLowerCase();
    exclusions = exclusions.filter((folder) => ![fold(node.name), fold(path), fold(forest.path(node))].includes(fold(folder).replace(/\/+$/, "")));
    renderExclusions();
    void scan();
  }
  function readOptions() {
    if (el.exclusion.value.trim()) addExclusion(el.exclusion.value);
    const root = source.id === "engine" ? el.folder.value.trim() : rootName;
    if (!root) return "Choose a folder to scan.";
    if (!el.depth.checkValidity() || !el.depth.value) return "Levels deep must be a whole number from 1 to 50.";
    if (!el.most.checkValidity() || !el.most.value) return "Most files must be a whole number, or 0 for no limit.";
    return {
      root,
      exclusions,
      extensions: el.extensions.value.split(",").map((ext) => ext.trim().replace(/^\*+/, "")).filter(Boolean).map((ext) => ext.startsWith(".") ? ext : `.${ext}`),
      hidden: el.hidden.checked,
      sizes: el.sizes.checked,
      links: el.links.checked,
      depth: Number(el.depth.value),
      files: Number(el.most.value)
    };
  }
  var rootName = SAMPLE_NAME;
  function problem(message) {
    el.scanProblem.hidden = message === null;
    el.scanProblem.textContent = message ?? "";
  }
  async function scan(quietly = false) {
    if (running) return;
    const options = readOptions();
    if (typeof options === "string") {
      openSheet("scan");
      problem(options);
      return;
    }
    problem(null);
    running = new AbortController();
    el.startScan.disabled = true;
    const showProgress = window.setTimeout(() => {
      el.progress.hidden = false;
      el.legend.hidden = true;
      if (phone.matches) openSheet(null);
    }, 350);
    el.rings.replaceChildren();
    el.progressText.textContent = "Starting\u2026";
    try {
      const result = await collect(source, options, running.signal, ({ total_files, total_folders }) => {
        el.progressText.textContent = `${plural(total_files, "file")}, ${plural(total_folders, "folder")}`;
        drawRings(total_files);
      });
      forest = result;
      now = Date.now() / 1e3;
      clearSearch();
      outline2.show(result.root, result.nodes.length);
      if (!quietly && (phone.matches || sheet === "scan")) openSheet(null);
      show(result.root);
      renderLegend();
      if (!quietly) say(result.summary.stopped ? "Scan stopped" : result.root.children.length ? "Scan finished" : "Nothing in that folder matches");
    } catch (error) {
      openSheet("scan");
      problem(error instanceof Error ? error.message : String(error));
    } finally {
      clearTimeout(showProgress);
      running = null;
      el.startScan.disabled = false;
      el.progress.hidden = true;
      el.legend.hidden = phone.matches && sheet !== null;
      measure();
    }
  }
  function drawRings(files) {
    const wanted = clamp(Math.round(Math.log2(files + 1) * 1.3), 1, 22);
    while (el.rings.childElementCount < wanted) {
      const ring = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      ring.setAttribute("r", String(2 + el.rings.childElementCount * 2.1));
      el.rings.append(ring);
    }
  }
  async function browseTo(path) {
    if (!engine) return;
    try {
      const listing = await engine.folders(path);
      el.folder.value = listing.path;
      problem(null);
      const { parent } = listing;
      const sep = listing.path.includes("\\") ? "\\" : "/";
      const join = (name) => listing.path.endsWith(sep) ? listing.path + name : listing.path + sep + name;
      el.folders.replaceChildren(
        ...parent === null ? [] : [make("button", { type: "button", className: "up", textContent: "Up one level", onclick: () => void browseTo(parent) })],
        ...listing.folders.map((name) => make("button", { type: "button", textContent: name, onclick: () => void browseTo(join(name)) })),
        ...listing.folders.length ? [] : [make("p", { textContent: "No folders inside this one." })]
      );
      el.folders.scrollTop = 0;
    } catch (error) {
      problem(error instanceof Error ? error.message : String(error));
    }
  }
  function useBrowserFiles(files) {
    if (!files.length) {
      openSheet("scan");
      problem("That folder has no files your browser can read.");
      return;
    }
    const { name, source: chosenSource } = MemorySource.fromFiles(files);
    source = chosenSource;
    rootName = name;
    void scan();
  }
  async function readDrop(items) {
    const files = [];
    const visit = async (entry) => {
      if (entry.isFile) {
        const file = await new Promise((resolve) => entry.file(resolve, () => resolve(null)));
        if (file) files.push([entry.fullPath, file]);
        return;
      }
      const reader = entry.createReader();
      while (true) {
        const batch = await new Promise((resolve) => reader.readEntries(resolve, () => resolve([])));
        if (!batch.length) return;
        for (const child of batch) await visit(child);
      }
    };
    for (const item of items) await visit(item);
    return files;
  }
  async function save(format) {
    if (!forest) return;
    const { text, type, extension } = buildExport(forest, format);
    const data = new Blob([text], { type: `${type};charset=utf-8` });
    const filename = `${forest.root.name.replace(/[^\p{L}\p{N} ._-]+/gu, "") || "folder"}.${extension}`;
    if (window.claude) {
      try {
        const downloads = await window.claude.use("downloads");
        if (!downloads) throw new Error("unavailable");
        await downloads.save({ filename, data });
        say(`Saved ${filename}`);
      } catch {
        say("Saving is not available here. Use Copy as text instead.", 5);
      }
      return;
    }
    const link = make("a", { href: URL.createObjectURL(data), download: filename });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1e4);
    say(`Saved ${filename}`);
  }
  function popOut() {
    const child = open("", "treeviewer-outline", "width=560,height=820");
    if (!child) {
      say("Your browser blocked the new window. Allow pop-ups for this page, then try again.", 5);
      return;
    }
    child.document.title = "TreeViewer outline";
    child.document.documentElement.dataset["sky"] = document.documentElement.dataset["sky"] ?? "day";
    child.document.head.append(Object.assign(child.document.createElement("link"), { rel: "stylesheet", href: new URL("style.css", location.href).href }));
    child.document.body.className = "popped";
    openSheet(null);
    popped = child;
    el.outline.hidden = false;
    el.popOut.textContent = "Put back";
    child.document.body.replaceChildren(el.outline);
    child.addEventListener("resize", () => outline2.refresh());
    setTimeout(() => outline2.refresh(), 150);
    const back = () => {
      if (!popped) return;
      popped = null;
      el.popOut.textContent = "Pop out";
      el.frame.insertBefore(el.outline, el.export);
      openSheet("outline");
    };
    child.addEventListener("pagehide", back);
    addEventListener("pagehide", () => child.close(), { once: true });
  }
  function setNight(night, instantly = false) {
    document.documentElement.dataset["sky"] = night ? "night" : "day";
    if (popped) popped.document.documentElement.dataset["sky"] = night ? "night" : "day";
    el.night.setAttribute("aria-pressed", String(night));
    scene?.setNight(night, instantly);
  }
  function preferredNight() {
    const saved = remember.get("treeviewer-sky");
    if (saved) return saved === "night";
    const { theme } = document.documentElement.dataset;
    return theme ? theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  }
  function takeToken() {
    const fromAddress = /^#([\w-]{30,})$/.exec(location.hash)?.[1];
    if (fromAddress) {
      history.replaceState(null, "", location.pathname);
      try {
        sessionStorage.setItem("treeviewer-token", fromAddress);
      } catch {
      }
      return fromAddress;
    }
    try {
      return sessionStorage.getItem("treeviewer-token");
    } catch {
      return null;
    }
  }
  function listen() {
    let press = null;
    let tapped = null;
    el.view.addEventListener("pointerdown", ({ clientX: x, clientY: y, isPrimary }) => {
      press = isPrimary ? { x, y, time: performance.now(), moved: false } : null;
      el.tip.hidden = true;
    });
    el.view.addEventListener("pointermove", (event) => {
      if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 6) press.moved = true;
      if (event.pointerType !== "mouse" || event.buttons || !scene) return;
      const node = scene.pick(event.clientX, event.clientY, 5);
      el.view.classList.toggle("over", node !== null);
      el.tip.hidden = !node;
      if (!node) return;
      const detail = node.kind === "file" && node.size !== null ? formatSize(node.size) : node.kind === "folder" ? plural(node.totals.files, "file") : "";
      el.tip.replaceChildren(node.name, ...detail ? [make("span", { textContent: detail })] : []);
      const left = Math.min(event.clientX + 16, innerWidth - el.tip.offsetWidth - 8);
      el.tip.style.transform = `translate(${left}px, ${Math.min(event.clientY + 18, innerHeight - 40)}px)`;
    });
    el.view.addEventListener("pointerleave", () => {
      el.tip.hidden = true;
    });
    el.view.addEventListener("pointerup", (event) => {
      const released = press;
      press = null;
      if (!released || released.moved || !scene || event.button > 0) return;
      const node = scene.pick(event.clientX, event.clientY, event.pointerType === "mouse" ? 5 : 16);
      const again = node && tapped?.node === node && performance.now() - tapped.time < 420;
      tapped = node ? { node, time: performance.now() } : null;
      if (again) {
        const folder = node.kind === "folder" ? node : node.parent;
        if (folder && folder !== shown) show(folder);
        return;
      }
      if (sheet === "scan" || sheet === "export") openSheet(null);
      choose(node === shown ? null : node, "tree");
    });
    el.view.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      const node = scene?.pick(event.clientX, event.clientY, 6);
      if (node && node !== shown) choose(node, "tree");
    });
    for (const [name, button] of Object.entries(SHEETS)) {
      button.addEventListener("click", () => openSheet(sheet === name ? null : name));
    }
    el.openFind.addEventListener("click", () => openFind(!el.find.classList.contains("open")));
    el.night.addEventListener("click", () => {
      const night = document.documentElement.dataset["sky"] !== "night";
      remember.set("treeviewer-sky", night ? "night" : "day");
      setNight(night);
    });
    el.closePlate.addEventListener("click", () => choose(null));
    el.query.addEventListener("input", search);
    el.find.addEventListener("submit", (event) => {
      event.preventDefault();
      step(1);
    });
    el.previous.addEventListener("click", () => step(-1));
    el.query.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && event.shiftKey) {
        event.preventDefault();
        step(-1);
      }
    });
    el.scanForm.addEventListener("submit", (event) => {
      event.preventDefault();
      if (engine) source = engine;
      void scan();
    });
    el.stop.addEventListener("click", () => running?.abort());
    el.addExclusion.addEventListener("click", () => addExclusion(el.exclusion.value));
    el.exclusion.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      addExclusion(el.exclusion.value);
    });
    el.most.addEventListener("input", () => {
      const most = Number(el.most.value);
      el.mostHint.textContent = most > 0 ? `The scan will stop at ${plural(most, "file")}, so results may be incomplete.` : "0 means no limit.";
    });
    el.browse.addEventListener("click", () => {
      el.picker.hidden = !el.picker.hidden;
      el.browse.setAttribute("aria-expanded", String(!el.picker.hidden));
      if (!el.picker.hidden) void browseTo(el.folder.value.trim());
    });
    el.files.addEventListener("change", () => {
      useBrowserFiles([...el.files.files ?? []].map((file) => [file.webkitRelativePath || file.name, file]));
      el.files.value = "";
    });
    if (!engine) {
      addEventListener("dragover", (event) => event.preventDefault());
      addEventListener("drop", (event) => {
        event.preventDefault();
        const entries = [...event.dataTransfer?.items ?? []].map((item) => item.webkitGetAsEntry()).filter((entry) => entry !== null);
        if (entries.length) void readDrop(entries).then(useBrowserFiles);
      });
    }
    let folded = false;
    el.fold.addEventListener("click", () => {
      folded = !folded;
      el.fold.textContent = folded ? "Open all" : "Close all";
      outline2.foldAll(folded);
    });
    el.popOut.addEventListener("click", () => popped ? popped.close() : popOut());
    for (const button of el.export.querySelectorAll("[data-format]")) {
      button.addEventListener("click", () => void save(button.dataset["format"]));
    }
    el.copyTree.addEventListener("click", () => {
      if (forest) void copy([`${forest.root.name}/`, ...treeLines(forest.root)].join("\n"), "Tree copied");
    });
    const setMode = (mode) => {
      colorMode = mode;
      if (spotlight.by === "legend") spotlight = { by: "nothing" };
      renderLegend();
      outline2.refresh();
      scene?.paint();
    };
    el.byAge.addEventListener("click", () => setMode("age"));
    el.byType.addEventListener("click", () => setMode("type"));
    addEventListener("resize", () => {
      measure();
      scene?.home();
    });
    addEventListener("keydown", onKey);
  }
  function onKey(event) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "Escape") {
      if (el.query.value) {
        clearSearch();
        choose(null);
      } else if (el.find.classList.contains("open")) openFind(false);
      else if (chosen) choose(null);
      else if (sheet) openSheet(null);
      else scene?.home();
      return;
    }
    if (event.target.matches?.("input")) return;
    const keys = {
      "/": () => openFind(true),
      s: () => openSheet(sheet === "scan" ? null : "scan"),
      o: () => openSheet(sheet === "outline" ? null : "outline"),
      e: () => openSheet(sheet === "export" ? null : "export"),
      n: () => el.night.click(),
      ArrowLeft: () => scene?.orbit(0.12, 0),
      ArrowRight: () => scene?.orbit(-0.12, 0),
      ArrowUp: () => scene?.orbit(0, 0.07),
      ArrowDown: () => scene?.orbit(0, -0.07),
      "+": () => scene?.zoom(0.85),
      "=": () => scene?.zoom(0.85),
      "-": () => scene?.zoom(1.18),
      Backspace: () => {
        if (shown?.parent) show(shown.parent);
      }
    };
    const action = keys[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  }
  async function start() {
    setNight(preferredNight(), true);
    new MutationObserver(() => {
      if (!remember.get("treeviewer-sky")) setNight(preferredNight());
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    listen();
    el.engineFolder.hidden = !engine;
    el.browserFolder.hidden = Boolean(engine);
    el.popOut.hidden = !engine;
    el.links.disabled = !engine;
    if (!engine) {
      el.files.webkitdirectory = true;
    }
    exclusions = ["node_modules"];
    await scan(true);
    if (engine) exclusions = [];
    renderExclusions();
    if (!engine) {
      say(`Drag to walk around. ${matchMedia("(pointer: coarse)").matches ? "Tap" : "Click"} a limb or leaf to read about it.`, 7);
      return;
    }
    try {
      const { folder, places } = await engine.start();
      el.places.replaceChildren(...places.map(([name, path]) => make("button", { type: "button", textContent: name, onclick: () => void browseTo(path) })));
      el.folder.value = folder;
      openSheet("scan");
    } catch (error) {
      openSheet("scan");
      problem(error instanceof Error ? error.message : String(error));
    }
  }
  Object.assign(window, { treeviewer: { scene, show, get forest() {
    return forest;
  } } });
  void start();
})();
