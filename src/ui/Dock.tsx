import { createContext, createPortal, type ComponentChildren } from 'preact';
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import './dock.css';

/*
 * Keeps one plot (or image) in view while the settings above or below it are changed: beside the
 * page on wide screens, as a panel along the bottom on narrow ones. Only one figure on a page is
 * kept in view at a time: the one the user picked, otherwise the first that asks for it. A step
 * with an image and a plot names both (`tab`), and the panel's bar then switches between them; the
 * one not in the panel stays in the step. Whether
 * plots are kept in view at all is a per-browser preference, like the open state of Advanced
 * sections; nothing about the analysis changes.
 */

const PREF_KEY = 'plot-dock';

/** Below this width the kept-in-view figure is a panel along the bottom (see dock.css). */
const BOTTOM_PANEL = '(max-width: 1099px)';

/**
 * True for a figure shown in the bottom panel of a narrow screen. Plots draw themselves shorter
 * there, so the panel takes about a third of a phone screen and the step keeps the rest.
 */
export const DockCompact = createContext(false);

/**
 * The right-hand pane of the workbench (src/ui/wizard/Wizard.tsx). Inside it the kept-in-view
 * figure is part of the layout grid instead of floating over the page; without it (pages that
 * are not a wizard, tests) the figure floats as before.
 */
export const DockSlot = createContext<HTMLElement | null>(null);

/**
 * The height left in the workbench's pane for the figure's own drawing, once everything that must
 * stay in sight with it (legend, reference lanes, export bar) has its place; null outside the
 * pane. A plot draws itself no taller than this, so its x axis is never hidden.
 */
export const DockRoom = createContext<number | null>(null);

function useBottomPanel(): boolean {
  const query = typeof matchMedia === 'undefined' ? null : matchMedia(BOTTOM_PANEL);
  const [matches, setMatches] = useState(query?.matches ?? false);
  useEffect(() => {
    if (!query) return;
    const listener = () => setMatches(query.matches);
    query.addEventListener('change', listener);
    return () => query.removeEventListener('change', listener);
  }, [query]);
  return matches;
}

function readPref(key: string, fallback: boolean): boolean {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : value === '1';
  } catch {
    return fallback;
  }
}

function writePref(key: string, value: boolean) {
  try {
    localStorage.setItem(key, value ? '1' : '0');
  } catch {
    // Blocked storage: the choice lasts until the page is reloaded.
  }
}

interface DockState {
  enabled: boolean;
  collapsed: boolean;
  /** Figures that dock on their own, in mount order. */
  auto: string[];
  /** Every mounted figure, with its short name when the panel's bar may switch to it. */
  mounted: Map<string, string | undefined>;
  chosen: string | null;
}

const state: DockState = {
  enabled: readPref(PREF_KEY, true),
  collapsed: readPref(`${PREF_KEY}-collapsed`, false),
  auto: [],
  mounted: new Map(),
  chosen: null,
};
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

/** The figure kept in view now, or null. */
function active(): string | null {
  if (!state.enabled) return null;
  if (state.chosen !== null && state.mounted.has(state.chosen)) return state.chosen;
  return state.auto[0] ?? null;
}

/** The step's figures that can be switched between in the panel's bar, automatic ones first. */
function switchable(): { id: string; tab: string }[] {
  const named = [...state.mounted].flatMap(([id, tab]) => (tab === undefined ? [] : [{ id, tab }]));
  const rank = (id: string) => (state.auto.includes(id) ? 0 : 1);
  return named.sort((a, b) => rank(a.id) - rank(b.id));
}

function setEnabled(enabled: boolean) {
  state.enabled = enabled;
  writePref(PREF_KEY, enabled);
  notify();
}

function setCollapsed(collapsed: boolean) {
  state.collapsed = collapsed;
  writePref(`${PREF_KEY}-collapsed`, collapsed);
  notify();
}

/** Whether figures are kept in view at all, for a settings switch. */
export function useDockEnabled(): [boolean, (enabled: boolean) => void] {
  useDockState();
  return [state.enabled, setEnabled];
}

/** Re-renders on every change of the shared dock state. */
function useDockState() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const listener = () => setTick((t) => t + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
}

