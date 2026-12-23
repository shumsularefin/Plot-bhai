import { useState } from 'preact/hooks';
import { TOOL_GROUPS, type ToolEntry } from './catalog';
import { Community } from './feedback/Community';
// A figure exported by the XRD tool from its example data, unedited (see the caption below).
import exampleFigure from './home-figure.svg';
import { readSession, timeAgo, type LastSession } from './lastSession';
import { StartDrop } from './start/StartDrop';
import { listNames, readWork, WORK_PLACES, type Work } from './workInProgress';
import './home.css';

const STEPS = [
  {
    title: 'Load your data',
    text: 'A data file from the instrument (CSV, TXT and common instrument formats), or a picture of a graph from a paper.',
  },
  {
    title: 'Follow the steps',
    text: 'Each tab does one thing, with sensible defaults, short tips and Undo. Your work is saved in this browser as you go.',
  },
  {
    title: 'Export for your paper',
    text: 'Publication-quality figures (SVG, PNG, PDF), tables as CSV and a methods paragraph written from your settings.',
  },
];

/** What the site is, on a first visit. */
function Welcome() {
  return (
    <section class="home-card home-welcome" aria-labelledby="home-title">
      <h1 id="home-title" class="home-title">
        Plot Bhai
      </h1>
      <p>
        Analyse materials characterisation data step by step, and get figures, tables and methods
        text ready for your paper. Free, no account, and your files never leave this device.
      </p>
      <p class="home-welcome-action">
        <a class="btn" href="#/xrd">
          Try an example
        </a>
      </p>
    </section>
  );
}

/** The tool last used, when nothing is known about what it holds. */
function ResumeBar({ session }: { session: LastSession }) {
  return (
    <section class="home-card home-welcome" aria-labelledby="home-title">
      <h1 id="home-title" class="visually-hidden">
        Plot Bhai
      </h1>
      <p>
        <strong>Resume last session:</strong> {session.name}{' '}
        <span class="work-detail">(opened {timeAgo(session.at)})</span>
      </p>
      <p class="home-welcome-action">
        <a class="btn" href={`#${session.path}`}>
          Quick launch
        </a>
      </p>
    </section>
  );
}

/** Rows shown before the rest are folded away. */
const WORK_SHOWN = 4;

function WorkRow({ work }: { work: Work }) {
  const place = WORK_PLACES[work.key];
  if (!place) return null;
  return (
    <li>
      <a class="work-row" href={`#${place.path}`} onClick={() => place.choose?.()}>
        <span class="work-name">{place.name}</span>
        <span class="work-files">{listNames(work.names)}</span>
        <span class="work-detail">
          Step {work.step + 1}, changed {timeAgo(work.at)}
        </span>
      </a>
    </li>
  );
}

/** Every analysis that holds something in this browser, the last changed first. */
function ContinueWork({ works }: { works: readonly Work[] }) {
  const more = works.slice(WORK_SHOWN);
  return (
    <section class="home-card home-work" aria-labelledby="home-work">
      <h1 class="visually-hidden">Plot Bhai</h1>
      <h2 id="home-work" class="home-section-title">
        Continue your work
      </h2>
      <ul class="work-list">
        {works.slice(0, WORK_SHOWN).map((w) => (
          <WorkRow key={w.key} work={w} />
        ))}
      </ul>
      {more.length > 0 && (
        <details>
          <summary>{more.length} more</summary>
          <ul class="work-list">
            {more.map((w) => (
              <WorkRow key={w.key} work={w} />
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function StartPanel() {
  const [works] = useState(readWork);
  const [session] = useState(readSession);
  if (works.length > 0) return <ContinueWork works={works} />;
  return session ? <ResumeBar session={session} /> : <Welcome />;
}

function ToolCard({ tool, family }: { tool: ToolEntry; family: string }) {
  return (
    <li class={`tool-card${tool.links ? ' has-links' : ''}`}>
      <div class="tool-head">
        <svg class="tool-icon" viewBox="0 0 48 48" aria-hidden="true">
          {tool.icon}
        </svg>
        <div class="tool-title">
          <h3 class="tool-name">
            <a href={tool.href} class="tool-link">
              {tool.name}
            </a>
          </h3>
          <p class="tool-family">{family}</p>
        </div>
      </div>
      <dl class="tool-io">
        <dt>Takes</dt>
        <dd>{tool.takes}</dd>
        <dt>Gives</dt>
        <dd>{tool.gives}</dd>
      </dl>
      {tool.links && (
        <p class="tool-chips">
          <span class="visually-hidden">Open for:</span>
          {tool.links.map((l) => (
            <a key={l.href} href={l.href} class="tool-chip">
              {l.label}
            </a>
          ))}
        </p>
      )}
    </li>
  );
}

export function Home() {
  return (
    <div class="home">
      <div class="home-top">
        <StartPanel />
        <StartDrop />
      </div>

      <section aria-labelledby="home-tools" class="home-tools">
        <h2 id="home-tools" class="home-section-title">
          Tools
        </h2>
        <ul class="tool-grid">
          {TOOL_GROUPS.flatMap((group) =>
            group.tools.map((tool) => (
              <ToolCard key={tool.name} tool={tool} family={group.title} />
            )),
          )}
        </ul>
      </section>

      <div class="home-more">
        <section aria-labelledby="home-figure" class="home-card home-example">
          <div>
            <h2 id="home-figure" class="home-section-title">
              What you get
            </h2>
            <p>
              A figure sized for a journal column, with indexed peaks and the reference pattern
              named by its database number, plus the tables and a methods paragraph that states the
              equations and settings actually used.
            </p>
            <p>
              <a href="#/xrd">Try the XRD tool with example data</a>
            </p>
          </div>
          <figure class="home-figure">
            <img
              src={exampleFigure}
              width="482"
              height="369"
              loading="lazy"
              alt="X-ray diffraction patterns of zinc oxide between 20 and 80 degrees two-theta, with each peak labelled by its Miller indices and the reference lines of COD entry 1577381 below."
            />
            <figcaption>
              Exported by the XRD tool, unedited (single column, 85 mm). The two patterns are the
              tool's example data: calculated from the zinc oxide structure COD 1577381, not
              measured.
            </figcaption>
          </figure>
        </section>

        <section aria-labelledby="home-how" class="home-card home-how">
          <h2 id="home-how" class="home-section-title">
            How it works
          </h2>
          <ol class="home-steps">
            {STEPS.map((s) => (
              <li key={s.title}>
                <h3>{s.title}</h3>
                <p>{s.text}</p>
              </li>
            ))}
          </ol>
        </section>
      </div>

      <Community />

      <p class="home-credit">
        Designed and developed by Shumsul Arefin, Gopalganj Science and Technology University. ©
        2026, open source under the MIT licence. <a href="#/about">Credits, equations and limits</a>
      </p>
    </div>
  );
}
