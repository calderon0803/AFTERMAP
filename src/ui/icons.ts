/**
 * The HUD's icons, from game-icons.net (see src/ui/game-icons.ts, generated
 * by `npm run icons`).
 *
 * Filled silhouettes in currentColor, so CSS colours them like text. Built as
 * DOM, never innerHTML. Static markup asks for one with <i data-icon="name">;
 * hydrateIcons() swaps those for the SVG when the HUD starts.
 */

import { GAME_ICONS } from './game-icons.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';

export type IconName = keyof typeof GAME_ICONS;

const isIconName = (name: string): name is IconName => Object.hasOwn(GAME_ICONS, name);

/**
 * An icon as an SVG element.
 * @param name unknown names give an empty svg rather than an error
 */
export const icon = (name: string, className = 'icon'): SVGSVGElement => {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 512 512');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  if (isIconName(name)) {
    for (const d of GAME_ICONS[name]) {
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('fill', 'currentColor');
      path.setAttribute('d', d);
      svg.append(path);
    }
  }
  return svg;
};

/** Replaces every <i data-icon="name"> under `root` with its SVG, keeping its classes. */
export const hydrateIcons = (root: ParentNode = document): void => {
  for (const placeholder of root.querySelectorAll<HTMLElement>('i[data-icon]')) {
    const classes = ['icon', ...placeholder.classList].join(' ');
    placeholder.replaceWith(icon(placeholder.dataset.icon ?? '', classes));
  }
};
