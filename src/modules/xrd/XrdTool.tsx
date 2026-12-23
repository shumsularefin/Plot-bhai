import { useState } from 'preact/hooks';
import { LazyTool } from '../../ui/LazyTool';
import { ToolModeContext } from '../../ui/wizard/ToolMode';
import { Wizard } from '../../ui/wizard/Wizard';
import { savedMode, saveMode, type XrdMode } from './mode';
import { xrdSteps } from './steps';
import { xrdStore } from './xrdStore';
import './xrd.css';

const MODES = [
  { id: 'powder', label: 'Powder pattern' },
  { id: 'stress', label: 'Residual stress' },
  { id: 'film', label: 'Thin film (XRR, rocking curve)' },
  { id: 'pdf', label: 'Pair distribution (PDF)' },
] as const;

// Defined once at module level so LazyTool does not reload it on every render.
const loadStress = () => import('./stress/StressTool');
const loadFilm = () => import('./film/FilmTool');
const loadPdf = () => import('./pdf/PdfTool');

/** The powder pattern wizard and three measurements with a workflow of their own; the choice is remembered. */
export default function XrdTool() {
  const [mode, setMode] = useState<XrdMode>(savedMode);
  const choose = (next: XrdMode) => {
    setMode(next);
    saveMode(next);
  };
  return (
    <ToolModeContext.Provider
      value={{
        label: 'Analysis',
        value: mode,
        options: MODES,
        onChange: (id) => choose(id as XrdMode),
      }}
    >
      {mode === 'stress' ? (
        <LazyTool load={loadStress} />
      ) : mode === 'film' ? (
        <LazyTool load={loadFilm} />
      ) : mode === 'pdf' ? (
        <LazyTool load={loadPdf} />
      ) : (
        <Wizard title="XRD analysis" steps={xrdSteps} store={xrdStore} />
      )}
    </ToolModeContext.Provider>
  );
}
