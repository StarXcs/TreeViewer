/** An invented folder, so the page has a tree to show before you scan your own. */

import { randomFrom } from './math';
import { memoryFolder, MemorySource, type MemoryFolder } from './sources';

export const SAMPLE_NAME = 'harbor-museum';

/** Folder path, the file names in it, a typical size in bytes, and a typical age in days. */
type Row = readonly [path: string, names: string, size: number, age: number];

const numbered = (from: number, to: number, name: (n: string) => string): string =>
  Array.from({ length: to - from + 1 }, (_, i) => name(String(from + i).padStart(3, '0'))).join(' ');

const ROWS: readonly Row[] = [
  ['', 'README.md LICENSE package.json tsconfig.json Makefile', 2400, 120],
  ['.git', 'HEAD config index', 900, 2],
  ['archive', 'catalog.csv accession-rules.pdf index.json', 420000, 2990],
  ['archive/photographs/1890s', numbered(1, 22, (n) => `plate-${n}.tif`), 24e6, 4830],
  ['archive/photographs/1920s', numbered(23, 52, (n) => `plate-${n}.tif`), 21e6, 3910],
  ['archive/photographs/1950s', numbered(53, 72, (n) => `negative-${n}.jpg`), 5.2e6, 3450],
  ['archive/letters', numbered(1, 18, (n) => `letter-${n}.pdf`), 640000, 2530],
  ['archive/letters/transcripts', numbered(1, 14, (n) => `letter-${n}.txt`), 5200, 2070],
  ['archive/maps', 'harbor-1874.tif harbor-1901.tif soundings-1922.tif dry-dock.svg light-stations.svg pilot-chart.pdf', 38e6, 4370],
  ['archive/oral-histories', 'keeper-alvarez.wav keeper-brandt.wav cannery-shift.wav ferry-crew.mp3 net-mender.mp3 notes.md', 61e6, 1840],
  ['exhibits', 'schedule.xlsx floor-plan.svg', 88000, 40],
  ['exhibits/lamplighters', 'brief.md wall-text.docx budget.xlsx loans.csv panel-01.ai panel-02.ai panel-03.ai', 940000, 14],
  ['exhibits/lamplighters/renders', numbered(1, 9, (n) => `view-${n}.png`), 3.1e6, 6],
  ['exhibits/shipwrights', 'brief.md wall-text.docx tools.csv model-list.csv poster.psd', 1.4e6, 874],
  ['exhibits/shipwrights/photos', numbered(1, 16, (n) => `bench-${n}.jpg`), 4.4e6, 966],
  ['exhibits/storm-of-1911', 'brief.md timeline.json barometer.csv soundscape.wav', 2.2e6, 1403],
  ['exhibits/storm-of-1911/panels', numbered(1, 8, (n) => `panel-${n}.ai`), 7.8e6, 1472],
  ['website', 'index.html vite.config.ts package.json robots.txt sitemap.xml', 3100, 25],
  ['website/node_modules', 'installed.json', 180000, 60],
  ['website/public/images', numbered(1, 13, (n) => `hero-${n}.webp`), 310000, 90],
  ['website/public/fonts', 'text.woff2 text-bold.woff2 display.woff2', 42000, 1610],
  ['website/src', 'main.ts app.ts router.ts styles.css', 5200, 9],
  ['website/src/pages', 'home.ts visit.ts exhibits.ts archive.ts tickets.ts about.ts not-found.ts', 6100, 12],
  ['website/src/components', 'header.ts footer.ts card.ts gallery.ts map.ts audio-player.ts opening-hours.ts search-box.ts ticket-form.ts banner.ts', 3700, 30],
  ['website/src/lib', 'dates.ts prices.ts fetcher.ts cache.ts', 2100, 200],
  ['website/tests', 'home.test.ts tickets.test.ts dates.test.ts prices.test.ts', 2600, 45],
  ['tools', 'rename-scans.py make-thumbnails.py check-links.py backup.ps1', 4800, 598],
  ['tools/importers', 'catalog.py photographs.py letters.py audio.py __init__.py', 6900, 759],
  ['operations', 'opening-checklist.md volunteers.xlsx insurance.pdf', 71000, 150],
  ['operations/minutes/2023', numbered(1, 11, (n) => `board-${n}.docx`), 38000, 2070],
  ['operations/minutes/2024', numbered(1, 12, (n) => `board-${n}.docx`), 39000, 1380],
  ['operations/minutes/2025', numbered(1, 12, (n) => `board-${n}.docx`), 41000, 552],
  ['operations/payroll', '', 0, 0],
  ['operations/signage', 'entrance.svg stairs.svg cafe.svg lift.svg toilets.svg', 15000, 1150],
  ['newsletter', 'template.html subscribers.csv', 52000, 20],
  ['newsletter/issues', numbered(31, 58, (n) => `issue-${n}.html`), 26000, 966],
];

export function sampleSource(): MemorySource {
  const random = randomFrom(SAMPLE_NAME);
  const root = memoryFolder();
  const now = Date.now() / 1000;
  const open = (path: string): MemoryFolder => {
    let folder = root;
    for (const part of path.split('/').filter(Boolean)) {
      let next = folder.folders.get(part);
      if (!next) folder.folders.set(part, (next = part === 'payroll' ? { ...memoryFolder(), locked: true } : memoryFolder()));
      folder = next;
    }
    return folder;
  };
  for (const [path, names, size, age] of ROWS) {
    const folder = open(path);
    for (const name of names.split(' ').filter(Boolean)) {
      folder.files.set(name, {
        size: Math.round(size * (0.35 + 1.5 * random() ** 1.6)),
        modified: Math.round(now - age * 86400 * (0.45 + 1.1 * random())),
      });
    }
  }
  open('exhibits').links!.set('current', 'lamplighters');
  return new MemorySource('sample', root);
}
