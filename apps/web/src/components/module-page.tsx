import { Badge, Card, CardHeader, EmptyState, Icon, PageHeader } from "@primeo/ui";
import { getModule, type ModuleId } from "@/config/modules";

/**
 * Page d'un definition pas encore activé. Elle l'annonce honnêtement et décrit ce qu'il permettra,
 * sans afficher de données fictives.
 */
export function ModulePage({ id }: { id: ModuleId }) {
  const definition = getModule(id);
  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        eyebrow={definition.eyebrow}
        title={definition.label}
        description={definition.description}
        actions={<Badge tone="neutral">À venir</Badge>}
      />

      <Card>
        <EmptyState
          icon={definition.icon}
          tone="brand"
          title="Ce definition n'est pas encore activé"
          description="Il sera mis en service dans une prochaine phase du développement. Cette page en réserve l'emplacement."
        />
      </Card>

      <Card>
        <CardHeader
          title="Ce que ce definition permettra"
          description="D'après le cahier des charges du Command Center."
        />
        <ul className="flex flex-col divide-y divide-line">
          {definition.capabilities.map((capability) => (
            <li
              key={capability}
              className="flex items-start gap-3 px-5 py-3.5 text-sm leading-relaxed text-ink"
            >
              <Icon name="check" className="mt-0.5 h-4 w-4 shrink-0 text-subtle" />
              {capability}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