/** Free height for the first plot of a docked figure; see DockRoom. */
function useRoom(
  content: { current: HTMLElement | null },
  slot: HTMLElement | null,
  figure: ComponentChildren,
) {
  const [room, setRoom] = useState<number | null>(null);
  useLayoutEffect(() => {
    const element = content.current;
    if (!slot || !element || typeof ResizeObserver === 'undefined') {
      setRoom(null);
      return;
    }
    const measure = () => {
      const plot = element.querySelector<HTMLElement>('.plot-surface');
      const after = element.querySelector<HTMLElement>(':scope > .dock-after');
      const frame = element.parentElement;
      if (!plot || !frame || element.hidden) return;
      // What is not the plot: the panel's bar, and the content without the plot and the tools
      // after it. None of it depends on the plot's height, so measuring again changes nothing.
      const bar = frame.offsetHeight - element.offsetHeight;
      const rest = element.scrollHeight - plot.offsetHeight - (after?.offsetHeight ?? 0);
      const next = slot.clientHeight - bar - rest;
      setRoom((previous) => (previous !== null && Math.abs(previous - next) < 3 ? previous : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(slot);
    for (const child of element.children) observer.observe(child);
    return () => observer.disconnect();
    // Again for every new figure: its parts are what is measured.
  }, [content, slot, figure]);
  return room;
}

interface DockProps {
  /** Name of the figure, read out by screen readers and shown on the panel's bar. */
  label: string;
  /**
   * 'auto' (the default) docks the figure when it is the first on the page; 'manual' only when
   * the user asks, for figures inside closed sections or secondary checks.
   */
  mode?: 'auto' | 'manual';
  /** A word for the figure ("Image", "Profile"), for steps with two figures to switch between. */
  tab?: string;
  children: ComponentChildren;
  /**
   * Tools for the figure itself (the graph editor), shown under the figure and its export bar so
   * they stay apart from the step's settings and results. In the short bottom panel of a narrow
   * screen there is no room for them, so there they follow the panel's place in the step instead.
   */
  after?: ComponentChildren;
}

/** A figure that can be kept in view while the page scrolls (see the comment at the top). */
export function Dock({ label, mode = 'auto', tab, children, after }: DockProps) {
  const id = useId();
  useDockState();
  useEffect(() => {
    state.mounted.set(id, tab);
    if (mode === 'auto') state.auto.push(id);
    notify();
    return () => {
      state.mounted.delete(id);
      state.auto = state.auto.filter((a) => a !== id);
      if (state.chosen === id) state.chosen = null;
      notify();
    };
  }, [id, mode, tab]);

  const docked = active() === id;
  const collapsed = docked && state.collapsed;
  const bottomPanel = useBottomPanel();
  const frame = useRef<HTMLDivElement>(null);
  const slot = useContext(DockSlot);
  const inSlot = docked && slot !== null;
  const content = useRef<HTMLDivElement>(null);
  const room = useRoom(content, inSlot && !collapsed && !bottomPanel ? slot : null, children);
  const tabs = docked && tab !== undefined ? switchable() : [];

  // The page leaves room for the panel: a class on the root element, and the panel's height for
  // the bottom panel on narrow screens.
  useEffect(() => {
    const root = globalThis.document?.documentElement;
    if (!docked || !root) return;
    root.classList.add('has-dock');
    root.classList.toggle('dock-in-slot', inSlot);
    root.classList.toggle('dock-collapsed', collapsed);
    const element = frame.current;
    const observer =
      element && typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() =>
            root.style.setProperty('--dock-height', `${element.offsetHeight}px`),
          )
        : null;
    if (element) {
      root.style.setProperty('--dock-height', `${element.offsetHeight}px`);
      observer?.observe(element);
    }
    return () => {
      observer?.disconnect();
      root.classList.remove('has-dock', 'dock-collapsed', 'dock-in-slot');
      root.style.removeProperty('--dock-height');
    };
  }, [docked, collapsed, inSlot]);

  const figure = (
    <div
      ref={frame}
      class={
        docked
          ? `dock-frame${collapsed ? ' is-collapsed' : ''}${inSlot ? ' is-in-slot' : ''}`
          : 'dock-inline'
      }
      {...(docked && { role: 'region', 'aria-label': `${label} (kept in view)` })}
    >
      {docked && (
        <div class="dock-bar">
          <h2 class={`dock-title${tabs.length > 1 ? ' visually-hidden' : ''}`}>{label}</h2>
          {tabs.length > 1 && (
            <div class="dock-tabs" role="group" aria-label="Figure kept in view">
              {tabs.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  class="dock-tab"
                  aria-pressed={t.id === id}
                  onClick={() => {
                    state.chosen = t.id;
                    if (collapsed) setCollapsed(false);
                    else notify();
                  }}
                >
                  {t.tab}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            class="btn btn-quiet"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed(!collapsed)}
          >
            {collapsed ? 'Expand' : 'Minimise'}
          </button>
          <button
            type="button"
            class="btn btn-quiet"
            onClick={() => setEnabled(false)}
            title="Show the figure in the step instead"
          >
            Unpin
          </button>
        </div>
      )}
      <div class="dock-content" hidden={collapsed} ref={content}>
        <DockCompact.Provider value={docked && bottomPanel}>
          <DockRoom.Provider value={room}>{children}</DockRoom.Provider>
        </DockCompact.Provider>
        {after !== undefined && !(docked && bottomPanel) && <div class="dock-after">{after}</div>}
      </div>
    </div>
  );

  return (
    <div class="dock-slot">
      {inSlot && slot ? createPortal(figure, slot) : figure}
      {!docked && (
        <button
          type="button"
          class="btn btn-quiet dock-pin"
          onClick={() => {
            state.chosen = id;
            setEnabled(true);
          }}
        >
          Keep this figure in view
        </button>
      )}
      {after !== undefined && docked && bottomPanel && after}
    </div>
  );
}
