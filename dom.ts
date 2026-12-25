/** Small, typed helpers for the page. */

type ElementTypes = Readonly<Record<string, new () => Element>>;

/** Look up elements by id and check each really is the type we expect. */
export function elements<const T extends ElementTypes>(types: T): { readonly [K in keyof T]: InstanceType<T[K]> } {
  const found = Object.entries(types).map(([id, type]) => {
    const element = document.getElementById(id);
    if (!(element instanceof type)) throw new Error(`#${id} is missing from the page`);
    return [id, element] as const;
  });
  return Object.fromEntries(found) as { [K in keyof T]: InstanceType<T[K]> };
}

type Props<K extends keyof HTMLElementTagNameMap> =
  Partial<Omit<HTMLElementTagNameMap[K], 'style' | 'children'>> & { readonly aria?: Readonly<Record<string, string>> };

/** Make an element. Text always goes in as text, so file names can't become markup. */
export function make<K extends keyof HTMLElementTagNameMap>(
  tag: K, props: Props<K> = {}, ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const { aria, ...rest } = props;
  const element = Object.assign(document.createElement(tag), rest);
  for (const [name, value] of Object.entries(aria ?? {})) element.setAttribute(name === 'role' ? name : `aria-${name}`, value);
  element.append(...children);
  return element;
}

export const cssColor = ([r, g, b]: readonly [number, number, number]): string => `rgb(${r | 0} ${g | 0} ${b | 0})`;

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Older route, for browsers that refuse the first
    const area = make('textarea', { value: text, className: 'offscreen' });
    document.body.append(area);
    area.select();
    const worked = document.execCommand('copy');
    area.remove();
    return worked;
  }
}

/** Settings that may not be allowed to save, and don't matter if they can't. */
export const remember = {
  get(key: string): string | null {
    try { return localStorage.getItem(key); } catch { return null; }
  },
  set(key: string, value: string): void {
    try { localStorage.setItem(key, value); } catch { /* fine without it */ }
  },
};
