import { useEffect, useState } from 'react';
import { EVENT_TYPES } from '@platform/runtime';
import { Card } from '../components/common';
import { useStudio, useWorking } from '../state/studio';
import { ApiSection } from './integrations/ApiSection';
import { EmbedsSection } from './integrations/EmbedsSection';
import { ErpSection } from './integrations/ErpSection';
import { sampleEvent, WebhooksSection } from './integrations/WebhooksSection';

type Section = 'api' | 'webhooks' | 'erp' | 'embeds' | 'events';
const SECTIONS: { id: Section; label: string; sub: string }[] = [
  { id: 'api', label: 'API', sub: 'Other apps read objects and run actions' },
  { id: 'webhooks', label: 'Webhooks', sub: 'The twin calls other systems when things happen' },
  { id: 'erp', label: 'ERP & maintenance', sub: 'SAP, Maximo: work orders in, requests out' },
  { id: 'embeds', label: 'Embeds', sub: 'Live widgets on other pages' },
  { id: 'events', label: 'Events', sub: 'What can happen, and what it looks like' },
];

/** Other systems: how they read the twin, hear about changes and show it, and the two-way ERP link. */
export function IntegrationsTab() {
  const [section, setSection] = useState<Section>(() => (SECTIONS.some((s) => s.id === location.hash.split('/')[1]) ? (location.hash.split('/')[1] as Section) : 'api'));
  useEffect(() => {
    const on = () => {
      const s = location.hash.split('/')[1] as Section;
      if (location.hash.startsWith('#integrations') && SECTIONS.some((x) => x.id === s)) setSection(s);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const go = (s: Section) => {
    setSection(s);
    history.replaceState(null, '', `#integrations/${s}`);
  };
  return (
    <div className="flex h-full min-h-0">
      <nav className="w-[220px] shrink-0 border-r border-ink-800 bg-ink-900/40 p-2" aria-label="Integrations sections">
        {SECTIONS.map((s) => (
          <button key={s.id} onClick={() => go(s.id)} aria-current={section === s.id ? 'page' : undefined} className={`mb-0.5 w-full rounded-md px-2.5 py-2 text-left ${section === s.id ? 'bg-ink-700/80' : 'hover:bg-ink-800'}`}>
            <div className="text-[12.5px] text-ink-100">{s.label}</div>
            <div className="text-[10.5px] leading-snug text-ink-400">{s.sub}</div>
          </button>
        ))}
      </nav>
      <div className="min-w-0 flex-1 overflow-y-auto p-5 scroll-thin">
        {section === 'api' && <ApiSection />}
        {section === 'webhooks' && <WebhooksSection />}
        {section === 'erp' && <ErpSection />}
        {section === 'embeds' && <EmbedsSection />}
        {section === 'events' && <EventsSection />}
      </div>
    </div>
  );
}

function EventsSection() {
  const def = useWorking();
  const report = useStudio((s) => s.report);
  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-[12.5px] leading-relaxed text-ink-300">
        Every event has the same envelope (CloudEvents 1.0), so one receiver can handle all of them. Webhooks send these as the request body; the examples use the latest live values.
      </p>
      {EVENT_TYPES.map((e) => (
        <Card key={e.type} title={<span>{e.label} <span className="ml-1 font-mono text-[11px] text-ink-400">{e.type}</span></span>}>
          <div className="grid gap-3 p-3.5 lg:grid-cols-[280px_1fr]">
            <p className="text-[12px] leading-relaxed text-ink-300">{e.doc}</p>
            <pre className="max-h-[240px] overflow-auto rounded-md bg-ink-950 p-2.5 font-mono text-[10.5px] text-ink-300 scroll-thin">{JSON.stringify(sampleEvent(e.type, def, report), null, 2)}</pre>
          </div>
        </Card>
      ))}
    </div>
  );
}
