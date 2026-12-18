import { FlowTab } from "../flow/FlowCanvas";
import { useStudio, type MapView } from "../state/studio";
import { DiagramTab } from "./Diagram";

/**
 * Atlas › Map: the site's model drawn two ways. "What things are" is the
 * model diagram (kinds of asset, their values and how they connect); "How
 * data flows" is the canvas, from the systems read to what the twin shows and
 * shares.
 */
const VIEWS: { id: MapView; label: string; about: string }[] = [
  {
    id: "model",
    label: "What things are",
    about:
      "Every kind of asset with its values, and how the kinds connect. Double-click a card for its asset page.",
  },
  {
    id: "data",
    label: "How data flows",
    about:
      "From the systems the twin reads, through mappings and objects, to what Vision shows and what is shared.",
  },
];

export function MapTab() {
  const view = useStudio((s) => s.mapView);
  const setView = useStudio((s) => s.setMapView);
  const about = VIEWS.find((v) => v.id === view)!.about;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-3 border-b border-ink-800 px-4">
        <div
          className="flex items-center gap-0.5 rounded-lg bg-ink-850 p-0.5"
          role="group"
          aria-label="Map view"
        >
          {VIEWS.map((v) => (
            <button
              key={v.id}
              onClick={() => setView(v.id)}
              aria-pressed={view === v.id}
              className={`rounded-md px-2.5 py-1 text-[12px] transition ${view === v.id ? "bg-ink-600 text-ink-100" : "text-ink-300 hover:bg-ink-800 hover:text-ink-100"}`}
            >
              {v.label}
            </button>
          ))}
        </div>
        <p className="min-w-0 truncate text-[11.5px] text-ink-400">{about}</p>
      </div>
      <div className="relative min-h-0 flex-1">
        {view === "model" ? <DiagramTab /> : <FlowTab />}
      </div>
    </div>
  );
}
